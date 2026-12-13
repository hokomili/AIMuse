import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createReleaseArtifacts, freezePackageContent } from '../../scripts/release-artifacts.mjs';
import { createScopeSelection, PRERELEASE_SCOPE } from '../../scripts/release-scope.mjs';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
export async function writePrivate(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { mode: 0o600 });
  await chmod(path, 0o600);
  return { bytes: Buffer.byteLength(bytes), sha256: hash(bytes) };
}
const portable = path => path.split(sep).join('/');

// Tiny stored ZIP fixtures exercise the real archive reader without a maker or subprocess.
function zipFixture(entries) {
  const local = []; const central = []; let offset = 0;
  for (const [name, bytes, type, mode = 0o600] of entries) {
    const encoded = Buffer.from(name); let crc = 0xffffffff;
    for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc, 14); head.writeUInt32LE(bytes.length, 18); head.writeUInt32LE(bytes.length, 22); head.writeUInt16LE(encoded.length, 26);
    const row = Buffer.alloc(46); row.writeUInt32LE(0x02014b50); row.writeUInt16LE((3 << 8) | 20, 4); row.writeUInt16LE(20, 6); row.writeUInt32LE(crc, 16); row.writeUInt32LE(bytes.length, 20); row.writeUInt32LE(bytes.length, 24); row.writeUInt16LE(encoded.length, 28); row.writeUInt32LE(((type === 'symlink' ? 0o120777 : (0o100000 | mode)) << 16) >>> 0, 38); row.writeUInt32LE(offset, 42);
    local.push(head, encoded, bytes); central.push(row, encoded); offset += head.length + encoded.length + bytes.length;
  }
  const directory = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

