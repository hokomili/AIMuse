import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type MediaAsset, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import * as snapshotReader from '../../src/main/read-project-snapshot';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('branch cache follows canonical snapshot references', () => {
  let root: string;
  let audio: AudioEngineController;
  let projects: ProjectService;
  let projectId: string;
  let installation: number;
  const evidenceRoot = process.env.AIMUSE_VARIANT_CACHE_EVIDENCE_DIR;

  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'branch-cache-'));
    installation = 0;
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    projects = new ProjectService({
      appVersion: 'test', checkpointRoot: join(root, 'checkpoints'),
      journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio,
    });
    await projects.initialize();
    projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled();
    await audio.stop();
    vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[], label = 'Branch reference fixture'): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  async function updateVariant(variantId: string, changes: Extract<ProjectOperation, { kind: 'variant.update' }>['changes']) {
    const current = projects.getProject(projectId)!.variants[variantId];
    expect(await projects.apply(transaction([{ kind: 'variant.update', variantId, changes, expectedRevision: current.revision }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
  }

  async function addSnapshot(project: AIMuseProject): Promise<MediaAsset> {
    const bytes = Buffer.from(JSON.stringify(project) + '\n');
    const asset: MediaAsset = {
      ...entityBase('asset', HUMAN_ACTOR), kind: 'checkpoint', name: 'Replacement snapshot.json', mimeType: 'application/vnd.aimuse.branch+json',
      sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', source: 'system',
    };
    asset.externalPath = join(root, `${asset.id}.json`);
    await writeFile(asset.externalPath, bytes);
    expect(await projects.apply(transaction([{ kind: 'asset.add', asset }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    return asset;
  }

  async function installProject(project: AIMuseProject, override?: { assetId: string; source: string }) {
    const saved = await saveProjectFolder(project, join(root, `installed-${++installation}`), {
      appVersion: 'test', resolveAssetSource: async asset => asset.id === override?.assetId ? override.source : projects.getAssetSource(projectId, asset.id),
    });
    expect(saved.warnings).toEqual([]);
    expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
    if (override) projects.registerAssetSource(override.assetId, override.source);
  }

  it('retains the active in-memory snapshot and duplicate map while recorded references stay unchanged', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Canonical cache');
    const edit = transaction([{ kind: 'project.rename', name: 'Branch content' }]);
    expect(await projects.applyBranch(variantId, edit, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const branch = await projects.getBranch(variantId);
    await updateVariant(variantId, { name: 'Renamed variant', status: 'active' });
    const main = projects.getProject(projectId)!;
    await writeFile(projects.getAssetSource(projectId, main.variants[variantId].snapshotAssetId!)!, 'Changed only on disk');
    const read = vi.spyOn(snapshotReader, 'readProjectSnapshot');
    expect(await projects.getBranch(variantId)).toEqual(branch);
    expect(await projects.compareBranch(variantId)).toMatchObject({ variantId, conflicts: [] });
    expect(await projects.applyBranch(variantId, edit, HUMAN_ACTOR)).toMatchObject({ status: 'duplicate' });
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['discarded', 'merged'] as const)('does not expose cached content after a legacy status update to %s', async status => {
    const { variantId } = await projects.createBranch(projectId, 'Inactive cache');
    expect(await projects.getBranch(variantId)).toBeDefined();
    await updateVariant(variantId, { status });
    const before = projects.getProject(projectId);
    const read = vi.spyOn(snapshotReader, 'readProjectSnapshot');
    const prepare = vi.spyOn(audio, 'prepareProject');
    expect(await projects.getBranch(variantId)).toBeUndefined();
    await expect(projects.compareBranch(variantId)).rejects.toThrow('Branch is unavailable.');
    expect(await projects.mergeBranch(variantId)).toMatchObject({ status: 'conflict' });
    expect(read).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(projects.getProject(projectId)).toEqual(before);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toMatchObject({ id: projectId, name: 'New Song' });
    expect(read).toHaveBeenCalled();
  });

  it('follows branch snapshot undo and redo instead of preserving the newer cached edit', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Undo cache');
    const edit = transaction([{ kind: 'project.rename', name: 'Alternate source' }]);
    expect(await projects.applyBranch(variantId, edit, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Alternate source' });
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'New Song' });
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' });
    expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Alternate source' });
    expect(projects.getProject(projectId)!.name).toBe('New Song');
  });

  it('re-admits a changed current reference and rejects foreign ownership without installing or caching it', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Owned reference');
    const original = (await projects.getBranch(variantId))!;
    const foreign = structuredClone(original); foreign.id = createId('project'); foreign.name = 'Foreign content';
    const asset = await addSnapshot(foreign);
    await updateVariant(variantId, { snapshotAssetId: asset.id });
    const before = projects.getProject(projectId);
    const prepare = vi.spyOn(audio, 'prepareProject');
    await expect(projects.getBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.');
    await expect(projects.compareBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.');
    expect(prepare).not.toHaveBeenCalled();
    expect(projects.getProject(projectId)).toEqual(before);
    expect(JSON.parse((await readFile(asset.externalPath!)).toString('utf8')).id).toBe(foreign.id);
    await updateVariant(variantId, { snapshotAssetId: undefined });
    expect(await projects.getBranch(variantId)).toEqual(original);
  });

  it('re-admits the base checkpoint reference after reopening the same project', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Reopened base');
    const original = (await projects.getBranch(variantId))!;
    const replacement = structuredClone(original);
    replacement.tracks[replacement.trackOrder[0]].color = '#a855f7';
    const asset = await addSnapshot(replacement);
    const main = projects.getProject(projectId)!;
    main.checkpoints[main.variants[variantId].baseCheckpointId].snapshotAssetId = asset.id;
    await installProject(main);
    expect(await projects.getBranch(variantId)).toMatchObject({ name: original.name });
    expect(await projects.compareBranch(variantId)).toMatchObject({ changes: { tracks: { changed: 1 } } });
  });

  it('checks changed asset identity under the same snapshot ID instead of trusting an old cache', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Replaced descriptor');
    const main = projects.getProject(projectId)!;
    const assetId = main.variants[variantId].snapshotAssetId!;
    const foreign = structuredClone((await projects.getBranch(variantId))!); foreign.id = createId('project');
    const bytes = Buffer.from(JSON.stringify(foreign) + '\n');
    const source = join(root, 'changed-descriptor.json'); await writeFile(source, bytes);
    main.assets[assetId] = { ...main.assets[assetId], sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, externalPath: source };
    await installProject(main, { assetId, source });
    const before = projects.getProject(projectId);
    await expect(projects.getBranch(variantId)).rejects.toThrow('Project snapshot belongs to a different project.');
    expect(projects.getProject(projectId)).toEqual(before);
    expect((await readFile(source)).equals(bytes)).toBe(true);
  });

  it('does not return a cached branch after its owning project closes', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Closed owner');
    expect(await projects.getBranch(variantId)).toBeDefined();
    expect(await projects.close(projectId, true)).toEqual({ closed: true });
    const read = vi.spyOn(snapshotReader, 'readProjectSnapshot');
    expect(await projects.getBranch(variantId)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects a binding changed during snapshot admission and never caches the partial load', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Changing during load');
    const alternate = structuredClone((await projects.getBranch(variantId))!); alternate.name = 'Loaded alternate';
    const asset = await addSnapshot(alternate);
    await updateVariant(variantId, { snapshotAssetId: asset.id });
    const originalRead = snapshotReader.readProjectSnapshot;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let started = false;
    const read = vi.spyOn(snapshotReader, 'readProjectSnapshot').mockImplementationOnce(async (...args) => {
      started = true; const value = await originalRead(...args); await gate; return value;
    });
    const loading = projects.getBranch(variantId);
    try {
      await vi.waitFor(() => expect(started).toBe(true), { timeout: 500 });
      await updateVariant(variantId, { status: 'discarded' });
      const before = projects.getProject(projectId);
      release();
      await expect(loading).rejects.toThrow('Branch snapshot references changed while loading. Observe the current variant before retrying.');
      expect(projects.getProject(projectId)).toEqual(before);
      expect(await projects.getBranch(variantId)).toBeUndefined();
      expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
      read.mockClear();
      expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Loaded alternate' });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      release();
      await loading.catch(() => undefined);
    }
  });
});
