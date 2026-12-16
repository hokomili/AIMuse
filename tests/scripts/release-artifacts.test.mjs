import childProcess from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { windowsInstallerVendor, windowsPackageCopy } from '../../scripts/windows-package-copy.mjs';
import { makeFrozenPackage } from '../../scripts/release-artifacts.mjs';
import { verifyFrozenPackageContent, verifyReleaseArtifacts } from '../../scripts/release-artifact-verifier.mjs';
import { assertScopeSelection, createScopeSelection } from '../../scripts/release-scope.mjs';
import { hash, internalRcFixture, writePrivate } from './internal-rc-fixture.mjs';

it('confines the Windows Forge search to staging and restores the source directory', () => {
  const original = resolve('source');
  const resources = resolve('staged', 'resources');
  const app = join(resources, 'app');
  let cwd = original;
  const copy = windowsPackageCopy({ cwd: () => cwd, chdir: path => { cwd = path; } });
  expect(() => copy.enter('resources/app')).toThrow(/absolute/);
  expect(() => copy.enter(original)).toThrow(/resources/);
  copy.enter(app);
  expect(cwd).toBe(resources);
  expect(() => copy.enter(app)).toThrow(/Concurrent/);
  copy.restore(app);
  expect(cwd).toBe(original);
  copy.enter(app);
  expect(() => copy.restore(original)).toThrow(/changed/);
  expect(cwd).toBe(original);
});

const roots = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => process.env.AIMUSE_HARNESS_FIXTURE_ROOT ? undefined : rm(root, { recursive: true, force: true }))));
async function fixture(options = {}) {
  const workspace = await mkdtemp(join(process.env.AIMUSE_HARNESS_FIXTURE_ROOT || tmpdir(), 'aimuse-scoped-artifacts-'));
  roots.push(workspace);
  const runRoot = join(workspace, 'test-results', 'luna-high', 'synthetic');
  await mkdir(runRoot, { recursive: true, mode: 0o700 });
  const contract = JSON.parse(await readFile(resolve('scripts/formal-release-contract.json'), 'utf8'));
  return { contract, ...await internalRcFixture({ workspace, runRoot, contract, platform: 'darwin', ...options }) };
}
async function verify(value, reference = value.releaseReference) {
  const packageContent = await verifyFrozenPackageContent({ inputs: value.inputs, contract: value.contract, subject: value.subject, reference: value.contentReference });
  return verifyReleaseArtifacts({ inputs: value.inputs, contract: value.contract, subject: value.subject, packageContent, reference });
}

it('keeps Squirrel diagnostics outside installed dependencies and the published artifacts', async () => {
  const workspace = await mkdtemp(join(process.env.AIMUSE_HARNESS_FIXTURE_ROOT || tmpdir(), 'aimuse-maker-'));
  roots.push(workspace);
  const original = join(workspace, 'node_modules', 'electron-winstaller', 'vendor');
  const output = join(workspace, 'out');
  await mkdir(original, { recursive: true });
  await mkdir(output);
  await writeFile(join(original, 'Squirrel.exe'), 'pinned');
  const vendor = windowsInstallerVendor(workspace, output);
  expect(vendor.startsWith(join(output, 'squirrel-tools-'))).toBe(true);
  expect(await readFile(join(vendor, 'Squirrel.exe'), 'utf8')).toBe('pinned');
  await writeFile(join(vendor, 'Squirrel-Releasify.log'), 'installer log');
  await writeFile(join(vendor, 'Squirrel.exe'), 'local');
  expect(await readFile(join(original, 'Squirrel.exe'), 'utf8')).toBe('pinned');
  await expect(readFile(join(original, 'Squirrel-Releasify.log'))).rejects.toMatchObject({ code: 'ENOENT' });
});

