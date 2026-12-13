import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, validateProject, validateTransaction, type MediaAsset, type ProjectOperation, type SamplerInstrument } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { samplerCueSource } from '../../src/renderer/sampler-cue-source';

function fixture() {
  const project = createProject('song'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Cues.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/cues.wav', sampleRate: 48000, channels: 1, durationSamples: 96000, sampleCues: [{ id: 7, frame: 64000, label: 'Tail é' }, { id: 0, frame: 12000, label: 'Attack' }, { id: 9, frame: 0 }] };
  const device = makeBuiltinDevice(project.trackOrder[0], 'sampler'); device.sampler = { assetId: asset.id, rootNote: 48, sourceStartSample: 1000, sourceDurationSamples: 47000, reverse: true, loopEnabled: true };
  const edit = (operations: ProjectOperation[]) => validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Use Sampler cue', createdAt: nowIso(), operations });
  const configured = structuredClone(applyProjectTransaction(project, edit([{ kind: 'asset.add', asset }, { kind: 'device.add', device }])).project);
  return { project: configured, asset: configured.assets[asset.id], device: configured.devices[device.id], edit };
}

describe('Sampler imported cue source start', () => {
  it('selects original ID zero without moving the captured end or changing settings, assets or undo semantics', () => {
    const { project, asset, device, edit } = fixture(); const before = structuredClone(project);
    const sampler = samplerCueSource(device.sampler, asset.durationSamples, asset.sampleCues, '0')!;
    expect(sampler).toEqual({ ...device.sampler, sourceStartSample: 12000, sourceDurationSamples: 36000 }); expect(project).toEqual(before);
    const result = applyProjectTransaction(project, edit([{ kind: 'device.update', deviceId: device.id, expectedRevision: device.revision, expectedAssetRevision: asset.revision, changes: { sampler } }]));
    expect(validateProject(result.project).devices[device.id].sampler).toEqual(sampler); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(result.project.devices[device.id].parameters).toEqual(device.parameters);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo cue', 'undo'); expect(undone.devices[device.id].sampler).toEqual(device.sampler);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo cue', 'redo'); expect(redone.devices[device.id].sampler).toEqual(sampler); expect(redone.assets).toEqual(before.assets);
  });
  it('can extend the start earlier and resolves an omitted duration to the observed full-source endpoint', () => {
    const { asset, device } = fixture(); const settings: SamplerInstrument = { assetId: asset.id, rootNote: 36, sourceStartSample: 1000, reverse: false, loopEnabled: false };
    expect(samplerCueSource(settings, asset.durationSamples, asset.sampleCues, '9')).toEqual({ ...settings, sourceStartSample: 0, sourceDurationSamples: 96000 });
    expect(samplerCueSource(device.sampler, asset.durationSamples, asset.sampleCues, '9')).toEqual({ ...device.sampler, sourceStartSample: 0, sourceDurationSamples: 48000 });
  });
  it('does not propose unavailable, ambiguous, invalid, already-selected or out-of-region cues', () => {
    const { asset, device } = fixture(); const settings = device.sampler!; const cues = asset.sampleCues!;
    for (const id of ['', '00', 'unknown', '4294967296', '7']) expect(samplerCueSource(settings, asset.durationSamples, cues, id)).toBeUndefined();
    for (const frames of [undefined, -1, 0, 0.5, Infinity, NaN]) expect(samplerCueSource(settings, frames, cues, '0')).toBeUndefined();
    expect(samplerCueSource(undefined, asset.durationSamples, cues, '0')).toBeUndefined(); expect(samplerCueSource(settings, asset.durationSamples, undefined, '0')).toBeUndefined();
    expect(samplerCueSource(settings, asset.durationSamples, [{ id: 0, frame: 1 }, { id: 0, frame: 2 }], '0')).toBeUndefined();
    for (const frame of [-1, 0.5, 1000, 48000, 96000, 0x1_0000_0000, Infinity, NaN]) expect(samplerCueSource(settings, asset.durationSamples, [{ id: 0, frame }], '0')).toBeUndefined();
    for (const id of [-1, 0.5, 0x1_0000_0000, Infinity, NaN]) expect(samplerCueSource(settings, asset.durationSamples, [{ id, frame: 12000 }], String(id))).toBeUndefined();
    for (const bounds of [{ sourceStartSample: -1 }, { sourceStartSample: 0.5 }, { sourceStartSample: 100000 }, { sourceDurationSamples: 0 }, { sourceDurationSamples: 0.5 }, { sourceDurationSamples: 100000 }]) expect(samplerCueSource({ ...settings, ...bounds }, asset.durationSamples, cues, '0')).toBeUndefined();
  });
  it('retains an independent captured proposal through metadata drift and rejects both source and device peers atomically', () => {
    const { project, asset, device, edit } = fixture(); const sampler = samplerCueSource(device.sampler, asset.durationSamples, asset.sampleCues, '0')!;
    const captured = edit([{ kind: 'device.update', deviceId: device.id, expectedRevision: device.revision, expectedAssetRevision: asset.revision, changes: { sampler } }]);
    asset.sampleCues![1].frame = 20000; asset.revision++; const before = structuredClone(project);
    expect(sampler.sourceStartSample).toBe(12000); expect(() => applyProjectTransaction(project, captured)).toThrow(/Sampler source asset changed/); expect(project).toEqual(before);
    expect(samplerCueSource(device.sampler, asset.durationSamples, asset.sampleCues, '0')).toEqual({ ...device.sampler, sourceStartSample: 20000, sourceDurationSamples: 28000 });
    asset.revision--; device.revision++; device.sampler!.rootNote = 36; const peer = structuredClone(project);
    expect(() => applyProjectTransaction(project, captured)).toThrow(/Device changed/); expect(project).toEqual(peer);
  });
});
