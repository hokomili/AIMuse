import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('branch snapshot source admission', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let trace: TransactionTraceStore; let projects: ProjectService; let projectId: string;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-branch-snapshot-admission-')); audio = new AudioEngineController();
    journal = new RecoveryJournal(join(root, 'recovery')); trace = new TransactionTraceStore(join(root, 'traces'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace, audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => {
    vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined);
    await audio.stop(); await fs.rm(root, { recursive: true, force: true });
  });

  async function savedBranch() {
    const { variantId } = await projects.createBranch(projectId, 'Edited branch'); const branch = (await projects.getBranch(variantId))!; const trackId = branch.trackOrder[0];
    expect(await projects.applyBranch(variantId, { id: createId('tx'), clientOperationId: createId('branch-edit'), projectId, actor: HUMAN_ACTOR, label: 'Branch-only color', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'track.update', trackId, expectedRevision: branch.tracks[trackId].revision, changes: { color: '#ec4899' } }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const saved = await saveProjectFolder(projects.getProject(projectId)!, join(root, 'saved'), { appVersion: 'test', resolveAssetSource: async asset => projects.getAssetSource(projectId, asset.id) });
    expect(saved.warnings).toEqual([]);
    journal = new RecoveryJournal(join(root, 'hydrated-recovery')); trace = new TransactionTraceStore(join(root, 'hydrated-traces'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'hydrated-checkpoints'), journal, trace, audio }); await projects.initialize(); expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
    const main = projects.getProject(projectId)!; const variant = main.variants[variantId];
    return { variantId, trackId, base: projects.getAssetSource(projectId, main.checkpoints[variant.baseCheckpointId].snapshotAssetId)!, current: projects.getAssetSource(projectId, variant.snapshotAssetId!)! };
  }

  function changedJson(bytes: Buffer) {
    const changed = JSON.parse(bytes.toString('utf8')); changed.name = `${changed.name[0] === 'X' ? 'Y' : 'X'}${changed.name.slice(1)}`;
    const result = Buffer.from(`${JSON.stringify(changed)}\n`); expect(result.length).toBe(bytes.length); return result;
  }

  for (const side of ['base', 'current'] as const) {
    it.each(['nonregular', 'recorded length', 'truncated', 'grown', 'read failure', 'valid tampering'] as const)(`rejects %s in the uncached ${side} snapshot without caching partial state`, async mode => {
      const fixture = await savedBranch(); const source = fixture[side]; const bytes = await fs.readFile(source); const before = projects.getProject(projectId)!;
      const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendSnapshot'); const traceAppend = vi.spyOn(trace, 'append');
      const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); const close = vi.spyOn(handle, 'close'); const reads = vi.spyOn(handle, 'read');
      vi.mocked(fs.open).mockImplementation(async (path, flags, openMode) => path === source ? handle : originalFs.open(path, flags, openMode));
      if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected branch snapshot read failure.'));
      else if (mode === 'valid tampering') await fs.writeFile(source, changedJson(bytes));
      else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
        const info = await stat();
        if (mode === 'nonregular') Object.defineProperty(info, 'isFile', { value: () => false });
        else if (mode === 'recorded length') Object.defineProperty(info, 'size', { value: bytes.length + 1 });
        else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1);
        return info;
      });
      const message = mode === 'nonregular' ? 'regular file' : mode === 'read failure' ? 'Injected branch snapshot read failure' : mode === 'truncated' || mode === 'grown' ? 'size changed while reading' : 'Project snapshot no longer matches its recorded asset identity.';
      await expect(projects.getBranch(fixture.variantId)).rejects.toThrow(message);
      expect(close).toHaveBeenCalledOnce(); if (mode === 'nonregular' || mode === 'recorded length') expect(reads).not.toHaveBeenCalled();
      expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(traceAppend).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
      // Repair the exact fixture bytes: a rejected load must not poison the cache.
      vi.mocked(fs.open).mockImplementation(originalFs.open); await fs.writeFile(source, bytes);
      const loaded = (await projects.getBranch(fixture.variantId))!; expect(loaded.tracks[fixture.trackId].color).toBe('#ec4899'); expect(projects.getProject(projectId)).toEqual(before);
      await expect(projects.compareBranch(fixture.variantId)).resolves.toMatchObject({ conflicts: [], changes: { tracks: { changed: 1 } } });
    });
  }

  it('checks uncached current snapshot identity before parsing malformed JSON', async () => {
    const fixture = await savedBranch(); const bytes = await fs.readFile(fixture.current); bytes[0] = 0x21; await fs.writeFile(fixture.current, bytes); const before = projects.getProject(projectId)!;
    await expect(projects.compareBranch(fixture.variantId)).rejects.toThrow('Project snapshot no longer matches its recorded asset identity.'); expect(projects.getProject(projectId)).toEqual(before);
  });

  it('rejects a changed fresh branch base while retaining its already registered checkpoint', async () => {
    const checkpoint = projects.createCheckpoint.bind(projects); let retained: ReturnType<ProjectService['getProject']>; let source = ''; let original: Buffer;
    vi.spyOn(projects, 'createCheckpoint').mockImplementation(async (...args) => {
      const result = await checkpoint(...args); retained = projects.getProject(projectId)!; source = projects.getAssetSource(projectId, retained.checkpoints[result.checkpointId].snapshotAssetId)!; original = await fs.readFile(source); await fs.writeFile(source, changedJson(original)); return result;
    });
    await expect(projects.createBranch(projectId, 'Changed before branch admission')).rejects.toThrow('Project snapshot no longer matches its recorded asset identity.');
    expect(projects.getProject(projectId)).toEqual(retained!); expect(Object.values(retained!.checkpoints)).toHaveLength(1); expect(Object.values(retained!.variants)).toHaveLength(0);
    await fs.writeFile(source, original!); expect(await projects.restoreCheckpoint(projectId, Object.keys(retained!.checkpoints)[0])).toMatchObject({ status: 'committed' });
  });

  it('hydrates valid base/current snapshots once, preserves cache semantics and merges with atomic history', async () => {
    const fixture = await savedBranch(); const before = projects.getProject(projectId)!;
    const loaded = (await projects.getBranch(fixture.variantId))!; expect(loaded.tracks[fixture.trackId].color).toBe('#ec4899'); expect(before.tracks[fixture.trackId].color).not.toBe('#ec4899');
    // Existing active in-memory branches remain canonical after initial admission.
    await fs.writeFile(fixture.base, Buffer.from('changed')); await fs.writeFile(fixture.current, Buffer.from('changed')); const opens = vi.mocked(fs.open); opens.mockClear();
    expect(await projects.getBranch(fixture.variantId)).toEqual(loaded); expect(opens).not.toHaveBeenCalled();
    expect(await projects.mergeBranch(fixture.variantId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.tracks[fixture.trackId].color).toBe('#ec4899');
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.tracks[fixture.trackId].color).toBe(before.tracks[fixture.trackId].color);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.tracks[fixture.trackId].color).toBe('#ec4899');
  });
});
