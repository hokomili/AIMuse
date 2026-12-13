import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, ProjectTransactionSchema, type AudioClip, type MidiClip } from '@aimuse/core';
import { CLIP_CLIPBOARD_MAX_CLIPS, CLIP_CLIPBOARD_MAX_EVENTS, CLIP_CLIPBOARD_MAX_TEXT, parseClipClipboard, serializeClipClipboard, validateClipClipboard, type ClipClipboardContent } from '../../src/common/clip-clipboard';
import { captureClipClipboard, buildClipClipboardPaste } from '../../src/renderer/clip-clipboard-edits';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const base = createProject('song'); const track = createTrack('audio', 'Copied audio', '#f00'); const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 16428, storage: 'embedded' as const, sampleRate: 44100, channels: 2, durationSamples: 4096, source: 'import' as const, externalPath: '/private/source-only.wav' };
  const midi = makeMidiClip(base.trackOrder[0], 480); midi.durationTicks = 960; midi.loopEnabled = true; midi.loopLengthTicks = 480; midi.muted = true; midi.gainDb = -3.75; midi.fadeIn = { durationTicks: 200, curve: 'equal-power' }; midi.fadeOut = { durationTicks: 70, curve: 's-curve' };
  const notes = [0, 1].map(index => ({ ...entityBase('note'), startTick: 1024, durationTicks: 91, pitch: 60 + index, velocity: 0.37, releaseVelocity: 0.42, channel: 7, probability: 0.63 })); midi.notes = Object.fromEntries(notes.map(note => [note.id, note])); midi.noteOrder = notes.map(note => note.id).reverse();
  const controls = [0.7, 0.2].map(value => ({ ...entityBase('control'), tick: 1100, controller: 64, value, channel: 3 })); midi.controls = Object.fromEntries(controls.map(event => [event.id, event])); midi.controlOrder = controls.map(event => event.id).reverse();
  const bends = [-1, 0.3].map(value => ({ ...entityBase('bend'), tick: 1300, value, channel: 3 })); midi.pitchBends = Object.fromEntries(bends.map(event => [event.id, event])); midi.pitchBendOrder = bends.map(event => event.id).reverse();
  const late = makeMidiClip(base.trackOrder[0], 1200); late.durationTicks = 240; late.name = 'Saved first'; late.loopEnabled = true; delete late.loopLengthTicks;
  const audio: AudioClip = { ...entityBase('clip'), kind: 'audio', trackId: track.id, assetId: asset.id, name: 'Copied waveform', color: '#abc', startTick: 2400, durationTicks: 1440, muted: false, gainDb: -7.5, fadeIn: { durationTicks: 90, curve: 'linear' }, fadeOut: { durationTicks: 80, curve: 'equal-power' }, loopEnabled: true, loopLengthTicks: 720, sourceStartSample: 17, sourceDurationSamples: 200, transposeSemitones: -2.5, stretchMode: 'repitch', reverse: true, warpMarkers: [{ ...entityBase('warp'), sourceSample: 90, projectTick: 300 }, { ...entityBase('warp'), sourceSample: 20, projectTick: 100 }] };
  const project = applyProjectTransaction(base, transaction(base, 'Clipboard fixture', [{ kind: 'track.add', track }, { kind: 'asset.add', asset }, { kind: 'clip.add', clip: late }, { kind: 'clip.add', clip: midi }, { kind: 'clip.add', clip: audio }])).project;
  const ids = [midi.id, audio.id, late.id]; const phrase = captureClipClipboard(project, ids); return { project, midi, late, audio, track, asset, ids, phrase };
}
const midiContent = (h: ReturnType<typeof fixture>) => h.phrase.clips[1] as Extract<ClipClipboardContent, { kind: 'midi' }>;

