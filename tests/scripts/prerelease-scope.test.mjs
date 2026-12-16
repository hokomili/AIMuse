import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { windowsSdkRoots } from '../../scripts/release-content-inventory.mjs';
import { executableSuffixes, windowsEnvironment } from '../../scripts/release-inputs.mjs';
import { describe, expect, it } from 'vitest';
import { assertScopeSelection, createScopeSelection, distributionEnvironment, HOTFIX_SCOPE, INTERNAL_RC_CASES, INTERNAL_RC_SCOPE, PRERELEASE_SCOPE, releaseStages } from '../../scripts/release-scope.mjs';

const contract = JSON.parse(readFileSync('scripts/formal-release-contract.json', 'utf8'));
const mac = { platform: 'darwin', architecture: 'arm64', scope: PRERELEASE_SCOPE };
const windows = { platform: 'win32', architecture: 'x64', scope: PRERELEASE_SCOPE };
const distribution = { identity: 'Developer ID Application: Fixture (ABCDE12345)', profile: 'fixture', keychain: '/keys/login.keychain-db' };
const unsigned = { mode: 'unsigned-with-checksums' };

it('scopes the CLI fix to verified ZIPs and focused checks on both platforms', () => {
  expect(contract.hotfix.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
  const scope = HOTFIX_SCOPE;
  const plan = releaseStages(contract, 3, scope);
  expect(plan.slice(0, -1)).toEqual(releaseStages(contract, 3, PRERELEASE_SCOPE)
    .slice(0, -1).filter(stage => stage.id !== 'scoped-performance-automation'));
  expect(plan.at(-1).command.name).toBe('test:rc5');
  expect(() => createScopeSelection({ ...windows, scope }, contract)).toThrow(/consent/u);
  const portable = createScopeSelection({ ...windows, scope, distribution: unsigned }, contract);
  expect(portable.requiredArtifactKinds).toEqual(['zip']);
  expect(portable.requiredCaseIds).toContain('RC5-packaged-cli');
  expect(portable.requiredCaseIds).not.toContain('RC-F-03');
  const signed = createScopeSelection({ ...mac, scope, distribution }, contract);
  expect(distributionEnvironment({ scopeSelection: signed }, 'verify-package-after-freeze'))
    .toMatchObject({ AIMUSE_REQUIRE_MACOS_SIGNED: '1', AIMUSE_REQUIRE_MACOS_NOTARIZED: '1' });
});

describe('joint RC4 prerelease', () => {
  it('requires Vitest after archive checks and keeps standalone browser regression outside the release', () => {
    expect(contract.prerelease.version).toBe('0.1.0-rc.4');
    expect(() => createScopeSelection({ ...windows, scope: 'public-prerelease-rc3', distribution: unsigned }, contract)).toThrow();
    const unchanged = releaseStages(contract, 3, INTERNAL_RC_SCOPE);
    const stages = releaseStages(contract, 3, PRERELEASE_SCOPE);
    expect(stages[0]).toEqual({ ...unchanged[0], command: { type: 'npm-script', name: 'verify:source' } });
    expect(stages.slice(1, -1)).toEqual(unchanged.slice(1));
    expect(stages.at(-1)).toEqual({ id: 'verify-tests', command: { type: 'npm-script', name: 'test:unit:all' }, packageSubjectRequired: true });
    expect(stages).toHaveLength(13);
    expect(stages.map(stage => stage.id)).not.toContain('verify-renderer');
    expect(JSON.stringify(contract)).not.toContain('rendererBrowser');
    expect(stages.filter(stage => stage.id === 'packaged-e2e-from-subject')).toHaveLength(1);
    expect(stages.filter(stage => stage.id === 'scoped-performance-automation')).toHaveLength(1);
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(scripts['preverify:source']).toBe('npm run qa:runtime');
    expect(scripts['release:windows']).toBe('npm run test:level3:auto -- --windows-prerelease');
    expect(stages.filter(stage => stage.id === 'native-test')).toHaveLength(1);
    expect(stages.find(stage => stage.id === 'package-preflight').command.name).toBe('package:preflight');
    expect(scripts['package:preflight']).toContain('package-platform-preflight.mjs');
    expect(scripts['package:preflight']).not.toContain('native:build');
    expect(scripts.prepackage).toContain('native:build');
    expect(scripts['verify:source']).toBe('npm run typecheck && npm run lint');
    expect(scripts['verify:all']).toBe('npm run verify:source && npm run test:unit:all');
    expect(scripts['test:unit:all']).toBe('vitest run');
    expect(scripts['test:renderer:headless']).toBe('playwright test --config=playwright.renderer.config.ts');
    for (const level of [1, 2, 3]) expect(releaseStages(contract, level)[0].command.name).toBe('verify:all');
    const altered = structuredClone(contract);
    altered.prerelease.unitScript = 'test:cost';
    expect(() => releaseStages(altered, 3, PRERELEASE_SCOPE)).toThrow(/gate changed/u);
    altered.prerelease.unitScript = 'test:unit:all';
    altered.prerelease.rendererScript = 'test:renderer:headless';
    expect(() => releaseStages(altered, 3, PRERELEASE_SCOPE)).toThrow(/gate changed/u);
  });

  it('pins the SDK version directory shared by the x64 tools, headers and libraries', () => {
    const root = 'C:\\Program Files (x86)\\Windows Kits\\10';
    const compiler = root + '\\bin\\10.0.26100.0\\x64\\rc.exe';
    expect(windowsSdkRoots(compiler)).toEqual({
      sdkTools: root + '\\bin\\10.0.26100.0',
      sdkInclude: root + '\\Include\\10.0.26100.0',
      sdkLib: root + '\\Lib\\10.0.26100.0',
    });
    expect(() => windowsSdkRoots(compiler.replace('x64', 'arm64'))).toThrow(/SDK layout/u);
    expect(() => windowsSdkRoots(compiler.replace('10.0.26100.0', 'latest'))).toThrow(/SDK layout/u);
  });

  it('discovers Windows tools using native environment casing and one executable suffix', () => {
    const environment = windowsEnvironment({ Path: 'Tool path', ComSpec: 'cmd.exe', systemroot: 'System', Pathext: '.EXE;.CMD' });
    expect(environment).toEqual({ PATH: 'Tool path', ComSpec: 'cmd.exe', SystemRoot: 'System', PATHEXT: '.EXE;.CMD' });
    expect(executableSuffixes('cl.exe', environment.PATHEXT)).toEqual(['']);
    expect(executableSuffixes('git', environment.PATHEXT)).toEqual(['.EXE', '.CMD']);
  });

  it('preserves all base obligations and binds each platform to its own exact artifact set', () => {
    for (const target of [{ ...mac, distribution }, { ...windows, distribution: unsigned }]) {
      const scopeSelection = createScopeSelection(target, contract);
      const root = resolve('test-results/luna-high/fixture');
      const inputs = {
        schemaVersion: 3, level: 3, scopeSelection,
        toolchain: { platform: target.platform, architecture: target.architecture },
        paths: { architecture: target.architecture, formalRunRoot: root, packageContentManifest: join(root, 'package-content.json'),
          releaseArtifactsManifest: join(root, 'release-artifacts', 'manifest.json') },
      };
      assertScopeSelection(inputs, contract);
      expect(scopeSelection.requiredCaseIds).toEqual(expect.arrayContaining([...INTERNAL_RC_CASES, ...contract.prerelease.additionalCaseIds]));
      expect(scopeSelection.requiredCaseIds.includes('RC-F-03')).toBe(target.platform === 'win32');
      expect(scopeSelection.requiredArtifactKinds).toEqual(target.platform === 'win32' ? ['setup-exe', 'nupkg', 'releases', 'zip'] : ['zip']);
      expect(scopeSelection.requiredPlatforms).toEqual(['darwin-arm64', 'win32-x64']);
      scopeSelection.requiredCaseIds.pop();
      expect(() => assertScopeSelection(inputs, contract)).toThrow(/drifted/u);
    }
    expect(releaseStages(contract, 3).filter(stage => stage.id === 'package-artifact-once')).toHaveLength(1);
  });

  it('limits notarization to the package stage and requires signature checks on every frozen Mac build verification', () => {
    const inputs = {
      scopeSelection: createScopeSelection({ ...mac, distribution }, contract),
      paths: { workspace: resolve('fixture') }, executionEnvironment: { PATH: '/bin:/usr/bin', HOME: '/private/isolated' },
    };
    for (const tool of ['security', 'codesign', 'xcrun']) {
      expect(contract.declaredTooling.controlPaths).toContain('scripts/apple-signing/' + tool);
    }
    expect(distributionEnvironment(inputs, 'package-artifact-once')).toEqual({
      PATH: join(inputs.paths.workspace, 'scripts', 'apple-signing') + ':/bin:/usr/bin',
      AIMUSE_MACOS_SIGN_IDENTITY: distribution.identity, AIMUSE_NOTARY_PROFILE: distribution.profile, AIMUSE_NOTARY_KEYCHAIN: distribution.keychain,
    });
    for (const { id } of releaseStages(contract, 3)) {
      if (id === 'package-artifact-once') continue;
      expect(distributionEnvironment(inputs, id)).toEqual(id.startsWith('verify-package-after-') ? {
        AIMUSE_MACOS_SIGN_IDENTITY: distribution.identity, AIMUSE_REQUIRE_MACOS_SIGNED: '1', AIMUSE_REQUIRE_MACOS_NOTARIZED: '1',
      } : {});
    }
  });

  it('rejects missing consent, signing downgrades and mixing in the internal RC scope', () => {
    expect(() => createScopeSelection(windows, contract)).toThrow(/consent/u);
    expect(() => createScopeSelection({ ...mac, distribution: unsigned }, contract)).toThrow(/Developer ID/u);
    expect(() => createScopeSelection({ ...mac, scope: INTERNAL_RC_SCOPE, distribution }, contract)).toThrow();
    const internal = createScopeSelection({ ...mac, scope: INTERNAL_RC_SCOPE }, contract);
    expect(internal.excludedScope).toContain('public-distribution');
    expect(distributionEnvironment({ scopeSelection: internal }, 'package-artifact-once')).toEqual({});
    const altered = structuredClone(contract);
    altered.prerelease.globalRcPassFromSinglePlatform = true;
    expect(() => createScopeSelection({ ...windows, distribution: unsigned }, altered)).toThrow(/contract changed/u);
  });
});
