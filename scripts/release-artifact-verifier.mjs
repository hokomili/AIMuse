import { createHash } from 'node:crypto';
import childProcess from 'node:child_process';
import { lstat, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import yauzl from 'yauzl';
import { inventoryContentTree } from './release-content-inventory.mjs';
import { assertScopeSelection, PRERELEASE_SCOPE, selectionDigest, stableStringify } from './release-scope.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const child = (root, path) => { const p = relative(root, path); return p !== '' && p !== '..' && !p.startsWith(`..${sep}`) && !isAbsolute(p); };
function keys(value, expected, label) { if (stableStringify(Object.keys(value ?? {}).sort()) !== stableStringify([...expected].sort())) throw new Error(`${label} fields drifted.`); }
export function artifactKind(path) {
  if (basename(path) === 'RELEASES') return 'releases';
  if (/\.nupkg$/iu.test(path)) return 'nupkg';
  if (/\.exe$/iu.test(path)) return 'setup-exe';
  if (/\.zip$/iu.test(path)) return 'zip';
  throw new Error(`Unexpected release artifact kind: ${path}`);
}
export async function enumerateArtifactFiles(root) {
  const result = [];
  const visit = async path => {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error('Release artifact trees may not contain symlinks.');
    if (info.isDirectory()) for (const name of (await readdir(path)).sort()) await visit(join(path, name));
    else if (info.isFile() && info.nlink === 1) result.push(path);
    else throw new Error('Release artifacts must be ordinary unaliased files.');
  };
  await visit(root);
  return result.sort();
}
export async function readBoundArtifact(runRoot, ref) {
  keys(ref, ['path', 'bytes', 'sha256'], 'Artifact binding');
  if (typeof ref.path !== 'string' || isAbsolute(ref.path) || ref.path.split(/[\\/]/u).includes('..')) throw new Error('Unsafe release evidence path.');
  const path = resolve(runRoot, ref.path);
  if (!child(runRoot, path) || !child(await realpath(runRoot), await realpath(path))) throw new Error('Release evidence escaped the protected root.');
  for (let p = path; p !== runRoot; p = resolve(p, '..')) if ((await lstat(p)).isSymbolicLink()) throw new Error('Release evidence path contains a symlink.');
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) throw new Error('Release evidence is not an owner-private ordinary file.');
  const bytes = await readFile(path);
  if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) throw new Error(`Release evidence bytes drifted: ${ref.path}`);
  return bytes;
}
export async function collectLicenseObservations(workspace) {
  const bytes = await readFile(join(workspace, 'package-lock.json'));
  const lock = JSON.parse(bytes.toString('utf8'));
  const packages = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.includes('node_modules/') || !entry.version) continue;
    if (isAbsolute(path) || path.split(/[\\/]/u).includes('..') || !child(workspace, resolve(workspace, path))) throw new Error('Unsafe license dependency path.');
    let metadata = entry;
    try { metadata = JSON.parse(await readFile(join(workspace, path, 'package.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (metadata.version !== entry.version) throw new Error(`Installed license dependency version drifted: ${path}`);
    packages.push({ path, version: entry.version, license: metadata.license ?? entry.license ?? 'UNKNOWN' });
  }
  return { schemaVersion: 1, kind: 'lockfile-license-observations-not-a-distribution-approval', acceptanceVerdict: null, lockSha256: digest(bytes), packages };
}
export async function verifyFrozenPackageContent({ inputs, contract, subject, reference }) {
  assertScopeSelection(inputs, contract);
  if (inputs.level !== 3) throw new Error('Complete package content is a scoped Level 3 subject.');
  const runRoot = inputs.paths.formalRunRoot;
  if (resolve(runRoot, reference.path) !== inputs.paths.packageContentManifest) throw new Error('Frozen package content manifest path drifted.');
  const record = JSON.parse((await readBoundArtifact(runRoot, reference)).toString('utf8'));
  keys(record, ['schemaVersion', 'kind', 'createdAt', 'acceptanceVerdict', 'scopeSelectionSha256', 'packageSubjectSha256', 'inventory'], 'Frozen package content');
  if (record.schemaVersion !== 1 || record.kind !== 'aimuse-post-package-content' || record.acceptanceVerdict !== null || !Number.isFinite(Date.parse(record.createdAt)) || record.scopeSelectionSha256 !== selectionDigest(inputs.scopeSelection) || record.packageSubjectSha256 !== subject.sha256) throw new Error('Frozen package content subject binding drifted.');
  const app = resolve(inputs.paths.workspace, subject.manifest.subject.app);
  if (subject.manifest.subject.platform !== inputs.scopeSelection.platform || subject.manifest.subject.architecture !== inputs.scopeSelection.architecture) throw new Error('Frozen package platform or architecture differs from the declared scope.');
  if (!child(inputs.paths.forgeOutDirectory, app)) throw new Error('Frozen app is outside the declared formal output.');
  const actual = await inventoryContentTree({ role: 'postPackageContent', root: app, allowedExternalRoots: [] });
  if (stableStringify(actual) !== stableStringify(record.inventory)) throw new Error('Complete frozen package content changed, including bank/resources.');
  const resources = inputs.scopeSelection.platform === 'darwin' ? join(app, 'Contents', 'Resources') : join(app, 'resources');
  const bank = JSON.parse(await readFile(join(inputs.paths.workspace, 'build', 'soundfonts', 'manifest.json'), 'utf8'));
  if (!Array.isArray(bank.files) || !bank.files.length) throw new Error('Missing source-pinned SoundFont manifest.');
  for (const file of bank.files) {
    if (basename(file.name) !== file.name || !file.name) throw new Error('Unsafe SoundFont manifest path.');
    const bytes = await readFile(join(resources, 'soundfonts', file.name));
    if (bytes.length !== file.byteLength || digest(bytes) !== file.sha256.toUpperCase()) throw new Error(`Packaged SoundFont/license differs from source pin: ${file.name}`);
  }
  return { manifest: record, reference, inventory: actual };
}

async function verifyArchiveBindings(path, bindings, payloadPrefix, allowMetadata, checkExecuteBits) {
  return new Promise((done, reject) => {
    yauzl.open(path, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error ?? new Error('Unreadable release archive.'));
      const seen = new Set(); const names = new Set();
      const fail = error => { zip.close(); reject(error); };
      zip.on('error', fail);
      zip.on('entry', entry => {
        const name = entry.fileName;
        if (name.includes('\\') || name.startsWith('/') || name.split('/').includes('..') || names.has(name)) return fail(new Error('Unsafe or duplicate release archive member.'));
        names.add(name);
        const expected = bindings.get(name);
        const symlink = ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000;
        if (!expected) {
          if (!name.endsWith('/') && (!allowMetadata || name.toLowerCase().startsWith(payloadPrefix) || symlink)) return fail(new Error(`Release archive has an unexpected package payload: ${name}`));
          zip.readEntry(); return;
        }
        if (symlink !== (expected.type === 'symlink')) return fail(new Error(`Archive payload type drifted: ${name}`));
        if (checkExecuteBits && !symlink && ((entry.externalFileAttributes >>> 16) & 0o111) !== (expected.mode & 0o111)) {
          return fail(new Error(`Archive execute bits drifted: ${name}`));
        }
        if (entry.uncompressedSize !== expected.bytes) return fail(new Error(`Archive payload size drifted: ${name}`));
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) return fail(error ?? new Error('Missing archive payload stream.'));
          const hash = createHash('sha256'); let size = 0;
          stream.on('error', fail);
          stream.on('data', bytes => { size += bytes.length; if (size > expected.bytes) { stream.destroy(); fail(new Error('Archive payload exceeded its bound.')); } else hash.update(bytes); });
          stream.on('end', () => { if (size !== expected.bytes || hash.digest('hex').toUpperCase() !== expected.sha256) return fail(new Error(`Archive payload bytes drifted: ${name}`)); seen.add(name); zip.readEntry(); });
        });
      });
      zip.on('end', () => seen.size === bindings.size ? done() : reject(new Error('Release archive is missing frozen package payload.')));
      zip.readEntry();
    });
  });
}
// Squirrel copies resources from this build's executable into a vendor template.
// Derive the expected payload independently. The installer is never an input.
async function launcherBinding(inputs, subject, pins) {
  const { workspace, executionTemp } = inputs.paths;
  const vendor = join(workspace, 'node_modules', 'electron-winstaller', 'vendor');
  const template = join(vendor, 'StubExecutable.exe');
  const builder = join(vendor, 'WriteZipToSetup.exe');
  const executable = resolve(workspace, subject.manifest.subject.app, 'AIMuse.exe');
  const frozen = subject.manifest.subject.files.applicationExecutable;
  if (resolve(workspace, frozen.path) !== executable || !child(inputs.paths.forgeOutDirectory, executable)) {
    throw new Error('Unexpected Squirrel resource source.');
  }
  const [blank, tool, app] = await Promise.all([readFile(template), readFile(builder), readFile(executable)]);
  if (digest(blank) !== pins.templateSha256 || digest(tool) !== pins.builderSha256 ||
      app.length !== frozen.bytes || digest(app) !== frozen.sha256) {
    throw new Error('Changed Squirrel launcher inputs.');
  }
  const scratch = await mkdtemp(join(executionTemp, 'launcher-'));
  const output = join(scratch, 'AIMuse_ExecutionStub.exe');
  await writeFile(output, blank, { flag: 'wx', mode: 0o600 });
  childProcess.execFileSync(builder, ['--copy-stub-resources', executable, output], {
    cwd: scratch, env: inputs.executionEnvironment, windowsHide: true, timeout: 30_000,
  });
  const info = await lstat(output);
  if (!info.isFile() || info.nlink !== 1 || info.size !== pins.bytes) {
    throw new Error('Unexpected Squirrel launcher output.');
  }
  const bytes = await readFile(output);
  if (bytes.equals(blank)) throw new Error('Squirrel did not stamp the launcher.');
  return { type: 'file', bytes: bytes.length, sha256: digest(bytes) };
}