// The payload intentionally carries source-project/reference identities, never original clip/event IDs or authority.
describe('complete arrangement clip content snapshots', () => {
  it('round-trips full mixed clip-local values, saved tie order and a detached relative origin', () => {
    const h = fixture(); const text = serializeClipClipboard(h.phrase); const result = parseClipClipboard(text); expect(result).toEqual(h.phrase);
    expect(result.clips.map(clip => [clip.name, clip.startTick, clip.trackId])).toEqual([[h.late.name, 720, h.late.trackId], [h.midi.name, 0, h.midi.trackId], [h.audio.name, 1920, h.audio.trackId]]);
    const midi = result.clips[1] as Extract<ClipClipboardContent, { kind: 'midi' }>; expect(midi.notes.map(note => note.pitch)).toEqual([61, 60]); expect(midi.notes[0]).toMatchObject({ startTick: 1024, durationTicks: 91, velocity: 0.37, releaseVelocity: 0.42, channel: 7, probability: 0.63 }); expect(midi.controls.map(event => event.value)).toEqual([0.2, 0.7]); expect(midi.pitchBends.map(event => event.value)).toEqual([0.3, -1]); expect(midi.loopLengthTicks).toBe(480); expect(result.clips[0]).not.toHaveProperty('loopLengthTicks');
    expect(result.clips[2]).toMatchObject({ sourceStartSample: 17, sourceDurationSamples: 200, transposeSemitones: -2.5, reverse: true, stretchMode: 'repitch', loopLengthTicks: 720, warpMarkers: [{ sourceSample: 90, projectTick: 300 }, { sourceSample: 20, projectTick: 100 }] });
    midi.fadeIn.durationTicks = 0; midi.notes[0].pitch = 1; expect(midiContent(h).fadeIn.durationTicks).toBe(200); expect(midiContent(h).notes[0].pitch).toBe(61); expect(h.project.clips[h.midi.id].fadeIn.durationTicks).toBe(200);
  });

  it('carries only explicit same-project reference identity and no file, original child or session authority', () => {
    const h = fixture(); const text = serializeClipClipboard(h.phrase); expect(h.phrase.projectId).toBe(h.project.id); expect(h.phrase.assets[0]).toMatchObject({ id: h.asset.id, sha256: h.asset.sha256, durationSamples: 4096 });
    for (const forbidden of ['externalPath', '/private/source-only.wav', 'storage', 'sessionGrant', 'revision', h.midi.id, h.audio.id, ...h.midi.noteOrder, ...h.midi.controlOrder, ...h.midi.pitchBendOrder, ...h.audio.warpMarkers.map(marker => marker.id)]) expect(text).not.toContain(forbidden);
  });

  it.each(['missing', 'duplicate', 'membership', 'events', 'take lane', 'unsupported field'] as const)('rejects the whole selection for %s without a surviving subset', fault => {
    const h = fixture(); const project = structuredClone(h.project); const ids = [...h.ids];
    if (fault === 'missing') delete project.clips[h.audio.id]; else if (fault === 'duplicate') ids.push(h.midi.id); else if (fault === 'membership') project.tracks[h.audio.trackId].clipIds = []; else if (fault === 'events') (project.clips[h.midi.id] as MidiClip).noteOrder.pop(); else if (fault === 'take lane') project.clips[h.audio.id].takeLaneId = 'unsupported-take'; else Object.assign(project.clips[h.audio.id], { externalRelationship: 'unsupported' });
    const before = structuredClone(project); expect(() => captureClipClipboard(project, ids)).toThrow(); expect(project).toEqual(before);
  });

  it('rejects unsafe original absolute timing before rebasing it into a safe-looking origin', () => {
    const h = fixture(); const project = structuredClone(h.project); project.clips[h.midi.id].startTick = Number.MAX_SAFE_INTEGER; expect(() => captureClipClipboard(project, [h.midi.id])).toThrow(/timing/i);
  });

  it('preserves hidden/collapsed/muted members and rejects oversized source events before content construction', () => {
    const h = fixture(); const project = structuredClone(h.project); project.tracks[h.midi.trackId].collapsed = true; expect(captureClipClipboard(project, h.ids)).toEqual(h.phrase);
    (project.clips[h.midi.id] as MidiClip).noteOrder = Array(CLIP_CLIPBOARD_MAX_EVENTS + 1).fill(h.midi.noteOrder[0]); expect(() => captureClipClipboard(project, h.ids)).toThrow(/16,384/);
  });
});