describe('scoped RC synthetic artifact bindings', () => {
  it('uses the installed Forge API with packaging disabled and the exact declared target', async () => {
    const { api } = await import('@electron-forge/core');
    const maker = vi.spyOn(api, 'make').mockResolvedValue([]);
    try {
      await makeFrozenPackage({ paths: { workspace: 'work', forgeOutDirectory: 'out' }, scopeSelection: { platform: 'darwin', architecture: 'arm64' } });
      expect(maker).toHaveBeenCalledExactlyOnceWith({ dir: 'work', outDir: 'out', platform: 'darwin', arch: 'arm64', skipPackage: true, interactive: false });
      await makeFrozenPackage({ paths: { workspace: 'work', forgeOutDirectory: 'out' },
        scopeSelection: { id: 'public-prerelease-rc5', platform: 'win32', architecture: 'x64' } });
      expect(maker).toHaveBeenLastCalledWith(expect.objectContaining({ overrideTargets: ['zip'], skipPackage: true }));
    } finally { maker.mockRestore(); }
  });

  it('requires both pinned Squirrel executables only inside the prerelease NuGet package', async () => {
    const options = { platform: 'win32', publicWindows: true };
    const stamp = vi.spyOn(childProcess, 'execFileSync').mockImplementation((tool, [command, source, output], { cwd }) => {
      expect(tool.endsWith(join('electron-winstaller', 'vendor', 'WriteZipToSetup.exe'))).toBe(true);
      expect(command).toBe('--copy-stub-resources');
      expect(readFileSync(source, 'utf8')).toBe('synthetic win32 applicationExecutable\n');
      expect(output).toBe(join(cwd, 'AIMuse_ExecutionStub.exe'));
      expect(readFileSync(output, 'utf8')).toBe('synthetic template');
      writeFileSync(output, 'synthetic launcher');
    });
    onTestFinished(() => stamp.mockRestore());
    const value = await fixture(options);
    await expect(verify(value)).resolves.toHaveProperty('reference');
    const alteredSubject = structuredClone(value.subject);
    alteredSubject.manifest.subject.files.applicationExecutable.sha256 = '0'.repeat(64);
    await expect(verify({ ...value, subject: alteredSubject })).rejects.toThrow(/launcher inputs/u);
    stamp.mockImplementationOnce(() => { throw new Error('Stamp failed'); });
    await expect(verify(value)).rejects.toThrow(/Stamp failed/u);
    stamp.mockImplementationOnce((_tool, [, , output]) => writeFileSync(output, 'different launcher'));
    await expect(verify(value)).rejects.toThrow(/bytes drifted/u);
    for (const pin of ['templateSha256', 'builderSha256']) {
      const changed = structuredClone(value.contract);
      changed.prerelease.windowsExecutionStub[pin] = '0'.repeat(64);
      await expect(verify({ ...value, contract: changed })).rejects.toThrow(/launcher inputs/u);
    }
    for (const archiveMutation of [
      (entries, kind) => kind === 'nupkg' ? [...entries, ['Lib/net45/other.exe', Buffer.from('unexpected')]] : entries,
      entries => entries.filter(([name]) => !name.endsWith('AIMuse_ExecutionStub.exe')),
      entries => entries.map(([name, bytes]) => [name, name.endsWith('AIMuse_ExecutionStub.exe') ? Buffer.alloc(bytes.length) : bytes]),
      (entries, kind) => kind === 'zip' ? [...entries, ['AIMuse_ExecutionStub.exe', Buffer.from('synthetic launcher')]] : entries,
      entries => entries.filter(([name]) => !name.endsWith('squirrel.exe')),
      entries => entries.map(([name, bytes]) => [name, name.endsWith('squirrel.exe') ? Buffer.alloc(bytes.length) : bytes]),
      (entries, kind) => kind === 'zip' ? [...entries, ['squirrel.exe', Buffer.from('synthetic updater')]] : entries,
    ]) {
      await expect(verify(await fixture({ ...options, archiveMutation }))).rejects.toThrow(/missing frozen|bytes drifted|unexpected package payload/u);
    }
  });

  it.each(['darwin', 'win32'])('independently verifies synthetic %s artifacts and full package contents without packaging', async platform => {
    const value = await fixture({ platform });
    const result = await verify(value);
    expect(result.files.map(file => file.kind).sort()).toEqual([...value.inputs.scopeSelection.requiredArtifactKinds].sort());
    expect(value.inputs.scopeSelection.requiredCaseIds.includes('RC-F-03')).toBe(platform === 'win32');
    expect(JSON.parse(await readFile(value.inputs.paths.releaseArtifactsManifest, 'utf8')).acceptanceVerdict).toBeNull();
  });

  it('rejects changes to Mac executable permissions even when the file bytes match', async () => {
    const value = await fixture({
      archiveMutation: entries => entries.map(([name, bytes, type]) =>
        [name, bytes, type, name.endsWith('/Contents/MacOS/AIMuse') ? 0o755 : 0o600]),
    });
    await expect(verify(value)).rejects.toThrow(/execute bits drifted/u);
  });

  it('rejects omitted and extra artifact counts even when a producer rebinds its manifest', async () => {
    const value = await fixture();
    let ref = await value.rewriteRelease(record => { record.files = []; });
    await expect(verify(value, ref)).rejects.toThrow(/mandatory platform artifact count/u);
    const fresh = await fixture();
    ref = await fresh.rewriteRelease(async record => {
      const extra = join(fresh.inputs.paths.forgeOutDirectory, 'make', 'extra.zip');
      await copyFile(resolve(fresh.inputs.paths.formalRunRoot, record.files[0].path), extra);
      await chmod(extra, 0o600);
      record.files.push({ ...record.files[0], path: 'package-output/make/extra.zip' });
    });
    await expect(verify(fresh, ref)).rejects.toThrow(/mandatory platform artifact count/u);
  });

  it('rejects changed bank and unrelated resource bytes after the content freeze', async () => {
    for (const name of ['soundfonts/bank.sf2', 'extra-resource.txt']) {
      const value = await fixture();
      await writePrivate(join(value.app, 'Contents', 'Resources', name), 'changed\n');
      await expect(verify(value)).rejects.toThrow(/Complete frozen package content changed/u);
    }
  });

  it('rejects missing or changed archived ASAR/bank bytes even with valid artifact checksums', async () => {
    for (const mutate of [entries => entries.filter(([name]) => !name.endsWith('/app.asar')), entries => entries.map(([name, bytes]) => [name, name.endsWith('/bank.sf2') ? Buffer.alloc(bytes.length, 65) : bytes])]) {
      const value = await fixture({ archiveMutation: mutate });
      await expect(verify(value)).rejects.toThrow(/missing frozen|payload bytes drifted/u);
    }
  });

  it('binds symlink type/target and all runtime resources in a synthetic Mac archive', async () => {
    const value = await fixture({ includeSymlink: true });
    await expect(verify(value)).resolves.toHaveProperty('reference', value.releaseReference);
    for (const mutate of [entries => entries.filter(([name]) => !name.endsWith('/extra-resource.txt')), entries => entries.map(([name, bytes, type]) => [name, bytes, name.endsWith('/current-bank') ? undefined : type]), entries => [...entries, ['AIMuse.app/unexpected-runtime', Buffer.from('unexpected')]]]) {
      const changed = await fixture({ includeSymlink: true, archiveMutation: mutate });
      await expect(verify(changed)).rejects.toThrow(/missing frozen|type drifted|unexpected package payload/u);
    }
  });

  it('refuses maker mutation of the frozen app and a forged Windows RELEASES association', async () => {
    await expect(fixture({ afterMake: async ({ app }) => writePrivate(join(app, 'Contents', 'Resources', 'extra-resource.txt'), 'maker mutation\n') })).rejects.toThrow(/frozen package content changed/u);
    const value = await fixture({ platform: 'win32' });
    const ref = await value.rewriteRelease(record => value.refreshArtifact(record, 'releases', Buffer.from(`${'A'.repeat(40)} other.nupkg 1\n`)));
    await expect(verify(value, ref)).rejects.toThrow(/RELEASES does not bind/u);
  });

  it('rejects forged checksum text, license content and relocated checksum/license evidence', async () => {
    for (const kind of ['checksums', 'licenses']) {
      const value = await fixture();
      const ref = await value.rewriteRelease(async record => {
        Object.assign(record[kind], await writePrivate(resolve(value.inputs.paths.formalRunRoot, record[kind].path), kind === 'licenses' ? '{}\n' : 'forged\n'));
      });
      await expect(verify(value, ref)).rejects.toThrow(/checksum file differs|license observations differ/u);
      const moved = await fixture();
      const movedRef = await moved.rewriteRelease(async record => {
        const bytes = await readFile(resolve(moved.inputs.paths.formalRunRoot, record[kind].path));
        record[kind] = { path: `moved-${kind}`, ...await writePrivate(join(moved.inputs.paths.formalRunRoot, `moved-${kind}`), bytes) };
      });
      await expect(verify(moved, movedRef)).rejects.toThrow(/evidence path drifted/u);
    }
  });

  it('rejects a cross-platform, wrong-subject or producer-approved artifact manifest', async () => {
    for (const change of [record => { record.platform = 'win32'; }, record => { record.packageSubjectSha256 = 'A'.repeat(64); }, record => { record.acceptanceVerdict = 'PASS'; }]) {
      const value = await fixture();
      const ref = await value.rewriteRelease(change);
      await expect(verify(value, ref)).rejects.toThrow(/scope\/platform\/subject binding drifted/u);
    }
  });

  it('requires explicit frozen scope and refuses case/artifact/platform selection drift', async () => {
    const value = await fixture();
    expect(() => createScopeSelection({ platform: 'darwin', architecture: 'arm64' }, value.contract)).toThrow(/explicit --scope/u);
    for (const change of [input => input.scopeSelection.requiredCaseIds.pop(), input => input.scopeSelection.requiredArtifactKinds.push('setup-exe'), input => { input.paths.architecture = 'x64'; }, input => { input.paths.packageContentManifest = join(input.paths.formalRunRoot, 'moved.json'); }]) {
      const inputs = structuredClone(value.inputs); change(inputs);
      expect(() => assertScopeSelection(inputs, value.contract)).toThrow(/drifted|invalid|Unsupported/u);
    }
  });

  it('refuses content evidence whose digest or source bank pins drifted', async () => {
    const value = await fixture();
    await expect(verifyFrozenPackageContent({ inputs: value.inputs, contract: value.contract, subject: value.subject, reference: { ...value.contentReference, sha256: '0'.repeat(64) } })).rejects.toThrow(/evidence bytes drifted/u);
    const bankPath = join(value.inputs.paths.workspace, 'build', 'soundfonts', 'manifest.json');
    const manifest = JSON.parse(await readFile(bankPath, 'utf8')); manifest.files[0].sha256 = hash(Buffer.from('other'));
    await writeFile(bankPath, JSON.stringify(manifest));
    await expect(verify(value)).rejects.toThrow(/differs from source pin/u);
  });
});
