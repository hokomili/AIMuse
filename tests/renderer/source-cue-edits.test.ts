import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, projectOperationSchema, validateProject, validateTransaction, type AudioClip, type MediaAsset, type ProjectOperation } from '@aimuse/core';
import { captureSourceCueEdit, sourceCueEdit, sourceCueValues, SourceCueConflictError } from '../../src/renderer/source-cue-edits';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song', 'Shared source cues'); const track = createTrack('audio', 'Source clips', '#06b6d4'); project.tracks[track.id] = track; project.trackOrder.unshift(track.id);
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Original.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 400, storage: 'linked', externalPath: '/fixture/original.wav', sampleRate: 48000, channels: 2, durationSamples: 16, source: 'import', sampleLoop: { startFrame: 2, endFrame: 8 }, sampleCues: [{ id: 7, frame: 8, label: 'Tail é' }, { id: 0, frame: 0, label: 'Attack' }, { id: 0xffff_ffff, frame: 4 }] };
  project.assets[asset.id] = asset;
  const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Shared source', trackId: track.id, color: track.color, assetId: asset.id, startTick: 120, durationTicks: 960, sourceStartSample: 0, sourceDurationSamples: 16, transposeSemitones: 2, stretchMode: 'repitch', reverse: true, muted: false, gainDb: -3, fadeIn: { durationTicks: 12, curve: 's-curve' }, fadeOut: { durationTicks: 24, curve: 'equal-power' }, loopEnabled: true, loopLengthTicks: 480, warpMarkers: [] };
  project.clips[clip.id] = clip; const second = { ...clip, id: 'clip_shared_second', sourceStartSample: 4, sourceDurationSamples: 8 }; project.clips[second.id] = second; track.clipIds = [clip.id, second.id];
  const instrument = createTrack('instrument', 'Shared Sampler', '#8b5cf6'); project.tracks[instrument.id] = instrument; project.trackOrder.unshift(instrument.id); const sampler = makeBuiltinDevice(instrument.id, 'sampler'); sampler.sampler = { assetId: asset.id, rootNote: 36, sourceStartSample: 4, sourceDurationSamples: 8, reverse: true, loopEnabled: true }; project.devices[sampler.id] = sampler; instrument.deviceIds.push(sampler.id);
  return { project, asset, clip };
}
const content = (asset: MediaAsset) => ({ ...asset, revision: undefined, updatedAt: undefined, updatedBy: undefined });

