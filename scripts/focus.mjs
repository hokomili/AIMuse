// Local development only. No default discovery and no shared Playwright cleanup target.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { runBrowser } from './test-impact.mjs';

const supplied = process.argv.slice(2).map(arg => arg.startsWith('tests\\') ? arg.replaceAll('\\', '/') : arg);
const [file] = supplied;
const isUnit = path => /^tests\/(?:[\w-]+\/)*[\w.-]+\.test\.(?:ts|mjs)$/.test(path);
const browser = /^tests\/renderer-browser\/[\w.-]+\.spec\.ts$/.test(file);
const grouped = supplied.length > 1 && supplied.every(isUnit);
const files = grouped ? [...new Set(supplied)] : [file];
const pattern = grouped ? undefined : supplied[1];
if (!file || (!grouped && supplied.length > 2) || (browser ? !pattern?.trim() : !isUnit(file)) ||
    (!grouped && pattern?.startsWith('tests/')) || process.env.AIMUSE_FORMAL_RUN_ROOT !== undefined ||
    files.some(path => !existsSync(path) || realpathSync(path) !== resolve(path))) {
  console.error('Use npm run focus -- tests/area/file.test.ts [more test files or one name-pattern] or npm run focus -- tests/renderer-browser/file.spec.ts "name-pattern" outside formal runs.');
  process.exit(2);
}
if (browser) {
  runBrowser(files, pattern);
} else {
  const args = ['node_modules/vitest/vitest.mjs', 'run', ...files, ...(pattern ? ['-t', pattern] : [])];
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
