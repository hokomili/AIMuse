import { describe, expect, it } from 'vitest';
import * as core from '@aimuse/core';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, validateProject, validateProjectIntegrity, validateTransaction, type AudioClip, type CompSegment, type MediaAsset, type TakeLane } from '@aimuse/core';
import { transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = createTrack('audio', 'Audio comp', '#5fa9c5'); project.tracks[track.id] = track; project.trackOrder.push(track.id);
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Comp.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/comp.wav', sampleRate: 48000, channels: 2, durationSamples: 48000 };
  const otherAsset = { ...asset, ...entityBase('asset'), name: 'Other.wav' }; project.assets[asset.id] = asset; project.assets[otherAsset.id] = otherAsset;
  const clips: AudioClip[] = Array.from({ length: 4 }, (_, i) => ({ ...entityBase('clip'), kind: 'audio', trackId: track.id, name: 'Clip ' + i, color: track.color, startTick: 0, durationTicks: 1920, assetId: asset.id, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 48000, reverse: false, transposeSemitones: 0, stretchMode: 'repitch', warpMarkers: [] }));
  const lanes: TakeLane[] = [0, 1].map(i => ({ ...entityBase('take'), trackId: track.id, name: 'Lane ' + i, active: true, clipIds: i ? [clips[3].id] : [clips[1].id, clips[2].id] }));
  clips.slice(1).forEach((clip, i) => { clip.takeLaneId = lanes[i === 2 ? 1 : 0].id; });
  for (const clip of clips) { project.clips[clip.id] = clip; track.clipIds.push(clip.id); } for (const lane of lanes) project.takeLanes[lane.id] = lane;
  const segments: CompSegment[] = [[0, 480], [960, 1440]].map(([startTick, endTick], i) => ({ ...entityBase('comp'), trackId: track.id, takeLaneId: lanes[i].id, startTick, endTick }));
  for (const segment of segments) project.compSegments[segment.id] = segment;
  return { project, track, clips, lanes, segments, asset, otherAsset };
}
function edit(h: ReturnType<typeof fixture>, enabled: boolean, capture = core.captureAudioCompPlayback(h.project, h.track.id)) {
  return transaction(h.project, 'Set audio comp playback', [{ kind: 'track.update', trackId: h.track.id, expectedRevision: capture.track.revision, expectedAudioComp: capture, changes: { compPlaybackEnabled: enabled } }]);
}