describe('bounded and strict arrangement clipboard admission', () => {
  it.each([{ version: 2 }, { ppq: 480 }, { format: 'other' }, { projectId: '' }, { sessionGrant: 'secret' }, { clips: [] }, { clips: [null] }])('rejects invalid headers and unsupported authority %j', changes => {
    const h = fixture(); expect(() => validateClipClipboard({ ...h.phrase, ...changes })).toThrow();
  });

  it.each([{ id: 'original-clip' }, { takeLaneId: 'lane' }, { startTick: -1 }, { durationTicks: 0 }, { gainDb: Infinity }, { loopLengthTicks: 0 }, { loopEnabled: 'yes' }])('rejects malformed or nonlocal clip fields %j', changes => {
    const h = fixture(); const value = structuredClone(h.phrase); Object.assign(value.clips[1], changes); expect(() => validateClipClipboard(value)).toThrow();
  });

  it.each(['missing track', 'duplicate track', 'unused track', 'incompatible track', 'missing asset', 'duplicate asset', 'asset path', 'relative origin', 'unsafe source', 'unsafe note', 'foreign event'] as const)('rejects a complete phrase with %s', fault => {
    const h = fixture(); const value = structuredClone(h.phrase);
    if (fault === 'missing track') value.tracks.pop(); else if (fault === 'duplicate track') value.tracks.push(value.tracks[0]); else if (fault === 'unused track') value.tracks.push({ ...value.tracks[0], id: 'unused' }); else if (fault === 'incompatible track') value.tracks[0].kind = 'audio'; else if (fault === 'missing asset') value.assets = []; else if (fault === 'duplicate asset') value.assets.push(value.assets[0]); else if (fault === 'asset path') Object.assign(value.assets[0], { externalPath: '/secret' }); else if (fault === 'relative origin') value.clips.forEach(clip => clip.startTick++); else if (fault === 'unsafe source') { const audio = value.clips[2] as Extract<ClipClipboardContent, { kind: 'audio' }>; audio.sourceStartSample = Number.MAX_SAFE_INTEGER; } else if (fault === 'unsafe note') (value.clips[1] as Extract<ClipClipboardContent, { kind: 'midi' }>).notes[0].startTick = Number.MAX_SAFE_INTEGER; else Object.assign((value.clips[1] as Extract<ClipClipboardContent, { kind: 'midi' }>).notes[0], { id: 'original-note' });
    expect(() => validateClipClipboard(value)).toThrow();
  });

  it('admits exact maximum member and aggregate-event bounds and rejects one extra event across clip types', () => {
    const h = fixture(); const midi = { ...midiContent(h), startTick: 0, notes: [], controls: [], pitchBends: [] };
    const members = { ...h.phrase, tracks: [h.phrase.tracks[0]], assets: [], clips: Array.from({ length: CLIP_CLIPBOARD_MAX_CLIPS }, () => midi) }; expect(validateClipClipboard(members).clips).toHaveLength(CLIP_CLIPBOARD_MAX_CLIPS); expect(() => validateClipClipboard({ ...members, clips: [...members.clips, midi] })).toThrow();
    const event = { startTick: Number.MAX_SAFE_INTEGER - 1, durationTicks: 1, pitch: 127, velocity: 0, releaseVelocity: 1, channel: 15, probability: 0 }; const max = { ...members, clips: [{ ...midi, notes: Array.from({ length: CLIP_CLIPBOARD_MAX_EVENTS }, () => event) }] }; expect(parseClipClipboard(serializeClipClipboard(max)).clips).toHaveLength(1);
    const mixed = structuredClone(h.phrase); (mixed.clips[1] as Extract<ClipClipboardContent, { kind: 'midi' }>).notes = Array(CLIP_CLIPBOARD_MAX_EVENTS).fill(event); expect(() => validateClipClipboard(mixed)).toThrow(/16,384/);
  });

  it('rejects absent, malformed, foreign and oversized clipboard text without echoing it', () => {
    for (const text of [undefined, '', '{', 'PRIVATE CLIPBOARD', 'x'.repeat(CLIP_CLIPBOARD_MAX_TEXT + 1)]) expect(() => parseClipClipboard(text)).toThrow(/Clipboard/);
    expect(() => parseClipClipboard('PRIVATE CLIPBOARD')).not.toThrow('PRIVATE CLIPBOARD');
  });
});

