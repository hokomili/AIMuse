import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Midi } from '@tonejs/midi';
import { createId, createTrack, HUMAN_ACTOR, nowIso, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('current-state MIDI import placement', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let projectId: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-midi-placement-')); audio = new AudioEngineController(); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!; media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });
  const edit = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Concurrent MIDI placement fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  async function input(name: string, count = 1) { const midi = new Midi(); for (let i = 0; i < count; i++) { const track = midi.addTrack(); track.name = `${name} ${i + 1}`; track.addNote({ midi: 60 + i, ticks: 480, durationTicks: 240 }); } const path = join(root, `${name}.mid`); const bytes = Buffer.from(midi.toArray()); await writeFile(path, bytes); return { path, bytes }; }
  const names = () => { const project = projects.getProject(projectId)!; return project.trackOrder.map(id => project.tracks[id].name); };

  it('inserts source groups before the actual Master while retaining later roots and atomic undo', async () => {
    const initial = projects.getProject(projectId)!; const master = Object.values(initial.tracks).find(track => track.kind === 'master')!; const tail = createTrack('aux', 'Tail root', '#8b5cf6'); expect(await projects.apply(edit([{ kind: 'track.move', trackId: master.id, index: 0, expectedRevision: master.revision }, { kind: 'track.add', track: tail }]))).toMatchObject({ status: 'committed' }); const before = projects.getProject(projectId)!; const { path, bytes } = await input('Ordered', 2);
    const result = await media.importPaths(projectId, [path]); expect(result.warnings).toEqual([]); expect(names()).toEqual(['Ordered 1', 'Ordered 2', ...before.trackOrder.map(id => before.tracks[id].name)]); const current = projects.getProject(projectId)!; const added = current.trackOrder.slice(0, 2); expect(added.every(id => current.tracks[id].routing.outputTrackId === master.id)).toBe(true); expect(current.revision).toBe(before.revision + 1); expect(Object.keys(current.assets)).toHaveLength(1); expect(Object.keys(current.clips)).toHaveLength(2);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.trackOrder).toEqual(before.trackOrder); expect(projects.getProject(projectId)!.tracks).toEqual(before.tracks); expect(projects.getProject(projectId)!.clips).toEqual(before.clips); expect(await readFile(result.imported[0].managedPath)).toEqual(bytes); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(names()).toEqual(['Ordered 1', 'Ordered 2', ...before.trackOrder.map(id => before.tracks[id].name)]);
  });

  it('retains requested file order across a sequential batch instead of prepending later imports', async () => {
    const first = await input('First'); const second = await input('Second'); const result = await media.importPaths(projectId, [first.path, second.path]); expect(result.warnings).toEqual([]); expect(result.imported.map(entry => entry.asset.name)).toEqual(['First.mid', 'Second.mid']); expect(names()).toEqual(['Ideas', 'First 1', 'Second 1', 'Master']); expect(Object.values(projects.getProject(projectId)!.assets).map(asset => asset.name)).toEqual(['First.mid', 'Second.mid']);
  });

  it.each(['hierarchy', 'root membership', 'independent mix'] as const)('uses the serialized current %s after a peer edit while verified MIDI waits', async change => {
    const initial = projects.getProject(projectId)!; const master = Object.values(initial.tracks).find(track => track.kind === 'master')!; const firstTrack = initial.trackOrder[0]; const tail = createTrack('aux', 'Peer tail', '#8b5cf6'); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const preparing = new Promise<void>(resolve => { entered = resolve; }); const prepare = audio.prepareProject.bind(audio); vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { entered(); await gate; return prepare(project); });
    const operations: ProjectOperation[] = [...(change === 'hierarchy' ? [{ kind: 'track.move' as const, trackId: master.id, index: 0, expectedRevision: master.revision }, { kind: 'track.add' as const, track: tail }] : change === 'root membership' ? [{ kind: 'track.add' as const, track: tail, index: 1 }] : []), { kind: 'track.update', trackId: firstTrack, changes: { pan: 0.5 }, expectedRevision: initial.tracks[firstTrack].revision }]; const peer = projects.apply(edit(operations)); await preparing;
    let submitted!: () => void; const queued = new Promise<void>(resolve => { submitted = resolve; }); const apply = projects.apply.bind(projects); vi.spyOn(projects, 'apply').mockImplementation((transaction, ...args) => { const result = apply(transaction, ...args); if (transaction.label.startsWith('Import ')) submitted(); return result; }); const derive = projects.applyDerived.bind(projects); vi.spyOn(projects, 'applyDerived').mockImplementation((...args) => { const result = derive(...args); submitted(); return result; }); const { path } = await input('Queued'); const imported = media.importPaths(projectId, [path]);
    try {
      await queued; release(); expect(await peer).toMatchObject({ status: 'committed' }); const afterPeer = projects.getProject(projectId)!; const result = await imported; expect(result.warnings).toEqual([]); const current = projects.getProject(projectId)!; const track = Object.values(current.tracks).find(track => track.name === 'Queued 1')!; const clip = current.clips[track.clipIds[0]]; if (clip.kind !== 'midi') throw new Error('MIDI fixture expected'); const note = clip.notes[clip.noteOrder[0]];
      const expectedOrder = [...afterPeer.trackOrder]; expectedOrder.splice(expectedOrder.indexOf(master.id), 0, track.id); expect(current.trackOrder).toEqual(expectedOrder); expect(track.routing.outputTrackId).toBe(master.id); expect(note).toMatchObject({ startTick: afterPeer.settings.ppq, durationTicks: afterPeer.settings.ppq / 2 }); expect(clip.durationTicks).toBe(afterPeer.settings.ppq * 4); expect(current.settings).toEqual(afterPeer.settings); expect(current.tracks[firstTrack]).toEqual(afterPeer.tracks[firstTrack]); expect(current.revision).toBe(afterPeer.revision + 1);
    } finally { release(); await Promise.allSettled([peer, imported]); }
  });
});
