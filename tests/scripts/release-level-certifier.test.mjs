import { createHash } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { certifyReleaseLevel } from '../../scripts/release-level-certifier.mjs';
import { releaseSchemaVersion, selectionDigest } from '../../scripts/release-scope.mjs';
import { verifyFrozenPackageContent, verifyReleaseArtifacts } from '../../scripts/release-artifact-verifier.mjs';
import { internalRcFixture } from './internal-rc-fixture.mjs';

const roots = [];
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex').toUpperCase(); }
async function writePrivate(path, bytes) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { mode: 0o600 });
  await chmod(path, 0o600);
  return { bytes: Buffer.byteLength(bytes), sha256: sha256(Buffer.from(bytes)) };
}
afterEach(async () => Promise.all(roots.splice(0).map((root) => process.env.AIMUSE_HARNESS_FIXTURE_ROOT ? undefined : rm(root, { recursive: true, force: true }))));

async function fixture(level = 2) {
  const workspace = await mkdtemp(join(process.env.AIMUSE_HARNESS_FIXTURE_ROOT || tmpdir(), 'aimuse-level-certifier-'));
  roots.push(workspace);
  const runRoot = join(workspace, 'test-results', 'luna-high', 'full-level2');
  await mkdir(runRoot, { recursive: true, mode: 0o700 });
  await chmod(runRoot, 0o700);
  const contractBytes = await readFile(resolve('scripts/formal-release-contract.json'));
  const contract = JSON.parse(contractBytes.toString('utf8'));
  const certifierSha256 = sha256(await readFile(resolve('scripts/release-level-certifier.mjs')));
  await writePrivate(join(workspace, 'scripts', 'formal-release-contract.json'), contractBytes);
  const paths = {
    inputs: join(runRoot, 'declared-release-inputs.json'),
    observations: join(runRoot, 'automation-observations.json'),
    automated: join(runRoot, 'independent-automated-verification.json'),
    certification: join(runRoot, 'independent-level2-certification.json'),
    report: join(runRoot, 'report.md'),
    evidence: join(runRoot, 'case-evidence.json'),
  };
  const inputs = {
    schemaVersion: releaseSchemaVersion(level),
    kind: 'aimuse-declared-release-inputs',
    level,
    paths: { packageSubjectManifest: join(runRoot, 'package-subject.json') },
    contract: { path: 'scripts/formal-release-contract.json', bytes: contractBytes.length, sha256: sha256(contractBytes) },
    controls: { 'scripts/release-level-certifier.mjs': { sha256: certifierSha256 } },
  };
  const rc = level === 3 ? await internalRcFixture({ workspace, runRoot, contract, inputs }) : undefined;
  const packageContent = rc ? await verifyFrozenPackageContent({ inputs, contract, subject: rc.subject, reference: rc.contentReference }) : undefined;
  const releaseArtifacts = rc ? await verifyReleaseArtifacts({ inputs, contract, subject: rc.subject, packageContent, reference: rc.releaseReference }) : undefined;
  const inputBytes = Buffer.from(`${JSON.stringify(inputs, null, 2)}\n`);
  await writePrivate(paths.inputs, inputBytes);
  const inputSha256 = sha256(inputBytes);
  const observations = await writePrivate(paths.observations, '{}\n');
  const automated = {
    schemaVersion: releaseSchemaVersion(level),
    reportKind: 'independently-derived-automated-release-verification',
    verdict: 'AUTOMATED_GATES_PASS',
    levelCertification: 'PENDING_INDEPENDENT_MCP_AND_COMPUTER_USE',
    eligibleForIndependentCertification: true,
    verifierSha256: '5'.repeat(64),
    witnessSha256: '6'.repeat(64),
    declaredInputsSha256: inputSha256,
    observationManifestSha256: observations.sha256,
    source: { commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
    package: {
      manifestSha256: rc?.subject.sha256 ?? '1'.repeat(64),
      subjectIdentitySha256: rc?.subject.manifest.subject.identitySha256 ?? '2'.repeat(64),
      executableSha256: '3'.repeat(64),
      applicationAsarSha256: '4'.repeat(64),
      signature: 'ad-hoc',
      architecture: 'arm64',
    },
    execution: { independentlyAttributed: true, receipts: [] },
    ...(rc ? { scopeSelection: inputs.scopeSelection, packageContent: { reference: rc.contentReference, entriesSha256: packageContent.inventory.entriesSha256 }, releaseArtifacts } : {}),
    checks: [],
    limitations: ['AUTOMATED_GATES_PASS is not a Level 2 PASS.', 'A full level result requires independent testing.', 'Ad-hoc limitation.'],
  };
  const automatedBytes = Buffer.from(`${JSON.stringify(automated, null, 2)}\n`);
  await writePrivate(paths.automated, automatedBytes);
  const automatedSha256 = sha256(automatedBytes);
  const reportBytes = Buffer.from('# Independent Level 2 report\n\nOverall: PASS\n');
  await writePrivate(paths.report, reportBytes);
  const reportSha256 = sha256(reportBytes);
  const cases = [];
  for (const [index, id] of (rc ? inputs.scopeSelection.requiredCaseIds : contract.certification[String(level)].requiredCaseIds).entries()) {
    const evidenceBytes = Buffer.from(`${JSON.stringify({ caseId: id, observed: true })}\n`);
    const evidencePath = join(runRoot, 'case-evidence', `${String(index + 1).padStart(2, '0')}-${id}.json`);
    await writePrivate(evidencePath, evidenceBytes);
    cases.push({
      id,
      outcome: 'PASS',
      evidence: [{ path: relative(runRoot, evidencePath).split(sep).join('/'), bytes: evidenceBytes.length, sha256: sha256(evidenceBytes) }],
    });
  }
  const certification = {
    schemaVersion: releaseSchemaVersion(level),
    kind: level === 3 ? 'aimuse-independent-internal-rc-platform-certification' : 'aimuse-independent-level-certification',
    level,
    overall: level === 3 ? 'INTERNAL_RC_PLATFORM_PASS' : 'PASS',
    startedAt: new Date(0).toISOString(),
    finishedAt: new Date(1000).toISOString(),
    interfaces: { sourceInspection: 'manifest-authorized-only', computerUse: 'native-computer-use', mcp: 'isolated-qa-mcp', playwrightSubstitute: false },
    subject: {
      declaredInputsSha256: inputSha256,
      automationObservationsSha256: observations.sha256,
      automatedVerificationSha256: automatedSha256,
      packageManifestSha256: automated.package.manifestSha256,
      subjectIdentitySha256: automated.package.subjectIdentitySha256,
      executableSha256: automated.package.executableSha256,
      applicationAsarSha256: automated.package.applicationAsarSha256,
      ...(rc ? { scopeSelectionSha256: selectionDigest(inputs.scopeSelection), platformKey: inputs.scopeSelection.platformKey, packageContentManifestSha256: automated.packageContent.reference.sha256, packageContentEntriesSha256: automated.packageContent.entriesSha256, releaseArtifactsManifestSha256: releaseArtifacts.reference.sha256 } : {}),
    },
    report: { path: 'report.md', bytes: reportBytes.length, sha256: reportSha256 },
    cases,
    findings: { BLOCKER: [], P0: [], P1: [], P2: [], P3: [] },
    coverageExceptions: [],
    cleanup: { credentialsRedacted: true, engineStopped: true, noRunOwnedProcessSurvived: true, packageReverifiedAfterStop: true, formalRootIdentityStable: true },
  };
  const writeCertification = async () => {
    const bytes = Buffer.from(`${JSON.stringify(certification, null, 2)}\n`);
    await writePrivate(paths.certification, bytes);
    return sha256(bytes);
  };
  if (!rc) await writePrivate(inputs.paths.packageSubjectManifest, '{}\n');
  const args = (certificationSha256) => ({
    workspace, formalRunRoot: runRoot, level,
    observationManifestPath: paths.observations, expectedObservationManifestSha256: observations.sha256,
    declaredInputsPath: paths.inputs, expectedDeclaredInputsSha256: inputSha256,
    automatedVerificationPath: paths.automated, expectedAutomatedVerificationSha256: automatedSha256,
    certificationManifestPath: paths.certification, expectedCertificationManifestSha256: certificationSha256,
    reportPath: paths.report, expectedReportSha256: reportSha256,
    expectedEvidenceVerifierSha256: '5'.repeat(64), expectedWitnessSha256: '6'.repeat(64), expectedCertifierSha256: certifierSha256,
  });
  const dependencies = {
    verifyReleaseEvidence: async () => automated,
    verifyPackageSubject: async () => ({ manifest: rc?.subject.manifest ?? { subject: { identitySha256: automated.package.subjectIdentitySha256 } } }),
  };
  return { certification, writeCertification, args, dependencies, paths, rc, inputs, automated };
}

describe('final independent level certification', () => {
  it('preserves Level 1 schema2 certification', async () => {
    const value = await fixture(1);
    const digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).resolves.toMatchObject({ schemaVersion: 2, verdict: 'PASS', level: 1 });
  });

  it('derives only the predeclared internal RC platform verdict after rechecking all resources and artifacts', async () => {
    const value = await fixture(3);
    const digest = await value.writeCertification();
    const result = await certifyReleaseLevel(value.args(digest), value.dependencies);
    expect(result).toMatchObject({ schemaVersion: 3, reportKind: 'independently-derived-internal-rc-platform-verification', verdict: 'INTERNAL_RC_PLATFORM_PASS', level: 3, scopeSelection: { platformKey: `${process.platform}-${process.arch}` }, evidence: { requiredCases: value.inputs.scopeSelection.requiredCaseIds.length } });
    expect(result).not.toHaveProperty('tester');
    expect(result.scopeSelection).not.toHaveProperty('independentTesterTaskId');
    expect(result.releaseArtifacts.reference).toEqual(value.rc.releaseReference);
  });

  it('rejects a certification that still carries the retired tester attribution', async () => {
    const value = await fixture(3);
    value.certification.tester = { role: 'independent-tester', taskId: 'tester-task', implementationTaskId: 'implementation-task', model: 'gpt-6.1-sol', reasoningEffort: 'high' };
    const digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/Level certification must contain exactly/u);
  });

  it('rejects case omissions, mandatory skips, blocking findings and broadened scope labels', async () => {
    for (const change of [value => value.certification.cases.pop(), value => { value.certification.cases[1].outcome = 'SKIP'; }, value => value.certification.findings.P1.push({ id: 'major' }), value => value.certification.coverageExceptions.push('not observed'), value => { value.certification.overall = 'PASS'; }, value => { value.certification.subject.platformKey = 'other-platform'; }, value => { value.certification.subject.packageContentEntriesSha256 = 'A'.repeat(64); }]) {
      const value = await fixture(3); change(value);
      const digest = await value.writeCertification();
      await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/predeclared|exact ordered|passing evidence|disallowed findings|coverage exception|schema or disposition|exact automated package subject/u);
    }
  });

  it('rejects hard-linked case evidence even when its content digest matches', async () => {
    const value = await fixture(3);
    const outside = join(value.rc.inputs.paths.workspace, 'outside-formal-root.json');
    const bytes = Buffer.from('unique outside evidence\n');
    await writePrivate(outside, bytes);
    const alias = join(value.rc.inputs.paths.formalRunRoot, 'hardlink-case.json');
    await link(outside, alias);
    value.certification.cases[0].evidence = [{ path: 'hardlink-case.json', bytes: bytes.length, sha256: sha256(bytes) }];
    const digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/ordinary file/u);
  });

  it('rejects resource or release artifact drift after otherwise passing test cleanup', async () => {
    for (const subject of ['content', 'artifact']) {
      const value = await fixture(3);
      const digest = await value.writeCertification();
      const path = subject === 'content' ? join(value.rc.app, ...(process.platform === 'darwin' ? ['Contents', 'Resources'] : ['resources']), 'extra-resource.txt') : resolve(value.inputs.paths.formalRunRoot, value.automated.releaseArtifacts.files[0].path);
      await writePrivate(path, 'changed after test stop\n');
      await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/frozen package content changed|evidence bytes drifted/u);
    }
  });

  it('derives Level 2 PASS only from the exact case set and final cleanup', async () => {
    const value = await fixture();
    const digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).resolves.toMatchObject({
      verdict: 'PASS', level: 2, evidence: { requiredCases: 23 },
    });
  });

  it('rejects any missing mandatory case', async () => {
    const value = await fixture();
    value.certification.cases.pop();
    const digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/exact ordered required case set/u);
  });

  it('rejects P1 findings at Level 2 and requires case-exclusive evidence', async () => {
    const value = await fixture();
    value.certification.findings.P1.push({ id: 'P1-1', summary: 'Major advertised workflow is broken.' });
    let digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/disallowed findings: P1/u);

    value.certification.findings.P1 = [];
    const sharedBytes = Buffer.from('{"observed":true}\n');
    await writePrivate(value.paths.evidence, sharedBytes);
    const shared = { path: 'case-evidence.json', bytes: sharedBytes.length, sha256: sha256(sharedBytes) };
    for (const entry of value.certification.cases) entry.evidence = [shared];
    digest = await value.writeCertification();
    await expect(certifyReleaseLevel(value.args(digest), value.dependencies)).rejects.toThrow(/case-exclusive independently reviewable evidence/u);
  });
});
