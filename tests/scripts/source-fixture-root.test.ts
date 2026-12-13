import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownedSourceRoot } from '../fixtures/owned-source-root';

function base() { return mkdtempSync(join(process.env.AIMUSE_HARNESS_FIXTURE_ROOT!, 'root-contract-')); }
describe('owned source fixture allocation', () => {
  it('allocates distinct fresh roots in the declared formal run and ignores an ambient maintainer override', () => {
    const workspace = base(), formal = join(workspace, 'test-results', 'luna-high', 'run');
    mkdirSync(formal, { recursive: true, mode: 0o700 });
    const environment = { AIMUSE_FORMAL_RUN_ROOT: formal, AIMUSE_SOURCE_FIXTURE_ROOT: join(workspace, 'untrusted-override') };
    const first = ownedSourceRoot(environment, workspace), second = ownedSourceRoot(environment, workspace);
    expect(first.startsWith(join(formal, 'source-fixtures') + sep)).toBe(true);
    expect(first).not.toBe(second);
    writeFileSync(join(first, 'preserved.txt'), 'owned first attempt', { flag: 'wx' });
  });
  it('refuses a formal root outside the declared source evidence tree', () => {
    const workspace = base();
    expect(() => ownedSourceRoot({ AIMUSE_FORMAL_RUN_ROOT: workspace }, workspace)).toThrow(/below the declared run/);
  });
  it('requires an absolute real private maintainer directory', () => {
    expect(() => ownedSourceRoot({ AIMUSE_SOURCE_FIXTURE_ROOT: 'relative' })).toThrow(/absolute/);
    const directory = base(), file = join(directory, 'file'); writeFileSync(file, 'not a directory');
    expect(() => ownedSourceRoot({ AIMUSE_SOURCE_FIXTURE_ROOT: file })).toThrow(/real canonical directory/);
    if (process.platform !== 'win32') {
      chmodSync(directory, 0o755);
      expect(() => ownedSourceRoot({ AIMUSE_SOURCE_FIXTURE_ROOT: directory })).toThrow(/owner-private/);
      chmodSync(directory, 0o700);
    }
    expect(ownedSourceRoot({ AIMUSE_SOURCE_FIXTURE_ROOT: directory }).startsWith(directory)).toBe(true);
  });
});
