import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, type AudioClip } from '@aimuse/core';
import { buildClipClipboardPaste, captureClipClipboard, clipClipboardCutCurrent, clipClipboardPasteReferencesCurrent, placeClipClipboardPaste, prepareClipClipboardCut } from '../../src/renderer/clip-clipboard-edits';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const base = createProject('song'); const track = createTrack('audio', 'Audio', '#f00');
  const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 4140, storage: 'embedded' as const, sampleRate: 48000, channels: 1, durationSamples: 2048, source: 'import' as const };
  const midi = makeMidiClip(base.trackOrder[0], 480); midi.durationTicks = 960; midi.loopLengthTicks = 240;
  const audio: AudioClip = { ...entityBase('clip'), kind: 'audio', trackId: track.id, assetId: asset.id, name: 'Audio', color: '#abc', startTick: 2400, durationTicks: 1440, muted: true, gainDb: -3, fadeIn: { durationTicks: 90, curve: 'linear' }, fadeOut: { durationTicks: 80, curve: 'equal-power' }, loopEnabled: true, sourceStartSample: 17, sourceDurationSamples: 200, transposeSemitones: -2.5, stretchMode: 'repitch', reverse: true, warpMarkers: [{ ...entityBase('warp'), sourceSample: 20, projectTick: 100 }] };
  const project = applyProjectTransaction(base, transaction(base, 'Fixture', [{ kind: 'track.add', track }, { kind: 'asset.add', asset }, { kind: 'clip.add', clip: midi }, { kind: 'clip.add', clip: audio }])).project;
  return { project, midi, audio, track, asset, ids: [midi.id, audio.id] };
}

describe('captured copy-first complete Cut', () => {
  it('captures the full source interval and revisions without changing Copy content or source state', () => {
    const h = fixture(); const before = structuredClone(h.project); const plan = prepareClipClipboardCut(h.project, h.ids);
    expect(plan.phrase).toEqual(captureClipClipboard(h.project, h.ids)); expect(plan.request).toEqual({ projectId: h.project.id, entityIds: h.ids, range: { startTick: 480, endTick: 3840 } });
    expect(plan.edit.operations).toEqual(h.ids.map(clipId => ({ kind: 'clip.delete', clipId, expectedRevision: h.project.clips[clipId].revision }))); expect(clipClipboardCutCurrent(h.project, plan)).toBe(true); expect(h.project).toEqual(before);
    const single = prepareClipClipboardCut(h.project, [h.audio.id]); expect(single.request.range).toEqual({ trackId: h.audio.trackId, startTick: 2400, endTick: 3840 });
  });

  it.each(['missing clip', 'missing track', 'revision', 'track', 'kind', 'createdAt', 'createdBy', 'project'] as const)('rejects an unsent Cut after a later %s change', fault => {
    const h = fixture(); const plan = prepareClipClipboardCut(h.project, h.ids); const current = structuredClone(h.project); const clip = current.clips[h.audio.id];
    if (fault === 'missing clip') delete current.clips[h.audio.id]; else if (fault === 'missing track') delete current.tracks[h.audio.trackId]; else if (fault === 'revision') clip.revision++; else if (fault === 'track') clip.trackId = h.midi.trackId; else if (fault === 'kind') Object.assign(clip, { kind: 'midi' }); else if (fault === 'project') current.id = 'other'; else clip[fault] = 'replacement';
    expect(clipClipboardCutCurrent(current, plan)).toBe(false); expect(plan.phrase).toEqual(captureClipClipboard(h.project, h.ids)); expect(plan.edit.operations).toHaveLength(2);
  });

  it('rejects invalid captured revisions before creating a deletion subject', () => {
    const h = fixture(); const current = structuredClone(h.project); current.clips[h.audio.id].revision = NaN; expect(() => prepareClipClipboardCut(current, h.ids)).toThrow(/revisions/);
  });

  it('uses one canonical deletion history and retains an independent title through Undo and Redo', () => {
    const h = fixture(); const plan = prepareClipClipboardCut(h.project, h.ids); const cut = applyProjectTransaction(h.project, plan.edit); expect(cut.project.clips).toEqual({});
    const renamed = applyProjectTransaction(cut.project, transaction(cut.project, 'Independent title', [{ kind: 'project.rename', name: 'Retained' }])).project;
    const restored = applyHistoryPatches(renamed, cut.inversePatches, HUMAN_ACTOR, 'Undo Cut', 'undo', cut.patches); expect(h.ids.every(id => restored.clips[id])).toBe(true); expect(restored.name).toBe('Retained');
    const repeated = applyHistoryPatches(restored, cut.patches, HUMAN_ACTOR, 'Redo Cut', 'redo', cut.inversePatches); expect(repeated.clips).toEqual({}); expect(repeated.name).toBe('Retained'); expect(plan.phrase.clips).toHaveLength(2);
  });
});

