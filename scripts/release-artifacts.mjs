import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inventoryContentTree } from './release-content-inventory.mjs';
import { verifyPackageSubject } from './package-subject-verifier.mjs';
import { HOTFIX_SCOPE, assertScopeSelection, selectionDigest } from './release-scope.mjs';
import { artifactKind, collectLicenseObservations, enumerateArtifactFiles, verifyFrozenPackageContent, verifyReleaseArtifacts } from './release-artifact-verifier.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const relativePath = (root, path) => relative(root, path).split(sep).join('/');
async function publish(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomUUID()}.tmp`; await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
  try { await link(tmp, path); } finally { await unlink(tmp); }
  return { path, bytes: bytes.length, sha256: digest(bytes) };
}
async function describe(root, path) { const bytes = await readFile(path); return { path: relativePath(root, path), bytes: bytes.length, sha256: digest(bytes) }; }
export async function freezePackageContent({ inputs, contract, subject, publishArtifact = publish }) {
  assertScopeSelection(inputs, contract);
  const inventory = await inventoryContentTree({ role: 'postPackageContent', root: resolve(inputs.paths.workspace, subject.manifest.subject.app), allowedExternalRoots: [] });
  const record = { schemaVersion: 1, kind: 'aimuse-post-package-content', createdAt: new Date().toISOString(), acceptanceVerdict: null, scopeSelectionSha256: selectionDigest(inputs.scopeSelection), packageSubjectSha256: subject.sha256, inventory };
  const result = await publishArtifact(inputs.paths.packageContentManifest, Buffer.from(`${JSON.stringify(record, null, 2)}\n`));
  return { path: relativePath(inputs.paths.formalRunRoot, result.path), bytes: result.bytes, sha256: result.sha256 };
}
export async function archiveApi() {
  const { api } = await import('@electron-forge/core');
  if (typeof api?.make !== 'function') throw new Error('Electron Forge api.make is required to archive a frozen package.');
  return api;
}
export async function makeFrozenPackage(inputs) {
  const api = await archiveApi();
  return api.make({
    dir: inputs.paths.workspace, platform: inputs.scopeSelection.platform, arch: inputs.scopeSelection.architecture,
    outDir: inputs.paths.forgeOutDirectory, skipPackage: true, interactive: false,
    ...(inputs.scopeSelection.id === HOTFIX_SCOPE ? { overrideTargets: ['zip'] } : {}),
  });
}
export async function createReleaseArtifacts({ inputs, contract, subject, packageContentReference, make = makeFrozenPackage, verifyPackage = verifyPackageSubject, publishArtifact = publish }) {
  assertScopeSelection(inputs, contract);
  if (inputs.level !== 3) throw new Error('Release artifacts require the scoped Level 3 declaration.');
  const runRoot = inputs.paths.formalRunRoot;
  const makeRoot = join(inputs.paths.forgeOutDirectory, 'make');
  try { await lstat(makeRoot); throw new Error('Release make output must be fresh.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const verify = () => verifyPackage({ workspace: inputs.paths.workspace, manifestPath: inputs.paths.packageSubjectManifest, expectedManifestSha256: subject.sha256, formalRunRoot: runRoot, platform: inputs.scopeSelection.platform, toolchain: inputs.toolchain.externalTools, executionEnvironment: inputs.executionEnvironment });
  await verify();
  await verifyFrozenPackageContent({ inputs, contract, subject, reference: packageContentReference });
  const made = await make(inputs);
  if (!Array.isArray(made) || !made.length || made.some(row => row.platform !== inputs.scopeSelection.platform || row.arch !== inputs.scopeSelection.architecture || !Array.isArray(row.artifacts))) throw new Error('Maker output platform/artifact metadata differs from the declaration.');
  const paths = await enumerateArtifactFiles(makeRoot);
  const reported = made.flatMap(row => row.artifacts.map(path => resolve(path))).sort();
  if (JSON.stringify(paths) !== JSON.stringify(reported) || !paths.length) throw new Error('Maker output does not match the complete fresh artifact set.');
  const files = [];
  for (const path of paths) { await chmod(path, 0o600); files.push({ kind: artifactKind(path), ...await describe(runRoot, path) }); }
  if (files.length !== inputs.scopeSelection.requiredArtifactKinds.length || inputs.scopeSelection.requiredArtifactKinds.some(kind => files.filter(f => f.kind === kind).length !== 1)) throw new Error('Maker did not produce every exact mandatory platform artifact kind.');
  await verify();
  await verifyFrozenPackageContent({ inputs, contract, subject, reference: packageContentReference });
  const sums = Buffer.from(files.map(file => `${file.sha256}  ${file.path}\n`).join(''));
  const sumsFile = await publishArtifact(join(dirname(inputs.paths.releaseArtifactsManifest), 'SHA256SUMS.txt'), sums);
  const licenses = await publishArtifact(join(dirname(inputs.paths.releaseArtifactsManifest), 'LICENSE_OBSERVATIONS.json'), Buffer.from(`${JSON.stringify(await collectLicenseObservations(inputs.paths.workspace), null, 2)}\n`));
  const record = { schemaVersion: 1, kind: 'aimuse-scoped-release-artifacts', createdAt: new Date().toISOString(), acceptanceVerdict: null, scopeSelectionSha256: selectionDigest(inputs.scopeSelection), packageSubjectSha256: subject.sha256, packageContentSha256: packageContentReference.sha256, platform: inputs.scopeSelection.platform, architecture: inputs.scopeSelection.architecture, files, checksums: { ...sumsFile, path: relativePath(runRoot, sumsFile.path) }, licenses: { ...licenses, path: relativePath(runRoot, licenses.path) } };
  const result = await publishArtifact(inputs.paths.releaseArtifactsManifest, Buffer.from(`${JSON.stringify(record, null, 2)}\n`));
  return { path: relativePath(runRoot, result.path), bytes: result.bytes, sha256: result.sha256 };
}

async function main() {
  const inputPath = process.env.AIMUSE_RELEASE_INPUTS_MANIFEST;
  const bytes = await readFile(inputPath);
  if (digest(bytes) !== process.env.AIMUSE_RELEASE_INPUTS_SHA256) throw new Error('Release artifact producer input binding drifted.');
  const inputs = JSON.parse(bytes.toString('utf8'));
  const contractBytes = await readFile(resolve(inputs.paths.workspace, inputs.contract.path));
  if (contractBytes.length !== inputs.contract.bytes || digest(contractBytes) !== inputs.contract.sha256) throw new Error('Release artifact producer contract drifted.');
  const contract = JSON.parse(contractBytes.toString('utf8'));
  const subjectPath = inputs.paths.packageSubjectManifest;
  const subjectBytes = await readFile(subjectPath);
  if (subjectPath !== process.env.AIMUSE_PACKAGE_SUBJECT_MANIFEST || digest(subjectBytes) !== process.env.AIMUSE_PACKAGE_SUBJECT_MANIFEST_SHA256) throw new Error('Release artifact producer package binding drifted.');
  const subject = { manifest: JSON.parse(subjectBytes.toString('utf8')), sha256: digest(subjectBytes) };
  const contentReference = await describe(inputs.paths.formalRunRoot, inputs.paths.packageContentManifest);
  const result = await createReleaseArtifacts({ inputs, contract, subject, packageContentReference: contentReference });
  // A ZIP that dropped an executable bit or a Windows payload that omitted
  // a resource must fail here, before the unit and integration stage.
  const packageContent = await verifyFrozenPackageContent({ inputs, contract, subject, reference: contentReference });
  await verifyReleaseArtifacts({ inputs, contract, subject, packageContent, reference: result });
  process.stdout.write(`${JSON.stringify({ schemaVersion: 1, kind: 'aimuse-scoped-release-artifact-reference', acceptanceVerdict: null, ...result })}\n`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { process.stderr.write(`Release artifact creation failed: ${error.message}\n`); process.exitCode = 1; });
