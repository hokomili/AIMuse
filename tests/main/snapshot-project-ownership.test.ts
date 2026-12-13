import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('project-owned snapshot admission', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let trace: TransactionTraceStore; let projects: ProjectService; let projectId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-snapshot-project-ownership-')); audio = new AudioEngineController(); journal = new RecoveryJournal(join(root, 'recovery')); trace = new TransactionTraceStore(join(root, 'traces'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace, audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  function rename(name: string): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('snapshot-owner-edit'), projectId, actor: HUMAN_ACTOR, label: name, createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'project.rename', name }] };
  }

  async function reopenSnapshotReference(project: AIMuseProject, assetId: string, ownerId: string, recreateService = true, change?: (snapshot: AIMuseProject) => void) {
    const originalPath = projects.getAssetSource(projectId, assetId)!; const snapshot = JSON.parse((await readFile(originalPath)).toString('utf8')) as AIMuseProject; snapshot.id = ownerId; change?.(snapshot);
    const bytes = Buffer.from(JSON.stringify(snapshot) + '\n'); const source = join(root, 'referenced-snapshot.json'); await writeFile(source, bytes);
    project.assets[assetId] = { ...project.assets[assetId], sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, externalPath: source };
    const saved = await saveProjectFolder(project, join(root, 'saved-owner-project'), { appVersion: 'test', resolveAssetSource: async asset => asset.id === assetId ? source : projects.getAssetSource(projectId, asset.id) }); expect(saved.warnings).toEqual([]);
    if (recreateService) { journal = new RecoveryJournal(join(root, 'reopened-recovery')); trace = new TransactionTraceStore(join(root, 'reopened-traces')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'reopened-checkpoints'), journal, trace, audio }); await projects.initialize(); }
    expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] }); if (!recreateService) projects.registerAssetSource(assetId, source); return { source: projects.getAssetSource(projectId, assetId)!, bytes };
  }

  it('rejects a byte-verified checkpoint owned by a different project before live installation', async () => {
    const { checkpointId } = await projects.createCheckpoint(projectId, 'Project-owned checkpoint'); expect(await projects.apply(rename('After owned checkpoint'))).toMatchObject({ status: 'committed' });
    const current = projects.getProject(projectId)!; const foreignId = createId('project'); await reopenSnapshotReference(current, current.checkpoints[checkpointId].snapshotAssetId, foreignId);
    const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendSnapshot'); const mirror = vi.spyOn(trace, 'append');
    const response = await projects.restoreCheckpoint(projectId, checkpointId);
    expect({ response, mapKey: projectId, liveProjectId: projects.getProject(projectId)!.id, activeProjectId: projects.getActiveProjectId(), transportProjectId: audio.snapshot().projectId }).toMatchObject({ response: { status: 'conflict', message: 'Project snapshot belongs to a different project.', conflict: { retryable: false } }, liveProjectId: projectId, activeProjectId: projectId, transportProjectId: projectId });
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(mirror).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
    await reopenSnapshotReference(before, before.checkpoints[checkpointId].snapshotAssetId, projectId, false);
    expect(await projects.restoreCheckpoint(projectId, checkpointId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.id).toBe(projectId);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('After owned checkpoint');
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('New Song');

  });
  it('keeps recorded byte identity ahead of a foreign project owner diagnostic', async () => {
    const { checkpointId } = await projects.createCheckpoint(projectId, 'Identity before owner'); const current = projects.getProject(projectId)!;
    const fixture = await reopenSnapshotReference(current, current.checkpoints[checkpointId].snapshotAssetId, createId('project'));
    const changed = JSON.parse(fixture.bytes.toString('utf8')) as AIMuseProject; changed.name = 'X' + changed.name.slice(1); const tampered = Buffer.from(JSON.stringify(changed) + '\n'); expect(tampered.length).toBe(fixture.bytes.length); await writeFile(fixture.source, tampered);
    const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject');
    expect(await projects.restoreCheckpoint(projectId, checkpointId)).toMatchObject({ status: 'conflict', message: 'Project snapshot no longer matches its recorded asset identity.' }); expect(prepare).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
  });

  it('keeps canonical schema validation ahead of a foreign project owner diagnostic', async () => {
    const { checkpointId } = await projects.createCheckpoint(projectId, 'Schema before owner'); const current = projects.getProject(projectId)!;
    await reopenSnapshotReference(current, current.checkpoints[checkpointId].snapshotAssetId, createId('project'), true, snapshot => { Object.assign(snapshot, { kind: 'invalid-project-kind' }); });
    const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject'); const result = await projects.restoreCheckpoint(projectId, checkpointId);
    expect(result.status).toBe('conflict'); expect(result.message).not.toBe('Project snapshot belongs to a different project.'); expect(prepare).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
  });

  it.each(['base', 'current'] as const)('rejects a byte-verified foreign %s branch snapshot without caching partial state', async side => {
    const { variantId } = await projects.createBranch(projectId, 'Owned branch'); expect(await projects.applyBranch(variantId, rename('Owned branch content'), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const main = projects.getProject(projectId)!; const variant = main.variants[variantId]; const assetId = side === 'base' ? main.checkpoints[variant.baseCheckpointId].snapshotAssetId : variant.snapshotAssetId!;
    const fixture = await reopenSnapshotReference(main, assetId, createId('project')); const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendSnapshot'); const mirror = vi.spyOn(trace, 'append');
    await expect(projects.getBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.'); await expect(projects.compareBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.'); await expect(projects.mergeBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.');
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(mirror).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before); expect((await readFile(fixture.source)).equals(fixture.bytes)).toBe(true);
    await reopenSnapshotReference(before, assetId, projectId, false); const branch = (await projects.getBranch(variantId))!; expect(branch).toMatchObject({ id: projectId, name: 'Owned branch content' });
    expect(await projects.mergeBranch(variantId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)).toMatchObject({ id: projectId, name: 'Owned branch content' });
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('New Song'); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('Owned branch content');
  });

  it('keeps a registered safety checkpoint but refuses a foreign-owner fresh branch base', async () => {
    const create = projects.createCheckpoint.bind(projects); let checkpointId = ''; const foreignId = createId('project');
    vi.spyOn(projects, 'createCheckpoint').mockImplementationOnce(async (...args) => { const created = await create(...args); checkpointId = created.checkpointId; const main = projects.getProject(projectId)!; await reopenSnapshotReference(main, main.checkpoints[checkpointId].snapshotAssetId, foreignId, false); return created; });
    const append = vi.spyOn(journal, 'appendTransaction'); await expect(projects.createBranch(projectId, 'Rejected foreign branch base')).rejects.toThrow('Project snapshot belongs to a different project.');
    const after = projects.getProject(projectId)!; expect(after.id).toBe(projectId); expect(after.checkpoints[checkpointId]).toBeDefined(); expect(after.variants).toEqual({}); expect(append.mock.calls.some(([, transaction]) => transaction.operations.some(operation => operation.kind === 'variant.register'))).toBe(false);
    const snapshotAssetId = after.checkpoints[checkpointId].snapshotAssetId; expect(JSON.parse((await readFile(projects.getAssetSource(projectId, snapshotAssetId)!)).toString('utf8')).id).toBe(foreignId);
  });

});