describe('destination editing retains the first Paste subject', () => {
  it('moves the complete draft while retaining IDs, content and captured reference revisions', () => {
    const h = fixture(); const template = buildClipClipboardPaste(h.project, captureClipClipboard(h.project, h.ids), 0); const before = structuredClone(template); const placed = placeClipClipboardPaste(template, 7000);
    expect(placed).toMatchObject({ clipIds: template.clipIds, trackIds: template.trackIds, startTick: 7000, endTick: 10360 });
    expect(placed.operations.map(operation => { if (operation.kind !== 'clip.add') throw new Error('Expected insertion'); return operation.clip.startTick; })).toEqual([7000, 8920]);
    for (let index = 0; index < template.operations.length; index++) { const original = template.operations[index]; const shifted = placed.operations[index]; if (original.kind !== 'clip.add' || shifted.kind !== 'clip.add') throw new Error('Expected insertion'); expect({ ...shifted.clip, startTick: original.clip.startTick }).toEqual(original.clip); expect(shifted.expectedTrackReference).toEqual(original.expectedTrackReference); expect(shifted.expectedAssetReference).toEqual(original.expectedAssetReference); }
    expect(template).toEqual(before); expect(clipClipboardPasteReferencesCurrent(h.project, placed)).toBe(true);
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER - 3359])('rejects destination %s without shifting a subset', destination => {
    const h = fixture(); const template = buildClipClipboardPaste(h.project, captureClipClipboard(h.project, h.ids), 0); const before = structuredClone(template); expect(() => placeClipClipboardPaste(template, destination)).toThrow(/Paste tick/); expect(template).toEqual(before);
  });

  it.each(['track revision', 'track identity', 'missing track', 'asset revision', 'asset identity', 'asset descriptor', 'missing asset', 'missing guard'] as const)('holds a draft stale after a later %s change', fault => {
    const h = fixture(); const template = buildClipClipboardPaste(h.project, captureClipClipboard(h.project, h.ids), 0); const current = structuredClone(h.project);
    if (fault === 'track revision') current.tracks[h.audio.trackId].revision++; else if (fault === 'track identity') current.tracks[h.audio.trackId].createdBy = 'replacement'; else if (fault === 'missing track') delete current.tracks[h.audio.trackId]; else if (fault === 'asset revision') current.assets[h.asset.id].revision++; else if (fault === 'asset identity') current.assets[h.asset.id].sha256 = 'c'.repeat(64); else if (fault === 'asset descriptor') delete current.assets[h.asset.id].sampleRate; else if (fault === 'missing asset') delete current.assets[h.asset.id]; else { const operation = template.operations[1]; if (operation.kind === 'clip.add') delete operation.expectedAssetReference; }
    expect(clipClipboardPasteReferencesCurrent(current, placeClipClipboardPaste(template, 12000))).toBe(false);
  });

  it('does not require originals after Cut but atomically rejects changed captured references after placement', () => {
    const h = fixture(); const cutPlan = prepareClipClipboardCut(h.project, h.ids); const cut = applyProjectTransaction(h.project, cutPlan.edit).project; const template = buildClipClipboardPaste(cut, cutPlan.phrase, 0); expect(clipClipboardPasteReferencesCurrent(cut, template)).toBe(true);
    const changed = applyProjectTransaction(cut, transaction(cut, 'Independent target edit', [{ kind: 'track.update', trackId: h.audio.trackId, changes: { name: 'Renamed' } }])).project; const before = structuredClone(changed); const placed = placeClipClipboardPaste(template, 7000);
    expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale Paste', placed.operations))).toThrow(/revision/); expect(changed).toEqual(before); expect(changed.clips).toEqual({});
  });
});
