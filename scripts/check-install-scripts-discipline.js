#!/usr/bin/env node
// Install-flags discipline guard.
//
// Enforces: every install CALL SITE in scripts/ and src/ passes --ignore-scripts
// to bun or npm. The repo already relies on that flag everywhere it installs
// (src/npx-cli/install/setup-runtime.ts, scripts/gen-plugin-lockfile.cjs,
// scripts/build-worker-binary.js, src/npx-cli/commands/install.ts), because
// dependency install scripts are what broke installs before (#2910, #3152), and
// that is why scripts/check-postinstall-allowlist.js exists. That guard covers the
// dependency side; this one covers the call-site side, so a new install call
// cannot quietly reintroduce lifecycle scripts.
//
// A line only counts when it also contains a process-spawning call, so user-facing
// advice such as "npm install -g @anthropic-ai/claude-code" is not a violation.
// Scope: scripts/ and src/, excluding node_modules. Add an entry to ALLOW, with a
// reason, for a deliberate exception.

import { readdirSync, readFileSync } from 'fs';
import { join, relative, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const repoRoot = process.env.CLAUDE_MEM_DISCIPLINE_ROOT
  ? resolve(process.env.CLAUDE_MEM_DISCIPLINE_ROOT)
  : join(dirname(fileURLToPath(import.meta.url)), '..');

/** Deliberate exceptions: path relative to the root, plus why the flag is not used. */
const ALLOW = new Map([]);

const SEARCH_DIRS = ['scripts', 'src'];
const CODE_FILE = /\.(cjs|mjs|js|ts|mts|cts)$/;
const CALL_SITE = /\b(execSync|execFileSync|spawnSync|execFile|spawn|exec)\s*\(/;
const INSTALL_COMMAND = /\b(bun\s+install|bun\s+add|npm\s+install|npm\s+ci)\b/;
const FLAG = '--ignore-scripts';

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && CODE_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

const files = SEARCH_DIRS.flatMap(dir => walk(join(repoRoot, dir), []));
const violations = [];

for (const file of files) {
  const rel = relative(repoRoot, file).replace(/\\/g, '/');
  if (ALLOW.has(rel)) continue;
  let lines;
  try {
    lines = readFileSync(file, 'utf-8').split(/\r?\n/);
  } catch {
    continue;
  }
  lines.forEach((line, index) => {
    if (!INSTALL_COMMAND.test(line)) return;
    if (!CALL_SITE.test(line)) return;
    if (line.includes(FLAG)) return;
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    violations.push({ file: rel, line: index + 1, text: trimmed.slice(0, 160) });
  });
}

if (violations.length === 0) {
  console.log('Install-flags discipline: ' + files.length + ' files scanned, every install call passes ' + FLAG + '.');
  process.exit(0);
}

console.error('Install-flags discipline: these install calls do not pass ' + FLAG + ':');
for (const violation of violations) {
  console.error('  ' + violation.file + ':' + violation.line + '  ' + violation.text);
}
console.error('Pass ' + FLAG + ', or add the path to ALLOW in scripts/check-install-scripts-discipline.js with a reason.');
process.exit(1);
