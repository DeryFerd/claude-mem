import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, win32 } from 'path';
import { tmpdir } from 'os';

const VERSION_CHECK_SCRIPT = join(import.meta.dir, '..', 'plugin', 'scripts', 'version-check.js');
const versionCheckSource = readFileSync(VERSION_CHECK_SCRIPT, 'utf-8');

const findBunSource = versionCheckSource.slice(
  versionCheckSource.indexOf('function findBun() {'),
  versionCheckSource.indexOf('\n// realpathSync throws on a path that does not exist')
);
type FindBun = () => string | null;
const createFindBun = new Function(
  'deps',
  `const {
    IS_WINDOWS, dirname, existsSync, homedir, join, spawnSync,
    process = globalThis.process,
  } = deps;\n${findBunSource}\nreturn findBun;`
) as (deps: {
  IS_WINDOWS: boolean;
  dirname: typeof win32.dirname;
  existsSync: (path: string) => boolean;
  homedir: () => string;
  join: typeof join;
  spawnSync: typeof spawnSync;
  process?: { env: NodeJS.ProcessEnv; cwd: () => string };
}) => FindBun;

interface WhereResult {
  status: number | null;
  stdout: string;
}

function runFindBun(
  whereResult: WhereResult,
  {
    isWindows = true,
    existingPaths = [] as string[],
    env = { SystemRoot: 'C:\\Windows' } as NodeJS.ProcessEnv,
    cwd = 'C:\\Users\\fixture\\project',
  } = {}
) {
  const calls: unknown[][] = [];
  const result = createFindBun({
    IS_WINDOWS: isWindows,
    dirname: isWindows ? win32.dirname : dirname,
    existsSync: p => existingPaths.includes(p),
    homedir: () => (isWindows ? 'C:\\Users\\fixture' : '/home/fixture'),
    join: isWindows ? win32.join : join,
    process: { env, cwd: () => cwd },
    spawnSync: ((...args: unknown[]) => {
      calls.push(args);
      return whereResult;
    }) as typeof spawnSync,
  })();
  return { result, calls };
}

function runVersionCheck(root: string) {
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: root };
  delete env.CLAUDE_MEM_CODEX_HOOK;

  return spawnSync('node', [VERSION_CHECK_SCRIPT], {
    encoding: 'utf-8',
    env,
  });
}

describe('plugin/scripts/version-check.js install marker compatibility', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = join(
      tmpdir(),
      `version-check-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(join(tempDir, 'package.json'), JSON.stringify({ version: '12.4.4' }));
    // Pre-create node_modules so version-check's Setup-phase dependency
    // auto-install (gh #2649) short-circuits — these tests are about
    // .install-version marker compatibility, not dependency materialisation.
    mkdirSync(join(tempDir, 'node_modules'), { recursive: true });
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('accepts a matching legacy plain-text marker without an upgrade hint', () => {
    writeFileSync(join(tempDir, '.install-version'), '12.4.4\n');

    const result = runVersionCheck(tempDir);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('accepts a matching legacy plain-text marker with a leading v', () => {
    writeFileSync(join(tempDir, '.install-version'), 'v12.4.4\n');

    const result = runVersionCheck(tempDir);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('refreshes a mismatched legacy marker instead of nagging when dependencies are complete (#3092)', () => {
    writeFileSync(join(tempDir, '.install-version'), '12.4.3\n');

    const result = runVersionCheck(tempDir);

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('upgraded to');
    const marker = JSON.parse(readFileSync(join(tempDir, '.install-version'), 'utf-8'));
    expect(marker.version).toBe('12.4.4');
  });
});

describe('plugin/scripts/version-check.js Windows bun lookup', () => {
  it('uses the System32 where.exe as argv with windowsHide and no shell', () => {
    const { calls } = runFindBun({ status: 0, stdout: 'C:\\tools\\bun.exe\r\n' }, {
      existingPaths: ['C:\\tools\\bun.exe'],
    });

    expect(calls.length).toBe(1);
    const [exe, args, options] = calls[0] as [string, string[], Record<string, unknown>];
    expect(exe).toBe('C:\\Windows\\System32\\where.exe');
    expect(args).toEqual(['bun']);
    expect(options.windowsHide).toBe(true);
    expect(options).not.toHaveProperty('shell');
  });

  it('ignores a bun.exe planted in the current directory and takes the PATH hit', () => {
    const { result } = runFindBun({
      status: 0,
      stdout: 'C:\\Users\\fixture\\project\\bun.exe\r\nC:\\tools\\bun.exe\r\n',
    }, {
      existingPaths: ['C:\\Users\\fixture\\project\\bun.exe', 'C:\\tools\\bun.exe'],
    });

    expect(result).toBe('C:\\tools\\bun.exe');
  });

  it('ignores a bun.cmd planted in the current directory', () => {
    const { result } = runFindBun({
      status: 0,
      stdout: 'C:\\Users\\fixture\\project\\bun.cmd\r\n',
    }, {
      existingPaths: ['C:\\Users\\fixture\\project\\bun.cmd'],
    });

    // No PATH hit outside cwd; falls back to the known install path lookup (none exist here).
    expect(result).toBeNull();
  });

  it('returns the absolute PATH hit instead of the bare name (cmd.exe drops a long PATH)', () => {
    const { result } = runFindBun({
      status: 0,
      stdout: 'C:\\tools\\bun.cmd\r\n',
    }, {
      existingPaths: ['C:\\tools\\bun.cmd'],
    });

    expect(result).toBe('C:\\tools\\bun.cmd');
  });

  it('prefers bun.exe over bun.cmd in the same directory', () => {
    const { result } = runFindBun({
      status: 0,
      stdout: 'C:\\tools\\bun.cmd\r\nC:\\tools\\bun.exe\r\n',
    }, {
      existingPaths: ['C:\\tools\\bun.cmd', 'C:\\tools\\bun.exe'],
    });

    expect(result).toBe('C:\\tools\\bun.exe');
  });

  it('falls back to the known ~/.bun install when every PATH hit is in the current directory', () => {
    const { result } = runFindBun({
      status: 0,
      stdout: 'C:\\Users\\fixture\\project\\bun.exe\r\n',
    }, {
      existingPaths: ['C:\\Users\\fixture\\project\\bun.exe', 'C:\\Users\\fixture\\.bun\\bin\\bun.exe'],
    });

    expect(result).toBe('C:\\Users\\fixture\\.bun\\bin\\bun.exe');
  });

  it('treats a non-existent where hit as unusable', () => {
    const { result } = runFindBun({ status: 0, stdout: 'C:\\ghost\\bun.exe\r\n' }, {
      existingPaths: [],
    });

    expect(result).toBeNull();
  });

  it('uses which as argv without a shell on POSIX', () => {
    const { calls, result } = runFindBun({ status: 0, stdout: '/usr/local/bin/bun\n' }, {
      isWindows: false,
    });

    expect(result).toBe('bun');
    expect(calls).toEqual([['which', ['bun'], { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }]]);
  });
});