describe('project source cue authoring', () => {
  it('updates one original cue with captured asset admission, unchanged bytes/references and reversible attributed history', () => {
    const { project, asset } = fixture(); const before = structuredClone(project); const base = captureSourceCueEdit(project, asset.id, 0);
    const edit = validateTransaction(sourceCueEdit(project, base, 'Départ', '3'));
    expect(edit.operations).toEqual([{ kind: 'asset.cue.update', assetId: asset.id, cueId: 0, expectedRevision: 0, changes: { frame: 3, label: 'Départ' } }]);
    const result = applyProjectTransaction(project, edit, { authenticatedActor: HUMAN_ACTOR }); const points = [{ id: 7, frame: 8, label: 'Tail é' }, { id: 0, frame: 3, label: 'Départ' }, { id: 0xffff_ffff, frame: 4 }];
    expect(content(result.project.assets[asset.id])).toEqual({ ...content(asset), sampleCues: points }); expect(result.project.assets[asset.id]).toMatchObject({ revision: 1, createdBy: asset.createdBy, updatedBy: HUMAN_ACTOR.id });
    expect(result.project.clips).toEqual(before.clips); expect(result.project.devices).toEqual(before.devices); expect(result.project.tracks).toEqual(before.tracks); expect(project).toEqual(before);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo cue edit', 'undo'); expect(content(undone.assets[asset.id])).toEqual(content(asset)); expect(undone.clips).toEqual(before.clips);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo cue edit', 'redo'); expect(content(redone.assets[asset.id])).toEqual({ ...content(asset), sampleCues: points }); expect(validateProject(redone).assets[asset.id].sampleCues).toEqual(points);
  });
  it('keeps absent and blank labels distinct, accepts original ID/frame zero and avoids unchanged editor submissions', () => {
    const { project, asset } = fixture(); const first = captureSourceCueEdit(project, asset.id, 0); expect(sourceCueEdit(project, first, 'Attack', '0')).toBeUndefined();
    const removal = validateTransaction(sourceCueEdit(project, first, '', '0')); expect(removal.operations).toEqual([{ kind: 'asset.cue.update', assetId: asset.id, cueId: 0, expectedRevision: 0, changes: { label: null } }]);
    const updated = applyProjectTransaction(project, removal).project; expect(updated.assets[asset.id].sampleCues![1]).toEqual({ id: 0, frame: 0 });
    expect(sourceCueEdit(updated, captureSourceCueEdit(updated, asset.id, 0), '', '0')).toBeUndefined();
    expect(sourceCueEdit(project, captureSourceCueEdit(project, asset.id, 0xffff_ffff), ' '.repeat(500), '15')?.operations[0]).toMatchObject({ cueId: 0xffff_ffff, changes: { label: ' '.repeat(500), frame: 15 } });
  });
  it('detaches the selected cue and allows unrelated project edits without rebasing its captured asset revision', () => {
    const { project, asset } = fixture(); const base = captureSourceCueEdit(project, asset.id, 0); asset.sampleCues![1].label = 'Changed in place'; expect(base.cue.label).toBe('Attack');
    asset.sampleCues![1].label = 'Attack'; project.name = 'Peer project rename'; project.revision++;
    expect(sourceCueEdit(project, base, 'Edited', '2')?.operations[0]).toMatchObject({ expectedRevision: 0, changes: { label: 'Edited', frame: 2 } });
  });
  it('rejects source/project replacement before dispatch and preserves already-built stale batches atomically', () => {
    const { project, asset } = fixture(); const base = captureSourceCueEdit(project, asset.id, 0); const edit = validateTransaction(sourceCueEdit(project, base, 'Mine', '3'));
    const peer = applyProjectTransaction(project, transaction(project, 'Peer cue', [{ kind: 'asset.cue.update', assetId: asset.id, cueId: 7, expectedRevision: 0, changes: { label: 'Peer tail' } }])).project;
    expect(() => sourceCueEdit(peer, base, 'Mine', '3')).toThrow(SourceCueConflictError); const before = structuredClone(peer);
    edit.operations.unshift({ kind: 'track.update', trackId: project.trackOrder[0], changes: { name: 'Must roll back' }, expectedRevision: 0 }); expect(() => applyProjectTransaction(peer, edit)).toThrow(/Asset changed/); expect(peer).toEqual(before);
    const retry = validateTransaction(sourceCueEdit(peer, captureSourceCueEdit(peer, asset.id, 0), 'Mine', '3')); const current = applyProjectTransaction(peer, retry).project; expect(current.assets[asset.id].sampleCues![0].label).toBe('Peer tail'); expect(current.assets[asset.id].sampleCues![1]).toEqual({ id: 0, frame: 3, label: 'Mine' });
    const foreign = structuredClone(project); foreign.id = 'foreign_project'; expect(() => sourceCueEdit(foreign, base, 'Mine', '3')).toThrow(SourceCueConflictError);
    const changedFrames = structuredClone(project); changedFrames.assets[asset.id].durationSamples = 17; expect(() => sourceCueEdit(changedFrames, base, 'Mine', '3')).toThrow(SourceCueConflictError);
  });
  it('supports sequential guarded updates to the same asset in one transaction while retaining original order', () => {
    const { project, asset } = fixture(); const changed = applyProjectTransaction(project, transaction(project, 'Two cue edits', [{ kind: 'asset.cue.update', assetId: asset.id, cueId: 0, expectedRevision: 0, changes: { frame: 15 } }, { kind: 'asset.cue.update', assetId: asset.id, cueId: 7, expectedRevision: 1, changes: { label: null } }]));
    expect(changed.project.assets[asset.id]).toMatchObject({ revision: 2, sampleCues: [{ id: 7, frame: 8 }, { id: 0, frame: 15, label: 'Attack' }, { id: 0xffff_ffff, frame: 4 }] });
    expect(content(applyHistoryPatches(changed.project, changed.inversePatches, HUMAN_ACTOR, 'Undo batch', 'undo').assets[asset.id])).toEqual(content(asset));
  });
  it('rejects unsupported fields, empty changes and malformed labels/IDs/frames in public schemas and raw canonical admission', () => {
    const { project, asset } = fixture(); const before = structuredClone(project);
    const cases: unknown[] = [{}, { label: undefined }, { label: '' }, { label: '\u0000' }, { label: '\u0085' }, { label: '🔔' }, { label: 'L'.repeat(501) }, { frame: -1 }, { frame: 1.5 }, { frame: 0x1_0000_0000 }, { frame: Infinity }, { frame: NaN }, { id: 8, frame: 2 }, { sha256: 'b'.repeat(64), frame: 2 }, { externalPath: '/elsewhere', frame: 2 }, null];
    for (const changes of cases) { const operation = { kind: 'asset.cue.update', assetId: asset.id, cueId: 0, changes, expectedRevision: 0 }; expect(() => projectOperationSchema('asset.cue.update').parse(operation)).toThrow(); expect(() => applyProjectTransaction(project, transaction(project, 'Malformed cue edit', [operation as ProjectOperation]))).toThrow(/source cue changes/); }
    for (const cueId of [-1, 0.5, 0x1_0000_0000, Infinity, NaN]) { const operation = { kind: 'asset.cue.update', assetId: asset.id, cueId, changes: { frame: 2 } } as const; expect(() => projectOperationSchema(operation.kind).parse(operation)).toThrow(); expect(() => applyProjectTransaction(project, transaction(project, 'Invalid cue ID', [operation]))).toThrow(/source cue changes/); }
    expect(project).toEqual(before);
  });
  it('rejects absent cues/assets, unsupported stored metadata and physical endpoint frames without creating replacement cues', () => {
    const { project, asset } = fixture(); const before = structuredClone(project);
    for (const operation of [{ kind: 'asset.cue.update', assetId: asset.id, cueId: 9, changes: { frame: 2 } }, { kind: 'asset.cue.update', assetId: 'missing_asset', cueId: 0, changes: { frame: 2 } }, { kind: 'asset.cue.update', assetId: asset.id, cueId: 0, changes: { frame: 16 } }] as ProjectOperation[]) expect(() => applyProjectTransaction(project, transaction(project, 'Unavailable cue', [operation]))).toThrow();
    for (const change of [{ sampleCues: undefined }, { durationSamples: undefined }, { mimeType: 'audio/flac' }, { sampleCues: [{ id: 0, frame: 1 }, { id: 0, frame: 2 }] }]) { const malformed = structuredClone(project); Object.assign(malformed.assets[asset.id], change); expect(() => captureSourceCueEdit(malformed, asset.id, 0)).toThrow(/unavailable/); expect(() => applyProjectTransaction(malformed, transaction(malformed, 'Invalid stored cue', [{ kind: 'asset.cue.update', assetId: asset.id, cueId: 0, changes: { frame: 2 } }]))).toThrow(); }
    expect(project).toEqual(before);
  });
  it('validates unsent numeric/label input without treating zero or blank labels as missing and bounds frames to the captured source', () => {
    const { project, asset } = fixture(); const base = captureSourceCueEdit(project, asset.id, 0); expect(sourceCueValues('', '0')).toEqual({ frame: 0, label: null }); expect(sourceCueValues('Départ\u00a0', '15')).toEqual({ frame: 15, label: 'Départ\u00a0' });
    for (const frame of ['', ' ', '-1', '1.5', 'NaN', 'Infinity', '4294967296']) expect(() => sourceCueValues('Hit', frame)).toThrow(/whole source frame/);
    for (const label of ['🔔', '\n', '\u007f', 'L'.repeat(501)]) expect(() => sourceCueValues(label, '1')).toThrow(/Latin-1/);
    expect(() => sourceCueEdit(project, base, 'Hit', '16')).toThrow(/0 to 15/); expect(project.assets[asset.id].revision).toBe(0);
  });
});