describe('guarded fresh same-project insertion construction', () => {
  it('pastes the snapshot after real Cut removes every original, with fresh clip/event IDs and explicit timing', () => {
    const h = fixture(); const cut = applyProjectTransaction(h.project, transaction(h.project, 'Remove copied originals', h.ids.map(clipId => ({ kind: 'clip.delete', clipId, expectedRevision: h.project.clips[clipId].revision })))).project; expect(cut.clips).toEqual({});
    const paste = buildClipClipboardPaste(cut, h.phrase, 7000); expect(paste.operations).toHaveLength(3); expect(paste.clipIds.some(id => h.ids.includes(id))).toBe(false); expect(paste).toMatchObject({ startTick: 7000, endTick: 10360, trackIds: [h.midi.trackId, h.audio.trackId] });
    const next = applyProjectTransaction(cut, ProjectTransactionSchema.parse(transaction(cut, 'Paste snapshot', paste.operations))).project;
    expect(next.tracks[h.midi.trackId].clipIds).toEqual(paste.clipIds.slice(0, 2)); expect(next.clips[paste.clipIds[1]]).toMatchObject({ startTick: 7000, durationTicks: 960, loopLengthTicks: 480, muted: true, gainDb: -3.75 });
    const midi = next.clips[paste.clipIds[1]] as MidiClip; expect(midi.noteOrder.map(id => midi.notes[id].pitch)).toEqual([61, 60]); expect(midi.noteOrder.some(id => h.midi.noteOrder.includes(id))).toBe(false); expect(midi.controlOrder.some(id => h.midi.controlOrder.includes(id))).toBe(false); expect(midi.pitchBendOrder.some(id => h.midi.pitchBendOrder.includes(id))).toBe(false);
    const audio = next.clips[paste.clipIds[2]] as AudioClip; expect(audio).toMatchObject({ startTick: 8920, sourceStartSample: 17, sourceDurationSamples: 200, reverse: true, transposeSemitones: -2.5 }); expect(audio.warpMarkers.some(marker => h.audio.warpMarkers.some(source => source.id === marker.id))).toBe(false); for (const marker of audio.warpMarkers) expect(marker.createdBy).toBe(HUMAN_ACTOR.id);
    expect(cut.clips).toEqual({}); expect(h.phrase).toEqual(captureClipClipboard(h.project, h.ids));
  });

  it('uses saved Copy content after source edits and accepts fresh reference revisions without replacing copied settings', () => {
    const h = fixture(); const peer = applyProjectTransaction(h.project, transaction(h.project, 'Independent current metadata', [{ kind: 'track.update', trackId: h.midi.trackId, changes: { name: 'Renamed target' } }, { kind: 'clip.update', clipId: h.midi.id, changes: { muted: false, loopLengthTicks: 240 } }])).project;
    const current = structuredClone(peer); current.assets[h.asset.id].revision++; const paste = buildClipClipboardPaste(current, h.phrase, 0); const second = paste.operations[1] as Extract<typeof paste.operations[number], { kind: 'clip.add' }>;
    expect(second.expectedTrackReference?.revision).toBe(current.tracks[h.midi.trackId].revision); expect(second.clip).toMatchObject({ muted: true, loopLengthTicks: 480 }); const audio = paste.operations[2] as Extract<typeof paste.operations[number], { kind: 'clip.add' }>; expect(audio.expectedAssetReference?.revision).toBe(current.assets[h.asset.id].revision);
    expect(applyProjectTransaction(current, transaction(current, 'Current reference insertion', paste.operations)).project.clips[second.clip.id]).toMatchObject({ muted: true, loopLengthTicks: 480 });
  });

  it.each(['foreign project', 'missing track', 'replaced track', 'missing source', 'replaced source', 'changed descriptor'] as const)('rejects %s before constructing any insertion subset', fault => {
    const h = fixture(); const project = structuredClone(h.project); if (fault === 'foreign project') project.id = 'foreign'; else if (fault === 'missing track') delete project.tracks[h.audio.trackId]; else if (fault === 'replaced track') project.tracks[h.audio.trackId].createdBy = 'replacement'; else if (fault === 'missing source') delete project.assets[h.asset.id]; else if (fault === 'replaced source') project.assets[h.asset.id].sha256 = 'd'.repeat(64); else project.assets[h.asset.id].channels = 1;
    const before = structuredClone(project); expect(() => buildClipClipboardPaste(project, h.phrase, 0)).toThrow(); expect(project).toEqual(before);
  });

  it.each([-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER - 1])('rejects unsafe explicit destination %s for the entire group', tick => { const h = fixture(); expect(() => buildClipClipboardPaste(h.project, h.phrase, tick)).toThrow(/Paste tick/); });

  it('makes a new set of identities on each Paste and rejects changed later references at canonical dispatch atomically', () => {
    const h = fixture(); const first = buildClipClipboardPaste(h.project, h.phrase, 0); const second = buildClipClipboardPaste(h.project, h.phrase, 0); expect(first.clipIds.some(id => second.clipIds.includes(id))).toBe(false);
    const peer = applyProjectTransaction(h.project, transaction(h.project, 'Later target edit', [{ kind: 'track.update', trackId: h.audio.trackId, changes: { name: 'Changed while waiting' } }])).project; const before = structuredClone(peer);
    expect(() => applyProjectTransaction(peer, transaction(peer, 'Reject stale Paste', first.operations))).toThrow(/revision/i); expect(peer).toEqual(before); expect(first.clipIds.every(id => !peer.clips[id])).toBe(true);
  });

  it('undoes and repeats Redo as one group while preserving an independent later title', () => {
    const h = fixture(); const paste = buildClipClipboardPaste(h.project, h.phrase, 0); const inserted = applyProjectTransaction(h.project, transaction(h.project, 'Paste group', paste.operations)); let current = applyProjectTransaction(inserted.project, transaction(inserted.project, 'Independent', [{ kind: 'project.rename', name: 'Retained title' }])).project;
    for (let cycle = 0; cycle < 3; cycle++) {
      current = applyHistoryPatches(current, inserted.inversePatches, HUMAN_ACTOR, 'Undo Paste', 'undo', inserted.patches); expect(paste.clipIds.every(id => !current.clips[id])).toBe(true); expect(current.tracks[h.midi.trackId].clipIds).toEqual(h.project.tracks[h.midi.trackId].clipIds); expect(current.name).toBe('Retained title');
      current = applyHistoryPatches(current, inserted.patches, HUMAN_ACTOR, 'Redo Paste', 'redo', inserted.inversePatches); expect(paste.clipIds.every(id => current.clips[id])).toBe(true); expect(current.name).toBe('Retained title');
    }
  });
});
