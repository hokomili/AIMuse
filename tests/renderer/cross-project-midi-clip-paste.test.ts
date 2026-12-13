import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { buildClipClipboardPaste, captureClipClipboard, clipClipboardNeedsTrackChoice, clipClipboardPasteReferencesCurrent, placeClipClipboardPaste } from '../../src/renderer/clip-clipboard-edits';
import { CLIP_CLIPBOARD_MAX_CLIPS, CLIP_CLIPBOARD_MAX_EVENTS, parseClipClipboard, serializeClipClipboard } from '../../src/common/clip-clipboard';
import { makeBuiltinDevice, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

const root = process.env.AIMUSE_CROSS_PROJECT_MIDI_CLIP_PASTE_ROOT;
if (!root) throw new Error('Explicit owned cross-project producer root required.');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const declared: { title: string; profile: string }[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
let observations: unknown[] = [];
function check(title: string, body: () => void) {
  const path = join(root!, 'profiles', 'producer-' + hash(title).slice(0, 24) + '.json'); declared.push({ title, profile: path });
  it(title, async () => {
    observations = []; let error: string | undefined;
    try { body(); } catch (cause) { error = String(cause); throw cause; }
    finally { await mkdir(join(root!, 'profiles'), { recursive: true }); const data = JSON.stringify({ title, error, observations, qualification: 'Pure strict clipboard/planner and actual Core only. No native/OS clipboard/file media/build/formal.' }, null, 2) + '\n'; await writeFile(path, data, { flag: 'wx' }); files.push({ path, bytes: Buffer.byteLength(data), sha256: hash(data) }); }
  });
}
afterAll(async () => { await writeFile(join(root!, 'producer-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });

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

check('foreign MIDI preserves complete clip values event ties and optional loop presence', () => {
  const h = fixture(), before = structuredClone(h.source), destination = structuredClone(h.destination);
  const paste = buildClipClipboardPaste(h.destination, h.phrase, 7000, h.target.id), next = applyProjectTransaction(h.destination, transaction(h.destination, 'Paste foreign MIDI', paste.operations)).project;
  observations.push({ paste, next }); assertCopied(h, next, paste.clipIds, 7000, h.target.id);
  expect(paste.trackIds).toEqual([h.target.id]); expect(paste.endTick).toBe(7960); expect(h.source).toEqual(before); expect(h.destination).toEqual(destination); expect(h.phrase).toEqual(captureClipClipboard(h.source, [h.early.id, h.late.id]));
});
check('foreign source track ID collision never supplies implicit destination authority', () => {
  const h = fixture(); expect(clipClipboardNeedsTrackChoice(h.destination.id, h.phrase)).toBe(true);
  expect(() => buildClipClipboardPaste(h.destination, h.phrase, 0)).toThrow(/Choose/);
  const paste = buildClipClipboardPaste(h.destination, h.phrase, 0, h.collision.id); observations.push({ paste });
  for (const operation of added(paste)) expect(operation.expectedTrackReference).toEqual({ revision: h.collision.revision, kind: h.collision.kind, createdAt: h.collision.createdAt, createdBy: h.collision.createdBy });
  expect(h.phrase.tracks[0].kind).toBe('instrument'); expect(h.collision.kind).toBe('midi'); expect(added(paste).every(row => row.clip.trackId === h.collision.id)).toBe(true);
});
check('foreign MIDI rejects incomplete invalid and incompatible destination identities atomically', () => {
  const h = fixture();
  for (const fault of ['missing', 'audio', 'alias', 'negative', 'fraction', 'birth', 'creator']) {
    const project = structuredClone(h.destination); let id = h.target.id;
    if (fault === 'missing') id = 'missing'; else if (fault === 'audio') id = h.audio.id; else if (fault === 'alias') project.tracks[id].id = 'different'; else if (fault === 'negative') project.tracks[id].revision = -1; else if (fault === 'fraction') project.tracks[id].revision = 0.5; else if (fault === 'birth') project.tracks[id].createdAt = ''; else project.tracks[id].createdBy = '';
    const before = structuredClone(project); expect(() => buildClipClipboardPaste(project, h.phrase, 0, id)).toThrow(); expect(project).toEqual(before);
  }
});
check('foreign MIDI refuses multitrack audio and unknown clip relationships without subsets', () => {
  const h = fixture(), other = makeMidiClip(h.source.trackOrder[0], 5000), second = createTrack('midi', 'Second source', '#abc'); other.trackId = second.id;
  const multi = applyProjectTransaction(h.source, transaction(h.source, 'Extra source', [{ kind: 'track.add', track: second }, { kind: 'clip.add', clip: other }])).project;
  expect(() => buildClipClipboardPaste(h.destination, captureClipClipboard(multi, [h.early.id, other.id]), 0, h.target.id)).toThrow(/one source/);
  const unknown = structuredClone(h.phrase); Object.assign(unknown.clips[0], { takeLaneId: 'unsupported' }); expect(() => buildClipClipboardPaste(h.destination, unknown, 0, h.target.id)).toThrow();
  const audio = { ...h.phrase, tracks: [{ ...h.phrase.tracks[0], kind: 'audio' }], assets: [{ ...entityBase('asset'), kind: 'audio', sha256: 'a'.repeat(64), byteLength: 100 }], clips: [] };
  // A valid strict audio payload exercises the cross-project kind refusal rather than a schema failure.
  const asset = { id: 'foreign-audio', kind: 'audio', createdAt: '2020-01-01T00:00:00.000Z', createdBy: 'source', sha256: 'a'.repeat(64), byteLength: 100 };
  const base = Object.fromEntries(Object.entries(h.phrase.clips[0]).filter(([key]) => !['notes', 'controls', 'pitchBends'].includes(key)));
  const value = parseClipClipboard(JSON.stringify({ ...audio, assets: [asset], clips: [{ ...base, startTick: 0, kind: 'audio', assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 1, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] }] }));
  expect(() => buildClipClipboardPaste(h.destination, value, 0, h.target.id)).toThrow(/one source/);
});
check('foreign MIDI retains strict maximum clip event and complete safe destination bounds', () => {
  const h = fixture(), content = structuredClone(h.phrase.clips[1]) as Extract<typeof h.phrase.clips[number], { kind: 'midi' }>; content.startTick = 0;
  const members = { ...h.phrase, clips: Array.from({ length: CLIP_CLIPBOARD_MAX_CLIPS }, () => ({ ...content, notes: [], controls: [], pitchBends: [] })) };
  expect(buildClipClipboardPaste(h.destination, members, 0, h.target.id).clipIds).toHaveLength(128);
  expect(() => buildClipClipboardPaste(h.destination, { ...members, clips: [...members.clips, content] }, 0, h.target.id)).toThrow();
  const events = { ...h.phrase, clips: [{ ...content, notes: Array.from({ length: CLIP_CLIPBOARD_MAX_EVENTS }, () => content.notes[0]), controls: [], pitchBends: [] }] };
  expect(buildClipClipboardPaste(h.destination, parseClipClipboard(serializeClipClipboard(events)), 0, h.target.id).operations).toHaveLength(1);
  expect(() => buildClipClipboardPaste(h.destination, { ...events, clips: [{ ...events.clips[0], controls: [content.controls[0]] }] }, 0, h.target.id)).toThrow();
  for (const tick of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER - 959]) expect(() => buildClipClipboardPaste(h.destination, h.phrase, tick, h.target.id)).toThrow(/tick/);
  expect(buildClipClipboardPaste(h.destination, h.phrase, Number.MAX_SAFE_INTEGER - 960, h.target.id).endTick).toBe(Number.MAX_SAFE_INTEGER);
});
check('foreign MIDI placement preserves one captured identity set and current target guards', () => {
  const h = fixture(), template = buildClipClipboardPaste(h.destination, h.phrase, 0, h.target.id), first = placeClipClipboardPaste(template, 7000), second = placeClipClipboardPaste(template, 8000), fresh = buildClipClipboardPaste(h.destination, h.phrase, 0, h.target.id);
  observations.push({ template, first, second, fresh });
  expect(first.clipIds).toEqual(second.clipIds); expect(first.clipIds.some(id => fresh.clipIds.includes(id))).toBe(false);
  expect(added(first).map(row => row.expectedTrackReference)).toEqual(added(second).map(row => row.expectedTrackReference));
  expect(clipClipboardPasteReferencesCurrent(h.destination, first)).toBe(true);
  const changed = structuredClone(h.destination); changed.tracks[h.target.id].createdBy = 'replacement'; expect(clipClipboardPasteReferencesCurrent(changed, first)).toBe(false); expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale', first.operations))).toThrow();
});
check('same project default Paste preserves original mapping and rejects explicit retargeting', () => {
  const h = fixture(); expect(clipClipboardNeedsTrackChoice(h.source.id, h.phrase)).toBe(false);
  const paste = buildClipClipboardPaste(h.source, h.phrase, 7000); expect(paste.trackIds).toEqual([h.early.trackId]); expect(added(paste).every(row => row.clip.trackId === h.early.trackId)).toBe(true);
  expect(() => buildClipClipboardPaste(h.source, h.phrase, 0, h.early.trackId)).toThrow(/original tracks/);
  const next = applyProjectTransaction(h.source, transaction(h.source, 'Same project', paste.operations)).project; expect(next.tracks[h.early.trackId].clipIds).toEqual([...h.source.tracks[h.early.trackId].clipIds, ...paste.clipIds]);
});
check('foreign copied snapshot and original events remain detached after target edits', () => {
  const h = fixture(), phrase = parseClipClipboard(serializeClipClipboard(h.phrase)), before = structuredClone(phrase);
  const paste = buildClipClipboardPaste(h.destination, phrase, 0, h.target.id); const rows = added(paste); rows[1].clip.notes[rows[1].clip.noteOrder[0]].pitch = 1; rows[1].clip.fadeIn.durationTicks = 1;
  expect(phrase).toEqual(before); expect(h.source.clips[h.early.id]).toMatchObject({ fadeIn: { durationTicks: 200 } });
  const take = structuredClone(h.source); take.clips[h.early.id].takeLaneId = 'unsupported'; expect(() => captureClipClipboard(take, [h.early.id, h.late.id])).toThrow(/Take-lane/);
});
