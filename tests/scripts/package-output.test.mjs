import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAC_DEVELOPMENT_SLOT_GIT_KEY, assertMacDevelopmentTarget, assertMacMakeAllowed, macDevelopmentOutput, packageOutput, readGitConfigValue } from '../../scripts/package-output.mjs';

const homes = [];
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

// Keep these cases independent of the developer's own repository setting.
const noGitConfig = () => undefined;
const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

describe('Mac development package storage', () => {
  it('uses the same single slot across source worktrees', () => {
    const options = { platform: 'darwin', home: '/Users/test', environment: {}, readGitConfig: noGitConfig };
    expect(packageOutput({ ...options, workspace: '/repo' })).toBe(packageOutput({ ...options, workspace: '/other-worktree' }));
    expect(packageOutput(options)).toBe(resolve('/Users/test/Library/Caches/AIMuse/development'));
  });

  it('moves the single slot through the repository Git setting, shared by worktrees', () => {
    const slot = resolve('/Volumes/External/AIMuse/development');
    const readGitConfig = (_workspace, key) => (key === MAC_DEVELOPMENT_SLOT_GIT_KEY ? slot : undefined);
    const options = { platform: 'darwin', home: '/Users/test', environment: {}, readGitConfig };
    expect(packageOutput({ ...options, workspace: '/repo' })).toBe(slot);
    expect(packageOutput({ ...options, workspace: '/other-worktree' })).toBe(slot);
    expect(() => assertMacDevelopmentTarget({ output: slot, home: '/Users/test', workspace: '/repo', readGitConfig, architecture: 'arm64', hostArchitecture: 'arm64' })).not.toThrow();
    expect(() => assertMacDevelopmentTarget({ output: '/Users/test/Library/Caches/AIMuse/development', home: '/Users/test', workspace: '/repo', readGitConfig })).toThrow('Mac development output must be');
    expect(() => packageOutput({ ...options, workspace: '/repo', environment: { AIMUSE_FORGE_OUT_DIR: '/Users/test/Library/Caches/AIMuse/development' } })).toThrow('one shared slot');
  });

  it('rejects a relative slot setting or one inside the source checkout', () => {
    expect(() => macDevelopmentOutput('/Users/test', { workspace: '/repo', readGitConfig: () => 'relative/development' })).toThrow('absolute directory');
    expect(() => macDevelopmentOutput('/Users/test', { workspace: '/repo', readGitConfig: () => '/repo/out/development' })).toThrow('outside the source checkout');
    expect(() => macDevelopmentOutput('/Users/test', { workspace: '/repo', readGitConfig: () => '/repo' })).toThrow('outside the source checkout');
  });

  it.skipIf(!hasGit)('reads the slot setting from the repository configuration only', () => {
    const repository = mkdtempSync(join(tmpdir(), 'aimuse-output-repo-'));
    homes.push(repository);
    expect(readGitConfigValue(repository, MAC_DEVELOPMENT_SLOT_GIT_KEY)).toBeUndefined();
    execFileSync('git', ['init', '-q'], { cwd: repository });
    execFileSync('git', ['config', MAC_DEVELOPMENT_SLOT_GIT_KEY, '/Volumes/External/AIMuse/development'], { cwd: repository });
    expect(readGitConfigValue(repository, MAC_DEVELOPMENT_SLOT_GIT_KEY)).toBe('/Volumes/External/AIMuse/development');
  });

  it('rejects output overrides aimed at locked apps or dated copies', () => {
    for (const output of ['/repo/test-results/locked/package', '/repo/out/build-20260928']) {
      expect(() => packageOutput({ platform: 'darwin', home: '/Users/test', readGitConfig: noGitConfig, environment: { AIMUSE_FORGE_OUT_DIR: output } })).toThrow('one shared slot');
    }
  });

  it('keeps explicitly isolated formal package output', () => {
    const formal = resolve('/repo/test-results/luna-high/next-rc');
    const environment = { AIMUSE_FORMAL_RUN_ROOT: formal, AIMUSE_FORGE_OUT_DIR: join(formal, 'package-output') };
    expect(packageOutput({ platform: 'darwin', workspace: '/repo', readGitConfig: noGitConfig, environment })).toBe(environment.AIMUSE_FORGE_OUT_DIR);
    expect(() => packageOutput({ platform: 'darwin', workspace: '/repo', readGitConfig: noGitConfig, environment: { ...environment, AIMUSE_FORGE_OUT_DIR: '/repo/test-results/locked/package' } })).toThrow('strictly inside');
    expect(() => packageOutput({ platform: 'darwin', workspace: '/repo', readGitConfig: noGitConfig, environment: { AIMUSE_FORMAL_RUN_ROOT: '/repo/test-results/locked' } })).toThrow('run-scoped');
  });

  it('leaves Windows output selection unchanged', () => {
    expect(packageOutput({ platform: 'win32', workspace: '/repo', environment: {} })).toBe(resolve('/repo/out'));
    expect(packageOutput({ platform: 'win32', workspace: '/repo', environment: { AIMUSE_FORGE_OUT_DIR: '/isolated/package' } })).toBe(resolve('/isolated/package'));
  });

  it('rejects multiple development architectures and development archives', () => {
    expect(() => assertMacDevelopmentTarget({ output: macDevelopmentOutput('/Users/test', { readGitConfig: noGitConfig }), home: '/Users/test', readGitConfig: noGitConfig, architecture: 'x64', hostArchitecture: 'arm64' })).toThrow('host architecture');
    expect(() => assertMacMakeAllowed({})).toThrow('one unpacked app');
    expect(() => assertMacMakeAllowed({ AIMUSE_FORMAL_RUN_ROOT: '/repo/test-results/luna-high/next-rc' })).not.toThrow();
  });

  it.skipIf(process.platform === 'win32')('rejects a symlink redirect before Forge can overwrite another app', () => {
    const home = mkdtempSync(join(tmpdir(), 'aimuse-output-'));
    homes.push(home);
    const target = join(home, 'locked');
    mkdirSync(target);
    mkdirSync(join(home, 'Library', 'Caches'), { recursive: true });
    symlinkSync(target, join(home, 'Library', 'Caches', 'AIMuse'));
    expect(() => assertMacDevelopmentTarget({ output: macDevelopmentOutput(home, { readGitConfig: noGitConfig }), home, readGitConfig: noGitConfig })).toThrow('real directory');
  });

  it.skipIf(process.platform === 'win32')('rejects a symlink redirect in a configured slot too', () => {
    // Resolve the temporary root first so the only alias on the path is the one under test.
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aimuse-output-')));
    homes.push(root);
    const target = join(root, 'locked');
    mkdirSync(target);
    symlinkSync(target, join(root, 'external'));
    const slot = join(root, 'external', 'development');
    const readGitConfig = () => slot;
    expect(() => assertMacDevelopmentTarget({ output: macDevelopmentOutput(root, { workspace: '/repo', readGitConfig }), home: root, workspace: '/repo', readGitConfig })).toThrow('real directory');
  });

  it('does not accumulate a second architecture after switching Node runtimes', () => {
    const home = mkdtempSync(join(tmpdir(), 'aimuse-output-'));
    homes.push(home);
    const output = macDevelopmentOutput(home, { readGitConfig: noGitConfig });
    mkdirSync(join(output, 'AIMuse-darwin-x64'), { recursive: true });
    expect(() => assertMacDevelopmentTarget({ output, home, readGitConfig: noGitConfig, architecture: 'arm64', hostArchitecture: 'arm64' })).toThrow('Retire the previous');
  });
});
