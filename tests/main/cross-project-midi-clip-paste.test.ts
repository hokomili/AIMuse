import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { buildClipClipboardPaste, captureClipClipboard } from '../../src/renderer/clip-clipboard-edits';
import { makeBuiltinDevice, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { ProjectService } from '../../src/main/project-service';

const root = process.env.AIMUSE_CROSS_PROJECT_MIDI_CLIP_PASTE_ROOT;
if (!root) throw new Error('Explicit owned cross-project Main root required.');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const declared: { title: string; profile: string }[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
let observations: unknown[] = [], active: ReturnType<typeof service> | undefined;
function check(title: string, body: () => Promise<void>) {
  const path = join(root!, 'profiles', 'main-' + hash(title).slice(0, 24) + '.json'); declared.push({ title, profile: path });
  it(title, async () => {
    observations = []; active = undefined; let error: string | undefined;
    try { await body(); } catch (cause) { error = String(cause); throw cause; }
    finally { await mkdir(join(root!, 'profiles'), { recursive: true }); const s = active as ReturnType<typeof service> | undefined; const data = JSON.stringify({ title, error, observations, current: s?.projects.getProject(s.h.destination.id), calls: s ? { prepares: s.audio.prepareProject.mock.calls, commits: s.audio.commitPreparedProject.mock.calls, aborts: s.audio.abortPreparedProject.mock.calls, journal: s.journal.appendTransaction.mock.calls, snapshots: s.journal.appendSnapshot.mock.calls } : undefined, qualification: 'Actual ProjectService admission/Core/ordinary history with fake graph/journal/trace, no filesystem or native engine dependency. No OS clipboard/native/acoustic/formal.' }, null, 2) + '\n'; await writeFile(path, data, { flag: 'wx' }); files.push({ path, bytes: Buffer.byteLength(data), sha256: hash(data) }); }
  });
}
afterAll(async () => { await writeFile(join(root!, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });

function fixture() {
  const base = createProject('song', 'MIDI source'), sourceTrack = base.tracks[base.trackOrder[0]], early = makeMidiClip(sourceTrack.id, 480), late = makeMidiClip(sourceTrack.id, 1200);
  early.durationTicks = 960; early.name = '完整 音符'; early.muted = true; early.gainDb = -3.75; early.fadeIn = { durationTicks: 200, curve: 'equal-power' }; early.fadeOut = { durationTicks: 70, curve: 's-curve' }; early.loopEnabled = true; early.loopLengthTicks = 480;
  const notes = [60, 61].map(pitch => ({ ...entityBase('note'), startTick: 1024, durationTicks: 91, pitch, velocity: 0.37, releaseVelocity: 0.42, channel: 7, probability: 0.63 }));
  const controls = [0.7, 0.2].map(value => ({ ...entityBase('control'), tick: 1100, controller: 64, value, channel: 3 })), bends = [-1, 0.3].map(value => ({ ...entityBase('bend'), tick: 1300, value, channel: 3 }));
  early.notes = Object.fromEntries(notes.map(row => [row.id, row])); early.noteOrder = notes.map(row => row.id).reverse(); early.controls = Object.fromEntries(controls.map(row => [row.id, row])); early.controlOrder = controls.map(row => row.id).reverse(); early.pitchBends = Object.fromEntries(bends.map(row => [row.id, row])); early.pitchBendOrder = bends.map(row => row.id).reverse();
  late.durationTicks = 240; late.loopEnabled = true; delete late.loopLengthTicks;
  const source = applyProjectTransaction(base, transaction(base, 'Source fixture', [{ kind: 'clip.add', clip: late }, { kind: 'clip.add', clip: early }])).project;
  const next = createProject('song', 'Destination'), target = next.tracks[next.trackOrder[0]], collision = createTrack('midi', 'Explicit collision target', '#abc'), audio = createTrack('audio', 'Unavailable audio target', '#123');
  collision.id = sourceTrack.id;
  const keep = makeMidiClip(target.id, 2400), device = makeBuiltinDevice(target.id, 'utility');
  const destination = applyProjectTransaction(next, transaction(next, 'Destination fixture', [{ kind: 'track.add', track: collision }, { kind: 'track.add', track: audio }, { kind: 'clip.add', clip: keep }, { kind: 'device.add', device }])).project;
  const phrase = captureClipClipboard(source, [early.id, late.id]);
  observations.push({ source: structuredClone(source), destination: structuredClone(destination), phrase: structuredClone(phrase) });
  return { source, destination, target: destination.tracks[target.id], collision: destination.tracks[collision.id], audio: destination.tracks[audio.id], early, late, keep, device, phrase };
}
function added(paste: ReturnType<typeof buildClipClipboardPaste>) { return paste.operations.map(operation => { if (operation.kind !== 'clip.add' || operation.clip.kind !== 'midi') throw new Error('Expected full MIDI insertion.'); return { ...operation, clip: operation.clip }; }); }
function children(clip: MidiClip) { return [...clip.noteOrder.map(id => clip.notes[id]), ...clip.controlOrder.map(id => clip.controls[id]), ...clip.pitchBendOrder.map(id => clip.pitchBends[id])]; }
function assertCopied(h: ReturnType<typeof fixture>, project: AIMuseProject, ids: string[], tick: number, targetId: string) {
  const output = captureClipClipboard(project, ids);
  expect(output.clips.map(row => ({ ...row, trackId: 'mapped' }))).toEqual(h.phrase.clips.map(row => ({ ...row, trackId: 'mapped' })));
  expect(ids.map(id => project.clips[id].startTick)).toEqual([tick + 720, tick]);
  const originalIds = [h.early.id, h.late.id, ...children(h.source.clips[h.early.id] as MidiClip).map(row => row.id)];
  const all = ids.flatMap(id => { const clip = project.clips[id] as MidiClip; expect(clip.trackId).toBe(targetId); return [clip, ...children(clip)]; });
  expect(new Set(all.map(row => row.id)).size).toBe(all.length);
  for (const row of all) { expect(originalIds).not.toContain(row.id); expect(row.revision).toBe(0); expect(row.createdBy).toBe(HUMAN_ACTOR.id); expect(row.updatedBy).toBe(HUMAN_ACTOR.id); }
  expect(project.devices).toEqual(h.destination.devices); expect(project.assets).toEqual(h.destination.assets); expect(project.clips[h.keep.id]).toEqual(h.destination.clips[h.keep.id]);
}

function service() {
  const h = fixture(), audio = { on: vi.fn(), snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }, journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }, trace = { append: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: 'unused-no-files', audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]> };
  state.projects.set(h.destination.id, h.destination); state.operationIds.set(h.destination.id, new Map()); state.changes.set(h.destination.id, []);
  const s = { h, audio, journal, trace, projects, state }; active = s; return s;
}
function historyClips(project: AIMuseProject, ids: string[]) { return Object.fromEntries(Object.entries(project.clips).map(([id, clip]) => [id, ids.includes(id) ? { ...clip, revision: 0, updatedAt: '', updatedBy: '' } : clip])); }
function historyTracks(project: AIMuseProject, targetId: string) { return { ...project.tracks, [targetId]: { ...project.tracks[targetId], revision: 0, updatedAt: '', updatedBy: '' } }; }
function unchanged(s: ReturnType<typeof service>, before: AIMuseProject) {
  expect(s.projects.getProject(before.id)).toEqual(before); expect(s.state.operationIds.get(before.id)?.size).toBe(0); expect(s.audio.prepareProject).not.toHaveBeenCalled(); expect(s.journal.appendTransaction).not.toHaveBeenCalled(); expect(s.trace.append).not.toHaveBeenCalled();
}
check('Main foreign MIDI insertion and repeated ordinary Undo Redo retain exact data and IDs', async () => {
  const s = service(), h = s.h, source = structuredClone(h.source), paste = buildClipClipboardPaste(h.destination, h.phrase, 7000, h.target.id), edit = transaction(h.destination, 'Paste foreign clips', paste.operations);
  observations.push({ paste, edit }); expect(await s.projects.apply(edit, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  const saved = structuredClone(s.projects.getProject(h.destination.id)!); assertCopied(h, saved, paste.clipIds, 7000, h.target.id);
  for (let n = 0; n < 3; n++) {
    expect(await s.projects.undo(h.destination.id)).toMatchObject({ status: 'committed' }); const undone = s.projects.getProject(h.destination.id)!; expect(undone.clips).toEqual(h.destination.clips); expect(historyTracks(undone, h.target.id)).toEqual(historyTracks(h.destination, h.target.id)); expect(undone.tracks[h.target.id].revision).toBeGreaterThan(saved.tracks[h.target.id].revision);
    expect(await s.projects.redo(h.destination.id)).toMatchObject({ status: 'committed' }); const redone = s.projects.getProject(h.destination.id)!; expect(historyClips(redone, paste.clipIds)).toEqual(historyClips(saved, paste.clipIds)); for (const id of paste.clipIds) expect(redone.clips[id].revision).toBeGreaterThan(saved.clips[id].revision); expect(historyTracks(redone, h.target.id)).toEqual(historyTracks(saved, h.target.id)); expect(redone.tracks[h.target.id].revision).toBeGreaterThan(undone.tracks[h.target.id].revision); expect(redone.devices).toEqual(h.destination.devices); expect(redone.assets).toEqual(h.destination.assets);
  }
  expect(h.source).toEqual(source); expect(s.journal.appendTransaction).toHaveBeenCalledTimes(1); expect(s.journal.appendSnapshot).toHaveBeenCalledTimes(6);
});
check('Main foreign MIDI stale revision birth kind and missing target refuse the complete group before effects', async () => {
  for (const fault of ['revision', 'creator', 'birth', 'kind', 'missing']) {
    const s = service(), h = s.h, paste = buildClipClipboardPaste(h.destination, h.phrase, 0, h.target.id), edit = transaction(h.destination, 'Stale foreign clips', paste.operations);
    const current = structuredClone(h.destination), target = current.tracks[h.target.id]; s.state.projects.set(current.id, current);
    if (fault === 'revision') target.revision++; else if (fault === 'creator') target.createdBy = 'replacement'; else if (fault === 'birth') target.createdAt = '2000-01-01T00:00:00.000Z'; else if (fault === 'kind') target.kind = 'audio'; else delete current.tracks[h.target.id];
    const before = structuredClone(current), response = await s.projects.apply(edit, HUMAN_ACTOR); observations.push({ fault, paste, response }); expect(response).toMatchObject({ status: 'conflict' }); unchanged(s, before);
  }
});
check('Main foreign MIDI competing final clip ID rejects earlier members without history or effects', async () => {
  const s = service(), h = s.h, paste = buildClipClipboardPaste(h.destination, h.phrase, 0, h.target.id), clips = added(paste), id = clips[1].clip.id;
  const current = structuredClone(h.destination); current.clips[id] = { ...structuredClone(h.keep), id }; current.tracks[h.target.id].clipIds.push(id); s.state.projects.set(current.id, current);
  const before = structuredClone(current), response = await s.projects.apply(transaction(h.destination, 'Competing copy', paste.operations), HUMAN_ACTOR); observations.push({ paste, response });
  expect(response).toMatchObject({ status: 'conflict' }); unchanged(s, before); expect(s.projects.getProject(h.destination.id)!.clips[clips[0].clip.id]).toBeUndefined();
});
check('Main foreign MIDI journal failure aborts preparation without installing a partial group', async () => {
  const s = service(), h = s.h, paste = buildClipClipboardPaste(h.destination, h.phrase, 0, h.target.id), before = structuredClone(h.destination);
  s.journal.appendTransaction.mockRejectedValueOnce(new Error('Owned journal failure'));
  const response = await s.projects.apply(transaction(h.destination, 'Uncertain copy', paste.operations), HUMAN_ACTOR); observations.push({ paste, response });
  expect(response).toMatchObject({ status: 'engine-error' }); expect(s.projects.getProject(h.destination.id)).toEqual(before); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.audio.commitPreparedProject).not.toHaveBeenCalled(); expect(await s.projects.undo(h.destination.id)).toMatchObject({ status: 'conflict' });
});
check('Main foreign MIDI uses authenticated human attribution and permits unchanged maximum target revision', async () => {
  const s = service(), h = s.h, current = structuredClone(h.destination); current.tracks[h.target.id].revision = Number.MAX_SAFE_INTEGER; s.state.projects.set(current.id, current);
  const paste = buildClipClipboardPaste(current, h.phrase, 0, h.target.id); for (const row of added(paste)) { row.clip.createdBy = 'untrusted-source'; for (const child of children(row.clip)) child.createdBy = 'untrusted-source'; }
  const response = await s.projects.apply(transaction(current, 'Human copies', paste.operations), HUMAN_ACTOR); observations.push({ paste, response }); expect(response).toMatchObject({ status: 'committed' });
  const next = s.projects.getProject(h.destination.id)!; assertCopied(h, next, paste.clipIds, 0, h.target.id); expect(next.tracks[h.target.id].revision).toBe(Number.MAX_SAFE_INTEGER);
});