export async function verifyReleaseArtifacts({ inputs, contract, subject, packageContent, reference }) {
  assertScopeSelection(inputs, contract);
  const runRoot = inputs.paths.formalRunRoot;
  if (resolve(runRoot, reference.path) !== inputs.paths.releaseArtifactsManifest) throw new Error('Release artifact manifest path drifted.');
  const record = JSON.parse((await readBoundArtifact(runRoot, reference)).toString('utf8'));
  keys(record, ['schemaVersion', 'kind', 'createdAt', 'acceptanceVerdict', 'scopeSelectionSha256', 'packageSubjectSha256', 'packageContentSha256', 'platform', 'architecture', 'files', 'checksums', 'licenses'], 'Release artifacts');
  if (record.schemaVersion !== 1 || record.kind !== 'aimuse-scoped-release-artifacts' || record.acceptanceVerdict !== null || !Number.isFinite(Date.parse(record.createdAt)) || record.scopeSelectionSha256 !== selectionDigest(inputs.scopeSelection) || record.packageSubjectSha256 !== subject.sha256 || record.packageContentSha256 !== packageContent.reference.sha256 || record.platform !== inputs.scopeSelection.platform || record.architecture !== inputs.scopeSelection.architecture) throw new Error('Release artifact scope/platform/subject binding drifted.');
  if (!Array.isArray(record.files) || record.files.length !== inputs.scopeSelection.requiredArtifactKinds.length) throw new Error('Release artifacts do not contain the exact mandatory platform artifact count.');
  const expectedPaths = await enumerateArtifactFiles(join(inputs.paths.forgeOutDirectory, 'make'));
  const actualPaths = record.files.map(file => resolve(runRoot, file.path));
  if (stableStringify(actualPaths) !== stableStringify(expectedPaths) || new Set(actualPaths).size !== actualPaths.length) throw new Error('Release artifact file set drifted.');
  const required = inputs.scopeSelection.requiredArtifactKinds;
  if (stableStringify([...new Set(record.files.map(f => f.kind))].sort()) !== stableStringify([...required].sort())) throw new Error('Mandatory platform artifact kinds are missing or unexpected.');
  for (const file of record.files) {
    keys(file, ['kind', 'path', 'bytes', 'sha256'], 'Release artifact');
    if (file.kind !== artifactKind(file.path)) throw new Error('Release artifact kind does not match its file.');
    await readBoundArtifact(runRoot, { path: file.path, bytes: file.bytes, sha256: file.sha256 });
    if (['zip', 'nupkg'].includes(file.kind)) {
      const prefix = file.kind === 'nupkg' ? 'lib/net45/' : inputs.scopeSelection.platform === 'darwin' ? 'AIMuse.app/' : '';
      const bindings = new Map();
      for (const value of packageContent.inventory.entries) {
        if (value.type === 'file') bindings.set(prefix + value.path, value);
        else if (value.type === 'symlink') { const bytes = Buffer.from(value.target); bindings.set(prefix + value.path, { type: 'symlink', bytes: bytes.length, sha256: digest(bytes) }); }
      }
      if (file.kind === 'nupkg' && inputs.scopeSelection.id === PRERELEASE_SCOPE) {
        // Squirrel adds the vendor updater and a resource-stamped launcher.
        // Neither belongs in the app ZIP. Never trust a digest from the installer.
        const ref = inputs.toolchain.contentInventories.installedDependencies.inventory;
        const inventory = JSON.parse((await readBoundArtifact(runRoot, ref)).toString('utf8'));
        const vendor = name => inventory.entries.find(entry =>
          entry.type === 'file' && entry.path === 'electron-winstaller/vendor/' + name);
        const updater = vendor('Squirrel.exe');
        const stub = contract.prerelease.windowsExecutionStub;
        if (!updater || !stub || !Number.isSafeInteger(stub.bytes) || stub.bytes <= 0 ||
            ![stub.templateSha256, stub.builderSha256].every(hash => /^[A-F0-9]{64}$/u.test(hash)) ||
            vendor('StubExecutable.exe')?.sha256 !== stub.templateSha256 ||
            vendor('WriteZipToSetup.exe')?.sha256 !== stub.builderSha256) {
          throw new Error('Missing or changed Squirrel launcher inputs.');
        }
        const launcher = await launcherBinding(inputs, subject, stub);
        for (const [fileName, binding] of [['squirrel.exe', updater], ['AIMuse_ExecutionStub.exe', launcher]]) {
          const name = prefix + fileName;
          if ([...bindings.keys()].some(key => key.toLowerCase() === name.toLowerCase())) {
            throw new Error('Conflicting Squirrel installer payload.');
          }
          bindings.set(name, binding);
        }
      }
      await verifyArchiveBindings(resolve(runRoot, file.path), bindings, prefix, file.kind === 'nupkg', inputs.scopeSelection.platform === 'darwin');
    }
  }
  if (inputs.scopeSelection.platform === 'win32' && required.includes('nupkg')) {
    const packageFile = record.files.find(file => file.kind === 'nupkg');
    const releaseFile = record.files.find(file => file.kind === 'releases');
    const releaseBytes = await readBoundArtifact(runRoot, { path: releaseFile.path, bytes: releaseFile.bytes, sha256: releaseFile.sha256 });
    const lines = releaseBytes.toString('utf8').replace(/^\uFEFF/u, '').trim().split(/\r?\n/u);
    const row = lines.length === 1 ? /^([A-F\d]{40})\s+(.+?)\s+(\d+)$/iu.exec(lines[0]) : null;
    const packageSha1 = createHash('sha1').update(await readBoundArtifact(runRoot, { path: packageFile.path, bytes: packageFile.bytes, sha256: packageFile.sha256 })).digest('hex').toUpperCase();
    if (!row || row[1].toUpperCase() !== packageSha1 || row[2] !== basename(packageFile.path) || Number(row[3]) !== packageFile.bytes) throw new Error('Windows RELEASES does not bind the exact frozen nupkg artifact.');
  }
  if (resolve(runRoot, record.checksums?.path ?? '') !== join(dirname(inputs.paths.releaseArtifactsManifest), 'SHA256SUMS.txt') || resolve(runRoot, record.licenses?.path ?? '') !== join(dirname(inputs.paths.releaseArtifactsManifest), 'LICENSE_OBSERVATIONS.json')) throw new Error('Release checksum or license evidence path drifted.');
  const sums = await readBoundArtifact(runRoot, record.checksums);
  if (sums.toString('utf8') !== record.files.map(f => `${f.sha256}  ${f.path}\n`).join('')) throw new Error('Release artifact checksum file differs from independently verified files.');
  const licenses = JSON.parse((await readBoundArtifact(runRoot, record.licenses)).toString('utf8'));
  if (stableStringify(licenses) !== stableStringify(await collectLicenseObservations(inputs.paths.workspace))) throw new Error('Release license observations differ from the source-pinned dependency metadata.');
  return { reference, packageContentReference: packageContent.reference, files: record.files, checksums: record.checksums, licenses: record.licenses, platform: record.platform, architecture: record.architecture };
}
