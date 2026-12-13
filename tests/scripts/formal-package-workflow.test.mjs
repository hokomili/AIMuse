import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formalWorkflowStages, runFormalPackageWorkflow } from '../../scripts/formal-package-workflow.mjs';
import { createScopeSelection, PRERELEASE_SCOPE, releaseSchemaVersion } from '../../scripts/release-scope.mjs';

const inputs = { gitHead: 'a', gitBranch: 'branch', indexSha256: 'b', dirtyStatusSha256: 'c', workspaceInputsSha256: 'd', workspaceInputFiles: 1 };
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex').toUpperCase(); }

describe('formal package workflow ordering', () => {
  it.each([[1], [2], [3, 'internal-agent-rc2'], [3, PRERELEASE_SCOPE]])('uses caller-declared inputs and separately witnessed Level %i commands (%s)', async (level, scope) => {
    const workspace = process.cwd();
    const suffix = `${process.pid}-${Date.now()}`;
    const formalRunRoot = join(workspace, 'test-results', 'luna-high', `fake-run-${suffix}`);
    const requestedManifest = join(formalRunRoot, 'package-subject.json');
    const declaredPath = join(formalRunRoot, 'declared-release-inputs.json');
    const contractBytes = await readFile(join(workspace, 'scripts', 'formal-release-contract.json'));
    const protectedRoot = { identity: { canonicalPath: formalRunRoot, device: '1', inode: '2' }, owner: 'launching-user', allowedPrincipals: ['launching-user'] };
    const protectedExecutionTemp = { identity: { canonicalPath: `/private/tmp/fake-run-${suffix}`, device: '3', inode: '4' }, owner: 'launching-user', allowedPrincipals: ['launching-user'] };
    const declared = {
      path: declaredPath,
      bytes: Buffer.from('{}'),
      digest: 'D'.repeat(64),
      manifest: {
        schemaVersion: releaseSchemaVersion(level),
        kind: 'aimuse-declared-release-inputs',
        acceptanceVerdict: null,
        level,
        sourceInputs: inputs,
        toolchain: { platform: process.platform, architecture: process.arch },
        paths: {
          workspace,
          formalRunRoot,
          forgeOutDirectory: join(formalRunRoot, 'package-output'),
          packageSubjectManifest: requestedManifest,
          packagedPlaywrightOutput: join(workspace, 'test-results', 'playwright', `fake-run-${suffix}`),
          workspaceViteOutputDirectory: join(workspace, '.vite'),
          executionTemp: protectedExecutionTemp.identity.canonicalPath,
          architecture: process.arch,
          ...(level === 3 ? { packageContentManifest: join(formalRunRoot, 'package-content.json'), releaseArtifactsManifest: join(formalRunRoot, 'release-artifacts', 'manifest.json') } : {}),
        },
        contract: { path: 'scripts/formal-release-contract.json', bytes: contractBytes.length, sha256: sha256(contractBytes) },
        protectedRunRoot: protectedRoot,
        protectedExecutionTemp,
      },
    };
    if (level === 3) {
      const distribution = scope !== PRERELEASE_SCOPE ? undefined : process.platform === 'win32' ?
        { mode: 'unsigned-with-checksums' } : { identity: 'Developer ID Application: Fixture (ABCDE12345)', profile: 'fixture', keychain: '/keys/fixture.keychain-db' };
      declared.manifest.scopeSelection = createScopeSelection({ scope, distribution, platform: process.platform, architecture: process.arch }, JSON.parse(contractBytes));
    }
    const witnessed = [];
    let contentFrozen = false;
    let observations;
    let subjectCreated = false;
    const result = await runFormalPackageWorkflow({
      level,
      workspace,
      environment: {
        AIMUSE_RELEASE_INPUTS_MANIFEST: declaredPath,
        AIMUSE_RELEASE_INPUTS_SHA256: declared.digest,
        AIMUSE_FORMAL_RUN_ROOT: formalRunRoot,
        AIMUSE_FORGE_OUT_DIR: declared.manifest.paths.forgeOutDirectory,
        AIMUSE_PACKAGE_SUBJECT_MANIFEST: requestedManifest,
        AIMUSE_PLAYWRIGHT_E2E_OUTPUT_DIR: declared.manifest.paths.packagedPlaywrightOutput,
      },
      loadDeclaredInputs: async () => declared,
      captureInputs: async () => inputs,
      createSubject: async ({ manifestPath, sourceInputs }) => {
        subjectCreated = true;
        return { manifestPath, manifestSha256: 'A'.repeat(64), manifest: { inputs: sourceInputs, subject: { identitySha256: 'IDENTITY' } } };
      },
      executeWitness: async ({ stageId, packageSubject }) => {
        witnessed.push({ stageId, packageSubject });
        if (stageId === 'package-artifact-once') expect(subjectCreated).toBe(false);
        if (stageId === 'verify-package-after-freeze') { expect(subjectCreated).toBe(true); if (level === 3) expect(contentFrozen).toBe(true); }
      },
      freezeContent: async () => { contentFrozen = true; return { path: 'package-content.json', bytes: 1, sha256: 'C'.repeat(64) }; },
      loadEvidenceReference: async () => ({ path: 'release-artifacts/manifest.json', bytes: 1, sha256: 'B'.repeat(64) }),
      loadWitnessReceipt: async ({ stage }) => ({ stageId: stage.id, path: `execution/${stage.id}.receipt.json`, bytes: 1, sha256: 'E'.repeat(64) }),
      inspectRunRoot: async () => protectedRoot,
      inspectExecutionTemp: async () => protectedExecutionTemp,
      assertFreshWorkspaceBuild: async () => undefined,
      publishArtifact: async (path, bytes) => { if (path.endsWith('automation-observations.json')) observations = JSON.parse(bytes); return { path, bytes: bytes.length, sha256: 'F'.repeat(64) }; },
    });
    expect(witnessed.map(({ stageId }) => stageId)).toEqual(formalWorkflowStages(level, scope));
    expect(witnessed.filter(({ stageId }) => stageId === 'package-artifact-once')).toHaveLength(1);
    expect(witnessed.filter(({ packageSubject }) => packageSubject).map(({ stageId }) => stageId)).toEqual([
      'verify-package-after-freeze', ...(level >= 2 ? ['packaged-e2e-from-subject', 'verify-package-after-e2e'] : []),
      ...(level === 3 ? ['runtime-dependency-audit', 'complete-dependency-audit', 'scoped-performance-automation', 'release-artifacts-from-frozen-package', 'verify-package-after-release-artifacts'] : []),
      ...(scope === PRERELEASE_SCOPE ? ['verify-tests'] : []),
    ]);
    expect(result.inputs).toBe(declared.manifest);
    expect(observations.acceptanceVerdict).toBeNull();
    expect(observations.schemaVersion).toBe(releaseSchemaVersion(level));
    if (level === 3) expect(observations).toMatchObject({ packageContent: { path: 'package-content.json' }, releaseArtifacts: { path: 'release-artifacts/manifest.json' } });
    expect(result.observationManifestPath).toBe(join(formalRunRoot, 'automation-observations.json'));
  });

  it('keeps Level 1 free of packaged E2E and derives stages from the stable contract', () => {
    const stages = formalWorkflowStages(1);
    expect(stages.filter((stage) => stage === 'package-artifact-once')).toHaveLength(1);
    expect(stages).not.toContain('packaged-e2e-from-subject');
    expect(() => formalWorkflowStages(4)).toThrow(/level must be 1, 2, or scoped 3/u);
  });
});
