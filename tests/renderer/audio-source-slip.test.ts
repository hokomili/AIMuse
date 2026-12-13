import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, ticksToSamples, validateProjectIntegrity, validateTransaction, type AudioClip } from '@aimuse/core';
import { audioClipEdit, audioSlipSourceChange, captureAudioEdit } from '../../src/renderer/audio-clip-edits';
import { renderAudioClipPcm } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { transaction } from '../../src/renderer/editor-helpers';

function fixture(rate = 48000) {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; track.kind = 'audio';
  const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Slip source.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 768044, storage: 'managed-cache' as const, sampleRate: rate, channels: 2, durationSamples: 96000, sampleCues: [{ id: 9, frame: 32000, label: 'Cue stays fixed' }] };
  const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Source window', trackId: track.id, assetId: asset.id, color: track.color, startTick: 120, durationTicks: 1920, sourceStartSample: 12000, sourceDurationSamples: 36000, gainDb: -3, muted: false, reverse: false, transposeSemitones: 0, stretchMode: 'repitch', loopEnabled: true, loopLengthTicks: 480, warpMarkers: [], fadeIn: { durationTicks: 120, curve: 's-curve' }, fadeOut: { durationTicks: 240, curve: 'equal-power' } };
  project.assets[asset.id] = asset; project.clips[clip.id] = clip; track.clipIds = [clip.id]; validateProjectIntegrity(project); return { project, clip, asset };
}

