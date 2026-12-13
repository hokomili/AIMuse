import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, HUMAN_ACTOR, nowIso, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

describe('derived WAV audio-track placement order', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let projectId: string; let assetId: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-audio-order-')); audio = new AudioEngineController(); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!; media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const source = join(root, 'source.wav'); await writeFile(source, encodeFloat32Wav([new Float32Array(128).fill(0.25)], 48000)); assetId = (await media.importPaths(projectId, [source])).imported[0].asset.id; });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });
  const edit = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Audio root placement fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });

  it.each(['original roots', 'nonfinal Master'] as const)('adds the new audio track before Master with %s and retains atomic history', async layout => {
    const initial = projects.getProject(projectId)!; const master = Object.values(initial.tracks).find(track => track.kind === 'master')!;
    if (layout === 'nonfinal Master') expect(await projects.apply(edit([{ kind: 'track.move', trackId: master.id, index: 0, expectedRevision: master.revision }, { kind: 'track.add', track: createTrack('aux', 'Later root', '#8b5cf6') }]))).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId)!; const clip = await media.createAudioClip(projectId, assetId, undefined, 480); const current = projects.getProject(projectId)!; const order = [...before.trackOrder]; order.splice(order.indexOf(master.id), 0, clip.trackId); expect(current.trackOrder).toEqual(order); expect(current.tracks[clip.trackId]).toMatchObject({ kind: 'audio', clipIds: [clip.id] }); expect(clip).toMatchObject({ assetId, startTick: 480, sourceDurationSamples: 128 }); expect(current.revision).toBe(before.revision + 1);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.trackOrder).toEqual(before.trackOrder); expect(projects.getProject(projectId)!.tracks).toEqual(before.tracks); expect(projects.getProject(projectId)!.assets).toEqual(before.assets); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.trackOrder).toEqual(order);
  });

  it('uses current root membership at the serialized boundary after a peer inserts before Master', async () => {
    const initial = projects.getProject(projectId)!; const master = Object.values(initial.tracks).find(track => track.kind === 'master')!; const first = initial.trackOrder[0]; const peerTrack = createTrack('aux', 'Peer root', '#8b5cf6'); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const preparing = new Promise<void>(resolve => { entered = resolve; }); const prepare = audio.prepareProject.bind(audio); vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { entered(); await gate; return prepare(project); }); const peer = projects.apply(edit([{ kind: 'track.add', track: peerTrack, index: initial.trackOrder.indexOf(master.id) }, { kind: 'track.update', trackId: first, changes: { pan: 0.5 }, expectedRevision: initial.tracks[first].revision }])); await preparing;
    let submitted!: () => void; const queued = new Promise<void>(resolve => { submitted = resolve; }); const derive = projects.applyDerived.bind(projects); vi.spyOn(projects, 'applyDerived').mockImplementationOnce((...args) => { const result = derive(...args); submitted(); return result; }); const placement = media.createAudioClip(projectId, assetId, undefined, 0);
    try { await queued; release(); expect(await peer).toMatchObject({ status: 'committed' }); const before = projects.getProject(projectId)!; const clip = await placement; const order = [...before.trackOrder]; order.splice(order.indexOf(master.id), 0, clip.trackId); const current = projects.getProject(projectId)!; expect(current.trackOrder).toEqual(order); expect(current.tracks[first]).toEqual(before.tracks[first]); expect(current.tracks[peerTrack.id]).toEqual(before.tracks[peerTrack.id]); expect(current.revision).toBe(before.revision + 1); }
    finally { release(); await Promise.allSettled([peer, placement]); }
  });

  it('reuses an explicitly selected nested audio track without changing any root or child order', async () => {
    const folder = createTrack('folder', 'Audio folder', '#8b5cf6'); const target = createTrack('audio', 'Nested target', '#06b6d4'); expect(await projects.apply(edit([{ kind: 'track.add', track: folder }, { kind: 'track.add', track: target, parentId: folder.id }]))).toMatchObject({ status: 'committed' }); const before = projects.getProject(projectId)!; const clip = await media.createAudioClip(projectId, assetId, target.id, 960); const current = projects.getProject(projectId)!; expect(clip.trackId).toBe(target.id); expect(current.trackOrder).toEqual(before.trackOrder); expect(current.tracks[folder.id]).toEqual(before.tracks[folder.id]); expect(Object.keys(current.tracks)).toEqual(Object.keys(before.tracks)); expect(current.tracks[target.id].clipIds).toEqual([clip.id]);
  });
});
