import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type Actor, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

interface Capture { version: 1; projectId: string; projectRevision: number; variantId: string; variantRevision: number; stateSha256: string }
const REVIEWER: Actor = { id: 'agent-comparison-reviewer', kind: 'agent', name: 'Comparison reviewer', color: '#22d3ee' };

describe('captured variant comparison guards merge installation', () => {
  let root: string;
  let audio: AudioEngineController;
  let journal: RecoveryJournal;
  let projects: ProjectService;
  let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MERGE_GUARD_EVIDENCE_DIR;

  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'comparison-merge-'));
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[]): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Comparison merge fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  async function prepared() {
    const { variantId } = await projects.createBranch(projectId, 'Reviewed alternate');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Reviewed content' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    return variantId;
  }

  async function capture(variantId: string): Promise<Capture> {
    const comparison = await projects.compareBranch(variantId) as Awaited<ReturnType<ProjectService['compareBranch']>> & { comparisonCapture?: Capture };
    if (comparison.comparisonCapture) return structuredClone(comparison.comparisonCapture);
    // Valid-looking baseline packet lets stale-guard cases demonstrate the old ignored third argument.
    const main = projects.getProject(projectId)!;
    return { version: 1, projectId, projectRevision: main.revision, variantId, variantRevision: main.variants[variantId].revision, stateSha256: 'a'.repeat(64) };
  }

  function guardedMerge(variantId: string, expected: unknown, actor = HUMAN_ACTOR) {
    const merge = projects.mergeBranch as unknown as (id: string, owner: Actor, guard?: unknown) => ReturnType<ProjectService['mergeBranch']>;
    return merge.call(projects, variantId, actor, expected);
  }

  async function installProject(project: AIMuseProject, override?: { assetId: string; source: string }) {
    const saved = await saveProjectFolder(project, join(root, createId('installed')), { appVersion: 'test', resolveAssetSource: async asset => asset.id === override?.assetId ? override.source : projects.getAssetSource(projectId, asset.id) });
    expect(saved.warnings).toEqual([]); expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
    if (override) projects.registerAssetSource(override.assetId, override.source);
  }

  async function expectStale(variantId: string, expected: unknown) {
    const before = projects.getProject(projectId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendSnapshot');
    expect(await guardedMerge(variantId, expected)).toMatchObject({ status: 'conflict', message: 'Variant comparison is stale. Compare the current variant before merging.' });
    expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  }

  it('returns a stable small capture without private paths, root contents or observation effects', async () => {
    const variantId = await prepared(); const before = projects.getProject(projectId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    const comparison = await projects.compareBranch(variantId) as Awaited<ReturnType<ProjectService['compareBranch']>> & { comparisonCapture?: Capture };
    expect(comparison.comparisonCapture).toBeDefined(); const value = comparison.comparisonCapture!;
    expect(Object.keys(value).sort()).toEqual(['version', 'projectId', 'projectRevision', 'variantId', 'variantRevision', 'stateSha256'].sort());
    expect(value).toMatchObject({ version: 1, projectId, projectRevision: before!.revision, variantId, variantRevision: before!.variants[variantId].revision, stateSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(JSON.stringify(value)).not.toContain(root); expect(JSON.stringify(value)).not.toContain('Reviewed content');
    expect(await capture(variantId)).toEqual(value); expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it.each(['base', 'current'] as const)('rejects cached %s content drift without a revision or snapshot-reference change', async side => {
    const variantId = await prepared(); const value = await capture(variantId);
    const branch = (projects as unknown as { branches: Map<string, { base: AIMuseProject; current: AIMuseProject }> }).branches.get(variantId)!;
    branch[side] = structuredClone(branch[side]); branch[side].lyrics = 'Unreviewed cached ' + side;
    await expectStale(variantId, value);
    const refreshed = await capture(variantId);
    expect(refreshed.projectRevision).toBe(value.projectRevision); expect(refreshed.variantRevision).toBe(value.variantRevision);
    expect(refreshed.stateSha256).not.toBe(value.stateSha256);
  });

  it('merges a current capture with ordinary attributed history and preserves the packet', async () => {
    const variantId = await prepared(); const value = await capture(variantId); const copy = structuredClone(value); Object.freeze(value);
    expect(await guardedMerge(variantId, value)).toMatchObject({ status: 'committed' });
    expect(projects.getProject(projectId)!).toMatchObject({ name: 'Reviewed content', variants: { [variantId]: { status: 'merged', updatedBy: HUMAN_ACTOR.id } } });
    expect(value).toEqual(copy); expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect(projects.getProject(projectId)!).toMatchObject({ name: 'New Song', variants: { [variantId]: { status: 'active' } } });
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('Reviewed content');
  });

  it('rejects main changes after comparison instead of merging against an unreviewed main state', async () => {
    const variantId = await prepared(); const value = await capture(variantId);
    expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: 'Main changed after review' }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    await expectStale(variantId, value);
  });

  it('rejects branch edits after comparison instead of merging a newer proposal', async () => {
    const variantId = await prepared(); const value = await capture(variantId);
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Unreviewed branch edit' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await expectStale(variantId, value);
  });

  it('detects reopened main content even when project and variant revisions are reused', async () => {
    const variantId = await prepared(); const value = await capture(variantId); const replacement = projects.getProject(projectId)!;
    replacement.lyrics = 'Reopened same-revision main'; await installProject(replacement);
    expect(projects.getProject(projectId)!.revision).toBe(value.projectRevision); expect(projects.getProject(projectId)!.variants[variantId].revision).toBe(value.variantRevision);
    await expectStale(variantId, value);
  });

  it('detects a replaced snapshot descriptor under the same asset ID and reused revisions', async () => {
    const variantId = await prepared(); const value = await capture(variantId); const replacement = projects.getProject(projectId)!;
    const assetId = replacement.variants[variantId].snapshotAssetId!; const alternate = (await projects.getBranch(variantId))!; alternate.name = 'Unreviewed referenced content';
    const bytes = Buffer.from(JSON.stringify(alternate) + '\n'); const source = join(root, 'replaced-current.json'); await writeFile(source, bytes);
    replacement.assets[assetId] = { ...replacement.assets[assetId], sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, externalPath: source };
    await installProject(replacement, { assetId, source }); expect(projects.getProject(projectId)!.revision).toBe(value.projectRevision); expect(projects.getProject(projectId)!.variants[variantId].revision).toBe(value.variantRevision);
    await expectStale(variantId, value); expect((await readFile(source)).equals(bytes)).toBe(true);
  });

  it.each(['projectId', 'variantId', 'projectRevision', 'variantRevision', 'stateSha256'] as const)('rejects a valid-shaped capture with mismatched %s', async field => {
    const variantId = await prepared(); const value = await capture(variantId); const changed = { ...value };
    if (field === 'projectId' || field === 'variantId') changed[field] += '_different';
    else if (field === 'stateSha256') changed[field] = value.stateSha256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
    else changed[field] -= 1;
    await expectStale(variantId, changed);
  });

  it.each(['null', 'empty', 'version', 'negative-revision', 'hash', 'extra-field'] as const)('rejects malformed capture %s before graph or journal work', async kind => {
    const variantId = await prepared(); const value = await capture(variantId);
    const invalid = kind === 'null' ? null : kind === 'empty' ? {} : kind === 'version' ? { ...value, version: 2 } : kind === 'negative-revision' ? { ...value, projectRevision: -1 } : kind === 'hash' ? { ...value, stateSha256: 'not-a-hash' } : { ...value, actorId: 'untrusted' };
    const before = projects.getProject(projectId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendSnapshot');
    expect(await guardedMerge(variantId, invalid)).toMatchObject({ status: 'conflict', message: 'Invalid variant comparison capture.' });
    expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it('keeps active human variant locks ahead of a stale agent comparison', async () => {
    const variantId = await prepared(); const value = await capture(variantId);
    expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: 'Stale main state' }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId); const lock = projects.acquireLock({ projectId, entityIds: [variantId] }); expect(lock.acquired).toBe(true);
    try { expect(await guardedMerge(variantId, value, REVIEWER)).toMatchObject({ status: 'locked' }); expect(projects.getProject(projectId)).toEqual(before); }
    finally { if (lock.lockId) projects.releaseLock(lock.lockId); }
  });

  it('aborts a prepared graph when a resolved snapshot binding changes and permits a fresh comparison', async () => {
    const variantId = await prepared(); const value = await capture(variantId); const before = projects.getProject(projectId)!;
    const assetId = before.variants[variantId].snapshotAssetId!; const replacement = join(root, 'same-bytes-new-binding.json'); await writeFile(replacement, await readFile(projects.getAssetSource(projectId, assetId)!));
    const prepare = audio.prepareProject.bind(audio); const abort = vi.spyOn(audio, 'abortPreparedProject'); const commit = vi.spyOn(audio, 'commitPreparedProject'); const append = vi.spyOn(journal, 'appendSnapshot');
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { const result = await prepare(project); projects.registerAssetSource(assetId, replacement); return result; });
    expect(await guardedMerge(variantId, value)).toMatchObject({ status: 'conflict', message: 'Variant comparison is stale. Compare the current variant before merging.' });
    expect(abort).toHaveBeenCalledTimes(1); expect(commit).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
    const refreshed = await capture(variantId); expect(refreshed.stateSha256).not.toBe(value.stateSha256); expect(await guardedMerge(variantId, refreshed)).toMatchObject({ status: 'committed' });
  });

  it('preserves unguarded merge after a main change for legacy callers', async () => {
    const variantId = await prepared(); await capture(variantId);
    expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: 'Retained legacy main' }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    expect(await projects.mergeBranch(variantId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!).toMatchObject({ name: 'Reviewed content', lyrics: 'Retained legacy main' });
  });

  it('retains admitted in-memory semantics when only unchanged-reference file bytes change', async () => {
    const variantId = await prepared(); const value = await capture(variantId); const main = projects.getProject(projectId)!;
    const path = projects.getAssetSource(projectId, main.variants[variantId].snapshotAssetId!)!; await writeFile(path, 'Changed only on disk after admission');
    expect(await capture(variantId)).toEqual(value); expect(await guardedMerge(variantId, value)).toMatchObject({ status: 'committed' });
    expect(projects.getProject(projectId)!.name).toBe('Reviewed content'); expect((await readFile(path)).toString('utf8')).toBe('Changed only on disk after admission');
  });
});