export async function internalRcFixture({ workspace, runRoot, contract, inputs = {}, platform = process.platform, architecture = platform === 'win32' ? 'x64' : 'arm64', publicWindows = false, archiveMutation = entries => entries, includeSymlink = false, afterMake = async () => undefined } = {}) {
  Object.assign(inputs, { schemaVersion: 3, kind: 'aimuse-declared-release-inputs', level: 3 });
  inputs.paths = { ...inputs.paths, workspace, formalRunRoot: runRoot, forgeOutDirectory: join(runRoot, 'package-output'), packageSubjectManifest: join(runRoot, 'package-subject.json'), packageContentManifest: join(runRoot, 'package-content.json'), releaseArtifactsManifest: join(runRoot, 'release-artifacts', 'manifest.json'), architecture };
  inputs.toolchain = { ...inputs.toolchain, platform, architecture };
  inputs.scopeSelection = createScopeSelection({ platform, architecture, ...(publicWindows ?
    { scope: PRERELEASE_SCOPE, distribution: { mode: 'unsigned-with-checksums' } } : { scope: 'internal-agent-rc2' }) }, contract);
  const updater = Buffer.from('synthetic updater');
  const launcher = Buffer.from('synthetic launcher');
  if (publicWindows) {
    const path = 'dependencies.json';
    inputs.paths.executionTemp = join(runRoot, 'private-temp');
    await mkdir(inputs.paths.executionTemp, { mode: 0o700 });
    const vendor = [
      ['Squirrel.exe', updater],
      ['StubExecutable.exe', Buffer.from('synthetic template')],
      ['WriteZipToSetup.exe', Buffer.from('synthetic builder')],
    ];
    const entries = [];
    for (const [name, bytes] of vendor) {
      const path = 'electron-winstaller/vendor/' + name;
      const binding = await writePrivate(join(workspace, 'node_modules', path), bytes);
      entries.push({ path, type: 'file', ...binding });
    }
    contract.prerelease.windowsExecutionStub = {
      bytes: launcher.length, templateSha256: entries[1].sha256, builderSha256: entries[2].sha256,
    };
    const inventory = { path, ...await writePrivate(join(runRoot, path), JSON.stringify({ entries })) };
    inputs.toolchain.contentInventories = { installedDependencies: { inventory } };
  }
  const app = join(inputs.paths.forgeOutDirectory, `AIMuse-${platform}-${architecture}`, ...(platform === 'darwin' ? ['AIMuse.app'] : []));
  const resources = platform === 'darwin' ? 'Contents/Resources' : 'resources';
  const names = { applicationExecutable: platform === 'darwin' ? 'Contents/MacOS/AIMuse' : 'AIMuse.exe', applicationAsar: `${resources}/app.asar`, audioEngine: `${resources}/aimuse-audio-engine`, pluginScanner: `${resources}/aimuse-plugin-scanner`, mcpBridge: `${resources}/aimuse-mcp-bridge` };
  const files = {}; const archiveEntries = [];
  for (const [role, name] of Object.entries(names)) {
    const bytes = Buffer.from(`synthetic ${platform} ${role}\n`);
    const descriptor = await writePrivate(join(app, name), bytes);
    files[role] = { path: portable(relative(workspace, join(app, name))), ...descriptor };
    archiveEntries.push([name, bytes]);
  }
  const bank = [];
  for (const name of ['bank.sf2', 'LICENSE.txt']) {
    const bytes = Buffer.from(`synthetic bank ${name}\n`);
    await writePrivate(join(app, resources, 'soundfonts', name), bytes);
    bank.push({ name, byteLength: bytes.length, sha256: hash(bytes) });
    archiveEntries.push([`${resources}/soundfonts/${name}`, bytes]);
  }
  await writePrivate(join(app, resources, 'extra-resource.txt'), 'all resources are frozen\n');
  archiveEntries.push([`${resources}/extra-resource.txt`, Buffer.from('all resources are frozen\n')]);
  if (includeSymlink) {
    const alias = join(app, resources, 'current-bank');
    if (process.platform === 'win32') await symlink(join(app, resources, 'soundfonts'), alias, 'junction');
    else await symlink('soundfonts/bank.sf2', alias);
    archiveEntries.push([`${resources}/current-bank`, Buffer.from(await readlink(alias)), 'symlink']);
  }
  await writePrivate(join(workspace, 'build', 'soundfonts', 'manifest.json'), JSON.stringify({ files: bank }));
  await writePrivate(join(workspace, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/fixture': { version: '1.0.0', license: 'MIT' } } }));
  const manifest = { inputs: inputs.sourceInputs, subject: { platform, architecture, app: portable(relative(workspace, app)), packageDirectory: portable(relative(workspace, platform === 'darwin' ? dirname(app) : app)), identitySha256: 'F'.repeat(64), signature: { kind: platform === 'darwin' ? 'ad-hoc' : 'not-checked' }, files } };
  const subjectDescriptor = await writePrivate(inputs.paths.packageSubjectManifest, JSON.stringify(manifest));
  const subject = { manifest, sha256: subjectDescriptor.sha256 };
  const contentReference = await freezePackageContent({ inputs, contract, subject });
  const maker = async () => {
    const artifacts = []; const makeRoot = join(inputs.paths.forgeOutDirectory, 'make');
    for (const kind of inputs.scopeSelection.requiredArtifactKinds) {
      const name = { zip: 'AIMuse.zip', nupkg: 'AIMuse-1.0.0-full.nupkg', 'setup-exe': 'AIMuse-Setup.exe', releases: 'RELEASES' }[kind];
      const path = join(makeRoot, name);
      if (kind === 'zip' || kind === 'nupkg') {
        const prefix = kind === 'nupkg' ? 'lib/net45/' : platform === 'darwin' ? 'AIMuse.app/' : '';
        const entries = archiveEntries.map(([name, bytes, type]) => [prefix + name, bytes, type]);
        if (publicWindows && kind === 'nupkg') {
          entries.push([prefix + 'squirrel.exe', updater], [prefix + 'AIMuse_ExecutionStub.exe', launcher]);
        }
        await writePrivate(path, zipFixture(archiveMutation(entries, kind)));
      } else if (kind === 'releases') {
        const bytes = await readFile(join(makeRoot, 'AIMuse-1.0.0-full.nupkg'));
        await writePrivate(path, `${createHash('sha1').update(bytes).digest('hex')} AIMuse-1.0.0-full.nupkg ${bytes.length}\n`);
      } else await writePrivate(path, `synthetic ${kind}\n`);
      artifacts.push(path);
    }
    await afterMake({ app, makeRoot });
    return [{ platform, arch: architecture, artifacts }];
  };
  const releaseReference = await createReleaseArtifacts({ inputs, contract, subject, packageContentReference: contentReference, make: maker, verifyPackage: async () => undefined });
  return { inputs, subject, app, contentReference, releaseReference, maker,
    async rewriteRelease(change) {
      const record = JSON.parse(await readFile(inputs.paths.releaseArtifactsManifest, 'utf8'));
      await change(record);
      return { path: portable(relative(runRoot, inputs.paths.releaseArtifactsManifest)), ...await writePrivate(inputs.paths.releaseArtifactsManifest, JSON.stringify(record)) };
    },
    async refreshArtifact(record, kind, bytes) {
      const file = record.files.find(file => file.kind === kind);
      Object.assign(file, await writePrivate(resolve(runRoot, file.path), bytes));
      const sums = record.files.map(file => `${file.sha256}  ${file.path}\n`).join('');
      Object.assign(record.checksums, await writePrivate(resolve(runRoot, record.checksums.path), sums));
    },
  };
}
