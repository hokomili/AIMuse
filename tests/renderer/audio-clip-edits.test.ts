import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateTransaction, type AudioClip } from '@aimuse/core';
import { audioClipEdit, audioCueSourceChange, audioEmbeddedLoopChange, audioSourceChange, audioSourceRegion, audioTrimSourceChange, captureAudioEdit } from '../../src/renderer/audio-clip-edits';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { OPERATION_SCHEMAS } from '../../src/main/composition-help';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.kind = 'audio';
  const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 384_044, storage: 'linked' as const, sampleRate: 48_000, channels: 2, durationSamples: 96_000 };
  project.assets[asset.id] = asset;
  const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Region', trackId: track.id, color: track.color, assetId: asset.id, startTick: 120, durationTicks: 3840, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: true, muted: false, gainDb: -3, fadeIn: { durationTicks: 120, curve: 's-curve' }, fadeOut: { durationTicks: 240, curve: 'equal-power' }, loopEnabled: true, loopLengthTicks: 960, warpMarkers: [] };
  project.clips[clip.id] = clip; track.clipIds = [clip.id];
  return { project, clip, asset };
}

describe('Guarded non-destructive audio editing', () => {
  it('selects an imported cue by original ID as one reversible guarded start edit while keeping the current end and sound settings', () => {
    const { project, clip, asset } = fixture(); clip.sourceStartSample = 1000; clip.sourceDurationSamples = 63000;
    project.assets[asset.id].sampleCues = [{ id: 7, frame: 48000, label: 'Tail é' }, { id: 0, frame: 12000, label: 'Attack' }];
    const before = structuredClone(project); const base = captureAudioEdit(project, clip); const changes = audioCueSourceChange(base, 0);
    const edit = validateTransaction(audioClipEdit(project, base, 'Use imported cue as source start', changes));
    expect(edit.operations).toEqual([{ kind: 'clip.update', clipId: clip.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sourceStartSample: 12000, sourceDurationSamples: 52000 } }]);
    const result = applyProjectTransaction(project, edit); const clean = (value: AudioClip) => ({ ...value, revision: undefined, updatedAt: undefined, updatedBy: undefined });
    expect(clean(result.project.clips[clip.id] as AudioClip)).toEqual({ ...clean(clip), ...changes }); expect(result.project.assets).toEqual(before.assets); expect(project).toEqual(before);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo cue start', 'undo'); expect(clean(undone.clips[clip.id] as AudioClip)).toEqual(clean(clip)); expect(undone.assets).toEqual(before.assets);
    expect(clean(applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo cue start', 'redo').clips[clip.id] as AudioClip)).toEqual({ ...clean(clip), ...changes });
  });
  it('captures cue metadata independently, rejects unavailable/ambiguous IDs and invalid starts, and never moves the captured end', () => {
    const { project, clip, asset } = fixture(); clip.sourceStartSample = 12000; clip.sourceDurationSamples = 36000;
    project.assets[asset.id].sampleCues = [{ id: 0, frame: 1000, label: 'Départ' }]; const base = captureAudioEdit(project, clip);
    project.assets[asset.id].sampleCues![0].frame = 20000; project.assets[asset.id].sampleCues![0].label = 'Changed';
    expect(base.sampleCues).toEqual([{ id: 0, frame: 1000, label: 'Départ' }]); expect(audioCueSourceChange(base, 0)).toEqual({ sourceStartSample: 1000, sourceDurationSamples: 47000 });
    for (const id of [-1, 0.5, 1, 0x1_0000_0000, Infinity, NaN]) expect(() => audioCueSourceChange(base, id)).toThrow(/cue/);
    for (const sampleCues of [undefined, [], [{ id: 0, frame: 1 }, { id: 0, frame: 2 }]]) expect(() => audioCueSourceChange({ ...base, sampleCues }, 0)).toThrow(/cue/);
    for (const frame of [-1, 0.5, 48000, 48001, 96000, 0x1_0000_0000, Infinity, NaN]) expect(() => audioCueSourceChange({ ...base, sampleCues: [{ id: 0, frame }] }, 0)).toThrow();
    expect(() => audioCueSourceChange({ ...base, sourceFrames: undefined }, 0)).toThrow(/metadata/); expect(() => audioCueSourceChange({ ...base, assetRevision: undefined }, 0)).toThrow(/metadata/);
    expect(() => audioCueSourceChange({ ...base, clip: { ...base.clip, sourceStartSample: 100000 } }, 0)).toThrow(/valid whole source frame/);
  });
  it('rejects peer clip/source changes before or after submission without rebinding a captured cue', () => {
    const { project, clip, asset } = fixture(); project.assets[asset.id].sampleCues = [{ id: 2, frame: 12000 }]; const base = captureAudioEdit(project, clip); const changes = audioCueSourceChange(base, 2); const edit = validateTransaction(audioClipEdit(project, base, 'Use cue', changes));
    asset.revision++; project.assets[asset.id].sampleCues![0].frame = 20000; const before = structuredClone(project);
    expect(audioCueSourceChange(base, 2)).toEqual({ sourceStartSample: 12000, sourceDurationSamples: 84000 }); expect(() => audioClipEdit(project, base, 'Use cue', changes)).toThrow('Audio source changed.'); expect(() => applyProjectTransaction(project, edit)).toThrow(/Audio source asset changed/); expect(project).toEqual(before);
    asset.revision--; clip.revision++; expect(() => audioClipEdit(project, base, 'Use cue', changes)).toThrow('Audio clip changed.'); expect(() => applyProjectTransaction(project, edit)).toThrow(/revision/);
    const fresh = captureAudioEdit(project, clip); expect(audioCueSourceChange(fresh, 2)).toEqual({ sourceStartSample: 20000, sourceDurationSamples: 76000 });
  });

  it('applies a verified quiet-edge proposal as one guarded reversible source edit without changing timeline or processing', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip);
    const result = { request: { projectId: project.id, assetId: asset.id, expectedAssetRevision: asset.revision, expectedAssetSha256: asset.sha256, sourceStartFrame: 0, sourceEndFrame: 96000, thresholdDb: -60, preRollMilliseconds: 5, postRollMilliseconds: 10 }, sourceSha256: asset.sha256, sampleRate: 48000, channels: 2, frames: 96000, activity: { startFrame: 12240, endFrame: 47520 }, trim: { startFrame: 12000, endFrame: 48000 } };
    const changes = audioTrimSourceChange(base, result)!; const edit = validateTransaction(audioClipEdit(project, base, 'Trim quiet source edges', changes)); expect(edit.operations).toEqual([{ kind: 'clip.update', clipId: clip.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sourceStartSample: 12000, sourceDurationSamples: 36000 } }]);
    const applied = applyProjectTransaction(project, edit); const clean = (value: AudioClip) => ({ ...value, revision: undefined, updatedAt: undefined, updatedBy: undefined }); expect(clean(applied.project.clips[clip.id] as AudioClip)).toEqual({ ...clean(clip), ...changes }); expect(applied.project.assets).toEqual(project.assets);
    const undo = applyHistoryPatches(applied.project, applied.inversePatches, HUMAN_ACTOR, 'Undo trim', 'undo'); expect(clean(undo.clips[clip.id] as AudioClip)).toEqual(clean(clip));
    const before = structuredClone(project); const drift = structuredClone(project); drift.assets[asset.id].revision++; expect(() => audioClipEdit(drift, base, 'Trim', changes)).toThrow(/Audio source changed/); drift.assets[asset.id].revision--; (drift.clips[clip.id] as AudioClip).revision++; expect(() => audioClipEdit(drift, base, 'Trim', changes)).toThrow(/Audio clip changed/); expect(project).toEqual(before);
  });
  it('rejects foreign/malformed proposals and leaves no-activity sources without a source change', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip); const empty = { request: { projectId: project.id, assetId: asset.id, expectedAssetRevision: 0, expectedAssetSha256: asset.sha256, sourceStartFrame: 0, sourceEndFrame: 96000, thresholdDb: -60, preRollMilliseconds: 5, postRollMilliseconds: 10 }, sourceSha256: asset.sha256, sampleRate: 48000, channels: 2, frames: 96000 };
    expect(audioTrimSourceChange(base, empty)).toBeUndefined(); for (const change of [{ sourceSha256: 'c'.repeat(64) }, { sampleRate: 44100 }, { frames: 1000 }, { request: { ...empty.request, assetId: 'other' } }, { request: { ...empty.request, sourceStartFrame: 1 } }]) expect(() => audioTrimSourceChange(base, { ...empty, ...change })).toThrow(/no longer matches/);
    for (const trim of [{ startFrame: -1, endFrame: 100 }, { startFrame: 0.5, endFrame: 100 }, { startFrame: 50, endFrame: 50 }, { startFrame: 0, endFrame: 96001 }]) expect(() => audioTrimSourceChange(base, { ...empty, activity: { startFrame: 50, endFrame: 100 }, trim })).toThrow(/invalid frame/);
  });

  it('applies the embedded source loop as one reversible edit while retaining timeline, processing and loop settings', () => {
    const { project, clip, asset } = fixture();
    project.assets[asset.id].sampleLoop = { startFrame: 12000, endFrame: 48000 };
    const base = captureAudioEdit(project, clip);
    const edit = validateTransaction(audioClipEdit(project, base, 'Use embedded loop source', audioEmbeddedLoopChange(base)));
    expect(edit.operations).toEqual([{ kind: 'clip.update', clipId: clip.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sourceStartSample: 12000, sourceDurationSamples: 36000 } }]);
    const result = applyProjectTransaction(project, edit);
    const withoutRevision = (value: AudioClip) => ({ ...value, revision: undefined, updatedAt: undefined, updatedBy: undefined });
    expect(withoutRevision(result.project.clips[clip.id] as AudioClip)).toEqual({ ...withoutRevision(clip), sourceStartSample: 12000, sourceDurationSamples: 36000 });
    expect(result.project.assets).toEqual(project.assets);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo embedded source', 'undo');
    expect(withoutRevision(undone.clips[clip.id] as AudioClip)).toEqual(withoutRevision(clip));
    expect(undone.assets).toEqual(project.assets);
  });
  it('captures embedded loop bounds independently, rejects unavailable or invalid metadata and permits explicit source repair', () => {
    const { project, clip, asset } = fixture();
    project.assets[asset.id].sampleLoop = { startFrame: 12000, endFrame: 48000 };
    const base = captureAudioEdit(project, clip);
    project.assets[asset.id].sampleLoop!.startFrame = 20000;
    expect(audioEmbeddedLoopChange(base)).toEqual({ sourceStartSample: 12000, sourceDurationSamples: 36000 });
    for (const sampleLoop of [undefined, { startFrame: -1, endFrame: 10 }, { startFrame: 0.5, endFrame: 10 }, { startFrame: 10, endFrame: 10 }, { startFrame: 0, endFrame: 96001 }, { startFrame: 0, endFrame: Infinity }]) {
      expect(() => audioEmbeddedLoopChange({ ...base, sampleLoop })).toThrow(/loop/);
    }
    for (const sourceFrames of [undefined, 0, 0.5, Infinity]) expect(() => audioEmbeddedLoopChange({ ...base, sourceFrames })).toThrow(/metadata/);
    expect(() => audioEmbeddedLoopChange({ ...base, assetRevision: undefined })).toThrow(/metadata/);
    expect(audioEmbeddedLoopChange({ ...base, clip: { ...base.clip, sourceStartSample: 100000 } })).toEqual({ sourceStartSample: 12000, sourceDurationSamples: 36000 });
  });
  it('retains source and clip revision guards for a captured or already-sent embedded loop edit', () => {
    const { project, clip, asset } = fixture();
    project.assets[asset.id].sampleLoop = { startFrame: 12000, endFrame: 48000 };
    const base = captureAudioEdit(project, clip); const changes = audioEmbeddedLoopChange(base);
    const edit = validateTransaction(audioClipEdit(project, base, 'Use embedded loop source', changes));
    asset.revision++;
    expect(() => audioClipEdit(project, base, 'Use embedded loop source', changes)).toThrow('Audio source changed.');
    const before = structuredClone(project); expect(() => applyProjectTransaction(project, edit)).toThrow(/Audio source asset changed/); expect(project).toEqual(before);
    asset.revision--; clip.revision++;
    expect(() => audioClipEdit(project, base, 'Use embedded loop source', changes)).toThrow('Audio clip changed.');
  });
  it('trims source endpoints and resets atomically without changing arrangement or sound settings', () => {
    const { project, clip } = fixture();
    let next = project;
    for (const [edge, value, start, duration] of [['start', 12000, 12000, 84000], ['end', 48000, 12000, 36000], ['reset', 0, 0, 96000]] as const) {
      const base = captureAudioEdit(next, next.clips[clip.id] as AudioClip);
      const edit = validateTransaction(audioClipEdit(next, base, 'Source region', audioSourceChange(base, edge, value)));
      expect(edit.operations[0]).toMatchObject({ expectedRevision: next.clips[clip.id].revision, expectedAssetRevision: 0 });
      const result = applyProjectTransaction(next, edit);
      const before = { ...next.clips[clip.id], revision: undefined, updatedAt: undefined, updatedBy: undefined };
      const after = { ...result.project.clips[clip.id], revision: undefined, updatedAt: undefined, updatedBy: undefined };
      expect(after).toEqual({ ...before, sourceStartSample: start, sourceDurationSamples: duration });
      expect(result.project.assets).toEqual(project.assets);
      expect(applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo source', 'undo').clips[clip.id]).toMatchObject({ sourceStartSample: base.clip.sourceStartSample, sourceDurationSamples: base.clip.sourceDurationSamples });
      next = result.project;
    }
  });
  it('rejects empty, fractional, unsafe and out-of-source regions; allows explicit repair', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip);
    for (const value of [-1, 96000, 96001, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) expect(() => audioSourceChange(base, 'start', value)).toThrow();
    for (const value of [-1, 0, 96001, 0.5, Infinity, NaN]) expect(() => audioSourceChange(base, 'end', value)).toThrow();
    const invalid = captureAudioEdit(project, { ...clip, sourceStartSample: 96001 });
    expect(audioSourceRegion(invalid).valid).toBe(false); expect(() => audioSourceChange(invalid, 'end', 96000)).toThrow();
    expect(audioSourceChange(invalid, 'reset')).toEqual({ sourceStartSample: 0, sourceDurationSamples: 96000 });
    for (const frames of [undefined, 0, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      Object.assign(asset, { durationSamples: frames }); const unknown = captureAudioEdit(project, clip);
      expect(audioSourceRegion(unknown).hasFrames).toBe(false); expect(() => audioSourceChange(unknown, 'reset')).toThrow(/metadata/);
    }
  });
  it('keeps focus-time fade curves and rejects changed clip/project/source context', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip);
    clip.fadeIn.curve = 'linear'; expect(base.clip.fadeIn.curve).toBe('s-curve');
    clip.revision++; expect(() => audioClipEdit(project, base, 'Fade', { fadeIn: { ...base.clip.fadeIn, durationTicks: 480 } })).toThrow('Audio clip changed.');
    clip.revision--; project.id += '-replacement'; expect(() => audioClipEdit(project, base, 'Gain', { gainDb: -6 })).toThrow('Audio clip changed.');
    project.id = base.projectId; asset.revision++;
    expect(() => audioClipEdit(project, base, 'Source', audioSourceChange(base, 'start', 12000))).toThrow('Audio source changed.');
    asset.revision--; asset.durationSamples = 48000;
    expect(() => audioClipEdit(project, base, 'Source', audioSourceChange(base, 'start', 12000))).toThrow('Audio source changed.');
  });
  it('enforces source asset revision at canonical commit, preserving the project on conflict', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip);
    const edit = validateTransaction(audioClipEdit(project, base, 'Source', audioSourceChange(base, 'start', 12000)));
    asset.revision++; const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, edit)).toThrow(/Audio source asset changed/); expect(project).toEqual(before);
    const matching = structuredClone(edit); matching.operations[0] = { ...matching.operations[0], expectedAssetRevision: 1 } as typeof matching.operations[0];
    expect(applyProjectTransaction(project, matching).project.clips[clip.id]).toMatchObject({ sourceStartSample: 12000, sourceDurationSamples: 84000 });
    const legacy = validateTransaction(transaction(project, 'Legacy gain', [{ kind: 'clip.update', clipId: clip.id, changes: { gainDb: -6 } }]));
    expect(applyProjectTransaction(project, legacy).project.clips[clip.id].gainDb).toBe(-6);
  });
  it('exposes only the optional validated audio source guard and rejects MIDI use', () => {
    const { project, clip } = fixture();
    const schema = OPERATION_SCHEMAS['clip.update'] as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.expectedAssetRevision).toMatchObject({ type: 'integer', minimum: 0 });
    expect(schema.required).not.toContain('expectedAssetRevision');
    for (const revision of [-1, 0.5, Infinity, '0']) expect(() => validateTransaction(transaction(project, 'Invalid guard', [{ kind: 'clip.update', clipId: clip.id, changes: { gainDb: 0 }, expectedAssetRevision: revision } as never]))).toThrow();
    const midi = makeMidiClip(project.trackOrder[0], 0); project.tracks[midi.trackId].kind = 'instrument'; project.clips = { [midi.id]: midi }; project.tracks[midi.trackId].clipIds = [midi.id];
    expect(() => applyProjectTransaction(project, validateTransaction(transaction(project, 'MIDI guard', [{ kind: 'clip.update', clipId: midi.id, changes: { gainDb: 0 }, expectedAssetRevision: 0 }])))).toThrow('Source-asset revision guards require an audio clip.');
  });
});