describe('explicit audio comp canonical contracts', () => {
  it('admits an optional audio-only mode without materializing absent or false defaults', () => {
    const h = fixture(); expect(validateProject(h.project).tracks[h.track.id].compPlaybackEnabled).toBeUndefined(); h.track.compPlaybackEnabled = true;
    expect(validateProject(h.project).tracks[h.track.id].compPlaybackEnabled).toBe(true); h.track.compPlaybackEnabled = false; expect(validateProject(h.project).tracks[h.track.id].compPlaybackEnabled).toBe(false);
    expect(validateProject(h.project).tracks[h.project.trackOrder[0]].compPlaybackEnabled).toBeUndefined();
  });
  it('captures independent complete ordered structure and enables without changing flags, records, clips or media', () => {
    const h = fixture(), before = structuredClone(h.project), captured = core.captureAudioCompPlayback(h.project, h.track.id); const result = applyProjectTransaction(h.project, validateTransaction(edit(h, true, captured)));
    expect(result.project.tracks[h.track.id]).toMatchObject({ compPlaybackEnabled: true, revision: 1, createdAt: h.track.createdAt });
    expect(result.project.takeLanes).toEqual(before.takeLanes); expect(result.project.compSegments).toEqual(before.compSegments); expect(result.project.clips).toEqual(before.clips); expect(result.project.assets).toEqual(before.assets); expect(h.project).toEqual(before);
    captured.lanes[0].clipIds.push('changed capture'); expect(Object.values(h.project.takeLanes).every(lane => !lane.clipIds.includes('changed capture'))).toBe(true);
  });
  it('keeps old stored comp/mutation contracts and allows guarded disable after later overlap without repairing data', () => {
    const h = fixture(); const enabled = applyProjectTransaction(h.project, edit(h, true)).project; const segment = { ...h.segments[1], startTick: 240, endTick: 1000 };
    const overlapped = applyProjectTransaction(enabled, transaction(enabled, 'Old comp upsert', [{ kind: 'comp-segment.upsert', segment, expectedRevision: segment.revision }])).project;
    expect(() => validateProjectIntegrity(overlapped)).not.toThrow(); expect(() => core.audioCompPlaybackSegments(overlapped, h.track.id)).toThrow(/overlap/i);
    const capture = core.captureAudioCompPlayback(overlapped, h.track.id); const off = applyProjectTransaction(overlapped, transaction(overlapped, 'Disable invalid comp', [{ kind: 'track.update', trackId: h.track.id, expectedRevision: capture.track.revision, expectedAudioComp: capture, changes: { compPlaybackEnabled: false } }])).project;
    expect(off.tracks[h.track.id].compPlaybackEnabled).toBe(false); expect(off.compSegments).toEqual(overlapped.compSegments); expect(off.takeLanes).toEqual(overlapped.takeLanes); expect(off.clips).toEqual(overlapped.clips);
  });
  it('restores exact prior omission/value through attributed history and leaves unrelated tracks alone', () => {
    const h = fixture(), before = structuredClone(h.project), tx = edit(h, true); const result = applyProjectTransaction(h.project, tx);
    expect(result.project.tracks[h.track.id].updatedBy).toBe(tx.actor.id); const undo = applyHistoryPatches(result.project, result.inversePatches, tx.actor, 'Undo', 'undo', result.patches);
    expect(undo.tracks[h.track.id].compPlaybackEnabled).toBeUndefined(); expect(undo.takeLanes).toEqual(before.takeLanes); expect(undo.compSegments).toEqual(before.compSegments);
    const redo = applyHistoryPatches(undo, result.patches, tx.actor, 'Redo', 'redo', result.inversePatches); expect(redo.tracks[h.track.id].compPlaybackEnabled).toBe(true);
    expect(redo.tracks[h.project.trackOrder[0]]).toEqual(before.tracks[h.project.trackOrder[0]]);
  });
  it.each(['track revision', 'track creation', 'track clip order', 'segment add', 'segment remove', 'segment revision', 'segment creation', 'segment range', 'segment lane', 'lane add', 'lane revision', 'lane creation', 'lane member order', 'lane membership', 'lane active', 'clip revision', 'clip creation', 'clip source binding'] as const)('rejects a stale complete capture after %s without partial mutation', change => {
    const h = fixture(), tx = edit(h, true);
    if (change === 'track revision') h.track.revision++;
    if (change === 'track creation') h.track.createdAt = '2000-01-01T00:00:00.000Z';
    if (change === 'track clip order') h.track.clipIds.reverse();
    if (change === 'segment add') { const segment = { ...h.segments[1], ...entityBase('comp'), startTick: 1500, endTick: 1600 }; h.project.compSegments[segment.id] = segment; }
    if (change === 'segment remove') delete h.project.compSegments[h.segments[1].id];
    if (change === 'segment revision') h.segments[0].revision++;
    if (change === 'segment creation') h.segments[0].createdAt = '2000-01-01T00:00:00.000Z';
    if (change === 'segment range') h.segments[0].endTick = 479;
    if (change === 'segment lane') h.segments[0].takeLaneId = h.lanes[1].id;
    if (change === 'lane add') { const lane = { ...h.lanes[0], ...entityBase('take'), clipIds: [] }; h.project.takeLanes[lane.id] = lane; }
    if (change === 'lane revision') h.lanes[0].revision++;
    if (change === 'lane creation') h.lanes[0].createdAt = '2000-01-01T00:00:00.000Z';
    if (change === 'lane member order') h.lanes[0].clipIds.reverse();
    if (change === 'lane membership') {
      h.lanes[0].clipIds.push(h.clips[0].id);
      h.clips[0].takeLaneId = h.lanes[0].id;
    }
    if (change === 'lane active') h.lanes[0].active = false;
    if (change === 'clip revision') h.clips[1].revision++;
    if (change === 'clip creation') h.clips[1].createdAt = '2000-01-01T00:00:00.000Z';
    if (change === 'clip source binding') h.clips[1].assetId = h.otherAsset.id;
    const before = structuredClone(h.project); tx.operations.unshift({ kind: 'project.rename', name: 'Rollback stale mode' });
    expect(() => applyProjectTransaction(h.project, tx)).toThrow(/comp|revision|changed|capture/i); expect(h.project).toEqual(before);
    const retry = applyProjectTransaction(h.project, edit(h, true));
    expect(retry.project.tracks[h.track.id].compPlaybackEnabled).toBe(true);
    expect(retry.project.compSegments).toEqual(before.compSegments);
  });
  it('requires the captured subject and revision even for raw mode edits, while unrelated old updates stay valid', () => {
    const h = fixture(); const invalid = transaction(h.project, 'Unguarded', [{ kind: 'track.update', trackId: h.track.id, changes: { compPlaybackEnabled: true } }]); expect(() => applyProjectTransaction(h.project, invalid)).toThrow(/capture|comp/i);
    const tx = edit(h, true); delete (tx.operations[0] as { expectedRevision?: number }).expectedRevision; expect(() => applyProjectTransaction(h.project, tx)).toThrow(/capture|revision|comp/i);
    const undefinedMode = edit(h, false); Object.assign((undefinedMode.operations[0] as Extract<core.ProjectOperation, { kind: 'track.update' }>).changes, { compPlaybackEnabled: undefined }); expect(() => applyProjectTransaction(h.project, undefinedMode)).toThrow(/boolean|comp/i);
    expect(applyProjectTransaction(h.project, transaction(h.project, 'Old gain', [{ kind: 'track.update', trackId: h.track.id, changes: { gainDb: -3 } }])).project.tracks[h.track.id].gainDb).toBe(-3);
  });
  it('refuses overlap including the same lane and out-of-crop ranges, while allowing adjacency and an empty set', () => {
    const h = fixture(); h.segments[1].startTick = 479; expect(() => applyProjectTransaction(h.project, edit(h, true))).toThrow(/overlap/);
    h.segments[1].takeLaneId = h.lanes[0].id; expect(() => applyProjectTransaction(h.project, edit(h, true))).toThrow(/overlap/);
    h.segments[1].startTick = 480; expect(core.audioCompPlaybackSegments(h.project, h.track.id)).toHaveLength(2);
    h.project.compSegments = {}; expect(applyProjectTransaction(h.project, edit(h, true)).project.tracks[h.track.id].compPlaybackEnabled).toBe(true);
  });
  it.each(['instrument', 'midi', 'aux', 'folder', 'master'] as const)('rejects opt-in on unsupported %s tracks without changing legacy descriptors', kind => {
    const h = fixture(); h.track.kind = kind; const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit(h, true))).toThrow(/audio|comp/i); expect(h.project).toEqual(before);
    h.track.compPlaybackEnabled = true; expect(() => validateProject(h.project)).toThrow();
  });
  it('rejects a selected lane with MIDI content rather than claiming MIDI comping', () => {
    const h = fixture(); const clip = h.clips[1]; h.project.clips[clip.id] = { ...entityBase('clip'), id: clip.id, kind: 'midi', trackId: h.track.id, takeLaneId: h.lanes[0].id, name: 'MIDI take', color: h.track.color, startTick: 0, durationTicks: 1920, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    expect(() => applyProjectTransaction(h.project, edit(h, true))).toThrow(/audio|MIDI/i);
  });
  it('guards complete reciprocal membership instead of guessing an orphan clip or foreign lane', () => {
    const h = fixture(); h.lanes[0].clipIds = [h.clips[1].id]; expect(() => core.audioCompPlaybackSegments(h.project, h.track.id)).toThrow(/member|clip|lane/i);
    h.lanes[0].clipIds.push(h.clips[2].id); h.lanes[0].trackId = h.project.trackOrder[0]; expect(() => core.audioCompPlaybackSegments(h.project, h.track.id)).toThrow(/track|lane/i);
  });
  it.each([null, 'true', 1, {}, []])('rejects nonboolean mode %s across stored and public admission', value => {
    const h = fixture(); Object.assign(h.track, { compPlaybackEnabled: value }); expect(() => validateProject(h.project)).toThrow();
    const operation = { kind: 'track.update', trackId: h.track.id, expectedRevision: 0, expectedAudioComp: {}, changes: { compPlaybackEnabled: value } }; const tx = { ...transaction(h.project, 'Invalid mode', []), operations: [operation] }; expect(() => validateTransaction(tx)).toThrow();
  });
});
