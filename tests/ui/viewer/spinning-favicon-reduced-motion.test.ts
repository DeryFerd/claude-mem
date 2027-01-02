import { afterEach, describe, expect, it } from 'bun:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// useSpinningFavicon() draws the 32x32 logo rotated on a canvas every animation
// frame while the observer is processing (a PNG encode per frame). A reader who
// asked the system for reduced motion should get no spin.
const HOOK_PATH = fileURLToPath(new URL('../../../src/ui/viewer/hooks/useSpinningFavicon.ts', import.meta.url));
const require = createRequire(import.meta.url);

const globals = globalThis as Record<string, unknown>;
const saved = new Map<string, PropertyDescriptor | undefined>();

function installGlobal(name: string, value: unknown) {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globals[name];
  }
  saved.clear();
});

async function loadHook() {
  const compiled = await build({
    entryPoints: [HOOK_PATH],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: [{ name: 'fake-react', setup(build) {
      build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: `
          const runtime = globalThis.__faviconRuntime;
          export const useRef = (value) => runtime.ref(value);
          export const useEffect = (effect) => runtime.effect(effect);
        `,
      }));
    } }],
  });
  const runtime: {
    refs: Array<{ current: unknown }>;
    cleanups: Array<(() => void) | undefined>;
    ref: (value: unknown) => { current: unknown };
    effect: (effect: () => (() => void) | undefined) => void;
  } = {
    refs: [],
    cleanups: [],
    ref(value) { const ref = { current: value }; runtime.refs.push(ref); return ref; },
    effect(effect) { runtime.cleanups.push(effect()); },
  };
  (globalThis as { __faviconRuntime?: unknown }).__faviconRuntime = runtime;
  const moduleOut = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(
    moduleOut, moduleOut.exports, (id: string) => require(id),
  );
  return { hook: moduleOut.exports.useSpinningFavicon as (isProcessing: boolean) => void, runtime };
}

describe('useSpinningFavicon reduced motion', () => {
  function dom(reduce: boolean) {
    const calls = { frames: 0 };
    const link = { href: 'original.ico' };
    const ctx = { clearRect() {}, save() {}, translate() {}, rotate() {}, drawImage() {}, restore() {} };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,spin' };
    installGlobal('window', { matchMedia: () => ({ matches: reduce }) });
    installGlobal('document', {
      querySelector: () => link,
      createElement: (tag: string) => (tag === 'canvas' ? canvas : { rel: '', href: '' }),
      head: { appendChild() {} },
    });
    installGlobal('Image', class { complete = true; src = ''; });
    installGlobal('requestAnimationFrame', (cb: () => void) => { calls.frames++; (globalThis as { __raf?: () => void }).__raf = cb; return calls.frames; });
    installGlobal('cancelAnimationFrame', () => {});
    return { calls, link };
  }

  it('does not run the animation loop when the reader asked for reduced motion', async () => {
    const { calls, link } = dom(true);
    const { hook } = await loadHook();
    hook(true);
    expect(calls.frames).toBe(0);
    expect(link.href).toBe('original.ico');
  });

  it('still spins while processing when motion is allowed', async () => {
    const { calls } = dom(false);
    const { hook } = await loadHook();
    hook(true);
    expect(calls.frames).toBe(1);
  });
});
