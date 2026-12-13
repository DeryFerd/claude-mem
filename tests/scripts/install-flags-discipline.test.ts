import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const script = join(import.meta.dir, '..', '..', 'scripts', 'check-install-scripts-discipline.js');

function runOn(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'install-flags-'));
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    for (const [name, body] of Object.entries(files)) writeFileSync(join(root, name), body);
    const result = spawnSync(process.execPath, [script], {
      env: { ...process.env, CLAUDE_MEM_DISCIPLINE_ROOT: root },
      encoding: 'utf-8',
    });
    return { status: result.status, out: String(result.stdout) + String(result.stderr) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('install-flags discipline check', () => {
  test('passes when every install call carries --ignore-scripts', () => {
    const result = runOn({ 'scripts/a.cjs': "execSync('bun install --ignore-scripts', {});\n" });
    expect(result.status).toBe(0);
  });

  test('fails on an install call without the flag', () => {
    const result = runOn({ 'scripts/a.cjs': "execSync('bun install', {});\n" });
    expect(result.status).toBe(1);
    expect(result.out).toContain('scripts/a.cjs:1');
  });

  test('ignores prose comments and non-install commands', () => {
    const result = runOn({
      'src/a.ts': "// run bun install in the marketplace\nconst x = 'bun run build';\n",
    });
    expect(result.status).toBe(0);
  });

  test('catches npm ci and npm install too', () => {
    const result = runOn({ 'src/b.ts': "execSync('npm ci', {});\nexecFileSync('npm', ['install'], {});\n" });
    expect(result.status).toBe(1);
  });
});
