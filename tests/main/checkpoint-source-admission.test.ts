import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('checkpoint restore source admission', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let trace: TransactionTraceStore; let projects: ProjectService;
  let projectId: string; let checkpointId: string; let source: string; let bytes: Buffer;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open);
    root = await fs.mkdtemp(join(tmpdir(), 'aimuse-checkpoint-admission-'));
    audio = new AudioEngineController(); journal = new RecoveryJournal(join(root, 'recovery')); trace = new TransactionTraceStore(join(root, 'traces'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace, audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    ({ checkpointId } = await projects.createCheckpoint(projectId, 'Verified before edit'));
    const checkpoint = projects.getProject(projectId)!.checkpoints[checkpointId]; source = projects.getAssetSource(projectId, checkpoint.snapshotAssetId)!; bytes = await fs.readFile(source);
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('edit'), projectId, actor: HUMAN_ACTOR, label: 'Current content after checkpoint', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'project.rename', name: 'After checkpoint' }] })).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => {
    vi.restoreAllMocks(); vi.mocked(fs.open).mockReset();
    for (const handle of handles.splice(0)) await handle.close().catch(() => undefined);
    await audio.stop(); await fs.rm(root, { recursive: true, force: true });
  });

  async function expectRejected(message: string) {
    const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject'); const commit = vi.spyOn(audio, 'commitPreparedProject'); const append = vi.spyOn(journal, 'appendSnapshot'); const traceAppend = vi.spyOn(trace, 'append');
    await expect(projects.restoreCheckpoint(projectId, checkpointId)).resolves.toMatchObject({ status: 'conflict', message: expect.stringContaining(message), conflict: { retryable: false } });
    expect(prepare).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(traceAppend).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
    // Rejection adds no restore history entry: the latest valid rename is next.
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).not.toBe('After checkpoint');
  }

  it.each(['nonregular', 'recorded length', 'truncated', 'grown', 'read failure'] as const)('rejects %s input on one closed handle before installation', async mode => {
    const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockImplementation(async (path, flags, mode) => path === source ? handle : originalFs.open(path, flags, mode)); const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close');
    if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected checkpoint read failure.'));
    else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
      const info = await stat();
      if (mode === 'nonregular') Object.defineProperty(info, 'isFile', { value: () => false });
      else if (mode === 'recorded length') Object.defineProperty(info, 'size', { value: bytes.length + 1 });
      else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1);
      return info;
    });
    await expectRejected(mode === 'nonregular' ? 'regular file' : mode === 'recorded length' ? 'recorded asset identity' : mode === 'read failure' ? 'Injected checkpoint read failure' : 'size changed while reading');
    expect(close).toHaveBeenCalledOnce(); if (mode === 'nonregular' || mode === 'recorded length') expect(reads).not.toHaveBeenCalled();
  });

  it('rejects same-length valid JSON tampering before installing different content', async () => {
    const changed = JSON.parse(bytes.toString('utf8')); changed.name = `${changed.name[0] === 'X' ? 'Y' : 'X'}${changed.name.slice(1)}`;
    const tampered = Buffer.from(`${JSON.stringify(changed)}\n`); expect(tampered.length).toBe(bytes.length); await fs.writeFile(source, tampered);
    await expectRejected('Project snapshot no longer matches its recorded asset identity.');
  });

  it('checks identity before parsing same-length malformed JSON', async () => {
    const tampered = Buffer.from(bytes); tampered[0] = 0x21; await fs.writeFile(source, tampered);
    await expectRejected('Project snapshot no longer matches its recorded asset identity.');
  });

  it('rejects real recorded-length drift even when the JSON remains valid', async () => {
    await fs.writeFile(source, bytes.subarray(0, -1)); await expectRejected('Project snapshot no longer matches its recorded asset identity.');
  });

  it('restores recorded bytes with retained assets/checkpoints and atomic undo/redo', async () => {
    const before = projects.getProject(projectId)!; const snapshot = JSON.parse(bytes.toString('utf8')); const prepared = vi.spyOn(audio, 'prepareProject'); const committed = vi.spyOn(audio, 'commitPreparedProject');
    expect(await projects.restoreCheckpoint(projectId, checkpointId)).toMatchObject({ status: 'committed', checkpointId, revision: before.revision + 1 });
    const restored = projects.getProject(projectId)!; expect(restored.name).toBe(snapshot.name); expect(restored.assets).toEqual(before.assets); expect(restored.checkpoints).toEqual(before.checkpoints); expect(prepared).toHaveBeenCalledOnce(); expect(committed).toHaveBeenCalledOnce();
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe('After checkpoint'); expect(projects.getProject(projectId)!.checkpoints).toEqual(before.checkpoints);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.name).toBe(snapshot.name); expect(projects.getProject(projectId)!.assets).toEqual(before.assets); expect((await fs.readFile(source)).equals(bytes)).toBe(true);
  });
});