describe('captured audio source slip', () => {
  it('keeps source duration and every arrangement/processing field with attributed reversible history', () => {
    const { project, clip } = fixture(); const before = structuredClone(project); const base = captureAudioEdit(project, clip); const changes = audioSlipSourceChange(base, 24000);
    expect(changes).toEqual({ sourceStartSample: 24000 }); const edit = validateTransaction(audioClipEdit(project, base, 'Slip audio source', changes!)); expect(edit.operations[0]).toMatchObject({ expectedRevision: 0, expectedAssetRevision: 0, changes });
    const result = applyProjectTransaction(project, edit); const after = result.project.clips[clip.id]; expect(after).toEqual({ ...clip, sourceStartSample: 24000, revision: 1, updatedBy: HUMAN_ACTOR.id, updatedAt: after.updatedAt }); expect(result.project.assets).toEqual(before.assets); expect(project).toEqual(before); validateProjectIntegrity(result.project);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo slip', 'undo', result.patches); expect(undo.clips[clip.id]).toMatchObject({ sourceStartSample: 12000, sourceDurationSamples: 36000, startTick: 120, durationTicks: 1920, loopLengthTicks: 480 });
  });
  it.each([0, 60000])('accepts an exact full-window source boundary at %i', start => {
    const { project, clip } = fixture(); const changes = audioSlipSourceChange(captureAudioEdit(project, clip), start)!; const after = applyProjectTransaction(project, validateTransaction(audioClipEdit(project, captureAudioEdit(project, clip), 'Slip boundary', changes))).project.clips[clip.id] as AudioClip; expect(after.sourceStartSample).toBe(start); expect(after.sourceDurationSamples).toBe(36000); expect(after.sourceStartSample + after.sourceDurationSamples).toBeLessThanOrEqual(96000);
  });
  it('creates no change for the already-selected start, including a full-source window', () => {
    const { project, clip } = fixture(); const base = captureAudioEdit(project, clip); expect(audioSlipSourceChange(base, base.clip.sourceStartSample)).toBeUndefined(); clip.sourceStartSample = 0; clip.sourceDurationSamples = 96000; expect(audioSlipSourceChange(captureAudioEdit(project, clip), 0)).toBeUndefined(); expect(() => audioSlipSourceChange(captureAudioEdit(project, clip), 1)).toThrow(/window/);
  });
  it.each([-1, 0.5, 60001, NaN, Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1])('rejects invalid or out-of-window target %s without mutating its subject', target => {
    const { project, clip } = fixture(); const base = captureAudioEdit(project, clip); const before = structuredClone(base); expect(() => audioSlipSourceChange(base, target)).toThrow(); expect(base).toEqual(before);
  });
  it.each(['missing frames', 'missing source guard', 'invalid range', 'unsafe end'] as const)('requires a valid recorded source subject: %s', mode => {
    const { project, clip } = fixture(); const base = captureAudioEdit(project, clip); if (mode === 'missing frames') delete base.sourceFrames; if (mode === 'missing source guard') delete base.assetRevision; if (mode === 'invalid range') base.clip.sourceDurationSamples = 100000; if (mode === 'unsafe end') { base.sourceFrames = Number.MAX_SAFE_INTEGER; base.clip.sourceStartSample = Number.MAX_SAFE_INTEGER - 4; base.clip.sourceDurationSamples = 8; } expect(() => audioSlipSourceChange(base, 1)).toThrow(/source|WAV/);
  });
  it.each(['clip', 'asset', 'project'] as const)('retains the captured %s guard instead of using current fields', kind => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip); const changes = audioSlipSourceChange(base, 24000)!; if (kind === 'clip') clip.revision++; if (kind === 'asset') asset.revision++; if (kind === 'project') project.id += '-other'; expect(() => audioClipEdit(project, base, 'Slip source', changes)).toThrow(/changed/);
  });
  it('rejects a queued asset conflict atomically and permits unrelated canonical changes with the original narrow guards', () => {
    const { project, clip, asset } = fixture(); const base = captureAudioEdit(project, clip); const changes = audioSlipSourceChange(base, 24000)!; const edit = validateTransaction(audioClipEdit(project, base, 'Slip source', changes)); const independent = applyProjectTransaction(project, transaction(project, 'Independent project name', [{ kind: 'project.rename', name: 'Current name' }])).project; expect(applyProjectTransaction(independent, edit).project.clips[clip.id]).toMatchObject({ sourceStartSample: 24000, sourceDurationSamples: 36000 });
    const changed = applyProjectTransaction(project, transaction(project, 'Peer cue metadata', [{ kind: 'asset.cue.update', assetId: asset.id, cueId: 9, changes: { label: 'Changed cue' }, expectedRevision: 0 }])).project; const before = structuredClone(changed); const queued = validateTransaction(transaction(changed, 'Queued stale slip', [{ kind: 'project.rename', name: 'Must roll back' }, ...edit.operations])); expect(() => applyProjectTransaction(changed, queued)).toThrow(/source asset changed/i); expect(changed).toEqual(before);
  });
  it.each([[48000, false, 0, false], [48000, true, 0, false], [44100, false, 7, true], [44100, true, -5, true]] as const)('matches independently cropped stereo PCM at %i Hz, reverse=%s, pitch=%i, loop=%s', (rate, reverse, pitch, loop) => {
    const { project, clip, asset } = fixture(rate); Object.assign(clip, { reverse, transposeSemitones: pitch, loopEnabled: loop });
    const left = Float32Array.from({ length: 96000 }, (_, i) => 0.2 * i / 96000 + 0.15 * Math.sin(i / 17 + i * i / 60000)); const right = Float32Array.from(left, (value, i) => -value * (0.5 + i / 192000)); const bytes = encodeFloat32Wav([left, right], rate); const decoded = decodeWav(bytes); const originalBytes = Buffer.from(bytes);
    const after = applyProjectTransaction(project, validateTransaction(audioClipEdit(project, captureAudioEdit(project, clip), 'Slip source', audioSlipSourceChange(captureAudioEdit(project, clip), 24000)!))).project; const moved = after.clips[clip.id] as AudioClip;
    const frames = ticksToSamples(project, clip.startTick + clip.durationTicks + 120); const render = (source: typeof decoded, value: AudioClip) => { const output: [Float32Array, Float32Array] = [new Float32Array(frames), new Float32Array(frames)]; renderAudioClipPcm(after, value, source, output, new Set()); return output; };
    const actual = render(decoded, moved); const cropped = decodeWav(encodeFloat32Wav(decoded.data.map(channel => channel.slice(24000, 60000)), rate)); const reference = render(cropped, { ...moved, sourceStartSample: 0 }); let error = 0; for (let channel = 0; channel < 2; channel++) for (let frame = 0; frame < frames; frame++) error = Math.max(error, Math.abs(actual[channel][frame] - reference[channel][frame])); expect(error).toBeLessThan(0.000002); expect(actual[0].some(value => Math.abs(value) > 0.01)).toBe(true); expect(actual).not.toEqual(render(decoded, clip)); expect(bytes).toEqual(originalBytes); expect(after.assets[asset.id]).toEqual(asset);
  });
});
