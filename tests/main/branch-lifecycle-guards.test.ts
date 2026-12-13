import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type Actor, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

const REVIEWER: Actor = { id: 'agent-branch-reviewer', kind: 'agent', name: 'Branch reviewer', color: '#22d3ee' };

describe('service-owned branch lifecycle guards', () => {
  let root: string;
  let audio: AudioEngineController;
  let journal: RecoveryJournal;
  let projects: ProjectService;
  let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_LIFECYCLE_EVIDENCE_DIR;

  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'branch-lifecycle-'));
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled();
    await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[], label = 'Branch lifecycle fixture'): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  async function installProject(project: AIMuseProject) {
    const saved = await saveProjectFolder(project, join(root, createId('installed')), { appVersion: 'test', resolveAssetSource: async asset => projects.getAssetSource(projectId, asset.id) });
    expect(saved.warnings).toEqual([]);
    expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
  }

  it('discards an active variant with captured guards and retains actual snapshot bytes across undo and redo', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Retained discard');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Alternate retained content' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId)!; const variant = before.variants[variantId];
    const ids = [...new Set([before.checkpoints[variant.baseCheckpointId].snapshotAssetId, variant.snapshotAssetId!])];
    const sources = await Promise.all(ids.map(async id => ({ id, path: projects.getAssetSource(projectId, id)!, bytes: await readFile(projects.getAssetSource(projectId, id)!) })));
    const apply = vi.spyOn(projects, 'apply');
    expect(await projects.discardBranch(variantId, REVIEWER)).toMatchObject({ status: 'committed' });
    const discard = apply.mock.calls.find(([tx]) => tx.label.startsWith('Discard branch:'))![0];
    expect(discard.operations).toEqual([{ kind: 'variant.update', variantId, changes: { status: 'discarded' }, expectedRevision: variant.revision, expectedCreatedAt: variant.createdAt, expectedStatus: 'active' }]);
    const after = projects.getProject(projectId)!;
    expect(after.variants[variantId]).toMatchObject({ status: 'discarded', updatedBy: REVIEWER.id, createdBy: variant.createdBy, createdAt: variant.createdAt, baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision });
    expect(after.assets).toEqual(before.assets); expect(after.checkpoints).toEqual(before.checkpoints); expect(after.tracks).toEqual(before.tracks); expect(after.name).toBe(before.name);
    expect(await projects.getBranch(variantId)).toBeUndefined();
    expect(await projects.undo(projectId, REVIEWER)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Alternate retained content' });
    expect(await projects.redo(projectId, REVIEWER)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toBeUndefined();
    for (const source of sources) expect((await readFile(source.path)).equals(source.bytes)).toBe(true);
  });

  it.each(['merged', 'discarded'] as const)('refuses service discard of an already %s variant without a new transaction', async status => {
    const { variantId } = await projects.createBranch(projectId, 'Terminal discard');
    const variant = projects.getProject(projectId)!.variants[variantId];
    expect(await projects.apply(transaction([{ kind: 'variant.update', variantId, expectedRevision: variant.revision, changes: { status } }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId); const apply = vi.spyOn(projects, 'apply'); const append = vi.spyOn(journal, 'appendTransaction'); const prepare = vi.spyOn(audio, 'prepareProject');
    expect(await projects.discardBranch(variantId)).toMatchObject({ status: 'conflict', message: 'Only an active branch can be discarded.' });
    expect(apply).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
  });

  it.each(['creation', 'status'] as const)('rejects a discard whose captured %s changes before canonical application', async field => {
    const { variantId } = await projects.createBranch(projectId, 'Captured discard');
    const apply = projects.apply.bind(projects); let changed: AIMuseProject | undefined;
    const append = vi.spyOn(journal, 'appendTransaction');
    vi.spyOn(projects, 'apply').mockImplementation(async (tx, ...args) => {
      if (tx.label.startsWith('Discard branch:')) {
        const replacement = projects.getProject(projectId)!;
        if (field === 'creation') replacement.variants[variantId].createdAt = '2026-09-01T00:00:00.000Z';
        else replacement.variants[variantId].status = 'merged';
        await installProject(replacement); changed = projects.getProject(projectId)!;
      }
      return apply(tx, ...args);
    });
    const result = await projects.discardBranch(variantId);
    expect(result).toMatchObject({ status: 'conflict', conflict: { retryable: true } });
    expect(result.message).toContain(field === 'creation' ? 'Variant creation identity changed.' : 'Variant status changed.');
    expect(projects.getProject(projectId)).toEqual(changed); expect(append).not.toHaveBeenCalled();
  });

  it('captures active status and creation identity on service-owned branch snapshot updates', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Captured snapshot update');
    const variant = projects.getProject(projectId)!.variants[variantId]; const apply = vi.spyOn(projects, 'apply');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Captured alternate' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const metadata = apply.mock.calls.find(([tx]) => tx.label.startsWith('Update branch:'))![0];
    expect(metadata.operations[1]).toMatchObject({ kind: 'variant.update', variantId, expectedRevision: variant.revision, expectedCreatedAt: variant.createdAt, expectedStatus: 'active' });
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Captured alternate' });
  });

  it('rejects a prepared branch snapshot for a replaced variant and retains the uncommitted file', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Replaced snapshot destination');
    const apply = projects.apply.bind(projects); let changed: AIMuseProject | undefined; let retainedPath: string | undefined;
    const append = vi.spyOn(journal, 'appendTransaction');
    vi.spyOn(projects, 'apply').mockImplementation(async (tx, ...args) => {
      if (tx.label.startsWith('Update branch:')) {
        const asset = tx.operations.find(op => op.kind === 'asset.add'); if (asset?.kind === 'asset.add') retainedPath = asset.asset.externalPath;
        const replacement = projects.getProject(projectId)!; replacement.variants[variantId].createdAt = '2026-09-01T00:00:00.000Z';
        await installProject(replacement); changed = projects.getProject(projectId)!;
      }
      return apply(tx, ...args);
    });
    const result = await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Uncommitted alternate' }]), HUMAN_ACTOR);
    expect(result).toMatchObject({ status: 'conflict', conflict: { retryable: true } }); expect(result.message).toContain('Variant creation identity changed.');
    expect(projects.getProject(projectId)).toEqual(changed); expect(append).not.toHaveBeenCalled();
    expect(JSON.parse((await readFile(retainedPath!)).toString('utf8')).name).toBe('Uncommitted alternate');
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'New Song' });
  });

  it('keeps active human variant locks ahead of an agent discard', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Locked retained variant');
    const before = projects.getProject(projectId); const append = vi.spyOn(journal, 'appendTransaction');
    const acquired = projects.acquireLock({ projectId, entityIds: [variantId] }); expect(acquired.acquired).toBe(true);
    try {
      expect(await projects.discardBranch(variantId, REVIEWER)).toMatchObject({ status: 'locked', conflict: { retryable: true } });
      expect(projects.getProject(projectId)).toEqual(before); expect(append).not.toHaveBeenCalled();
    } finally { if (acquired.lockId) projects.releaseLock(acquired.lockId); }
  });
});
