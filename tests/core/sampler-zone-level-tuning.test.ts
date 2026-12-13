import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, SamplerInstrumentSchema, validateProject, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Shared.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/Shared.wav' };
  project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.sampler = { assetId: asset.id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 10, reverse: true, loopEnabled: true, loopCrossfadeSamples: 2, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60 }] };
  return { project, device, asset, zone: device.sampler.keyZones![0] };
}

describe('Sampler static zone level and tuning canonical contract', () => {
  it('keeps omitted defaults implicit and explicit zero fields exact without materializing siblings', () => {
    const h = fixture(), original = structuredClone(h.project); const parsed = validateProject(h.project).devices[h.device.id].sampler!.keyZones![0];
    expect(Object.hasOwn(parsed, 'gainDb')).toBe(false); expect(Object.hasOwn(parsed, 'tuneSemitones')).toBe(false);
    Object.assign(h.zone, { gainDb: 0, tuneSemitones: 0 }); expect(validateProject(h.project).devices[h.device.id].sampler!.keyZones![0]).toEqual(h.zone); expect(h.device.sampler).toEqual({ ...original.devices[h.device.id].sampler, keyZones: [h.zone] });
  });
  it.each([-48, 12])('admits the inclusive %s dB zone level independently of the base', gainDb => { const h = fixture(); Object.assign(h.zone, { gainDb }); expect(SamplerInstrumentSchema.parse(h.device.sampler).keyZones![0]).toEqual(h.zone); });
  it.each([-48, -0.25, 0.25, 48])('admits exact finite %s-semitone tuning within the original pitch window', tuneSemitones => { const h = fixture(); Object.assign(h.zone, { tuneSemitones }); expect(validateProject(h.project).devices[h.device.id].sampler!.keyZones![0]).toEqual(h.zone); });
  it('accepts fractional effective endpoints and rejects both original and tuned bounds for every mapped key', () => {
    const h = fixture(); Object.assign(h.zone, { lowerKey: 72, upperKey: 96, tuneSemitones: 12 }); expect(SamplerInstrumentSchema.safeParse(h.device.sampler).success).toBe(true);
    for (const changes of [{ upperKey: 97 }, { lowerKey: 11, upperKey: 11, tuneSemitones: 1 }, { lowerKey: 109, upperKey: 109, tuneSemitones: -1 }, { lowerKey: 12, upperKey: 60, tuneSemitones: -0.25 }, { lowerKey: 60, upperKey: 108, tuneSemitones: 0.25 }]) {
      const sampler = { ...h.device.sampler!, keyZones: [{ ...h.zone, ...changes }] }; expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false);
      const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Invalid endpoint', [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: h.device.id, expectedRevision: 0, changes: { sampler } }]))).toThrow(); expect(h.project).toEqual(before);
    }
  });
  const invalid = [
    ['low level', { gainDb: -48.01 }], ['high level', { gainDb: 12.01 }], ['NaN level', { gainDb: NaN }], ['infinite level', { gainDb: Infinity }],
    ['low tune', { tuneSemitones: -48.01 }], ['high tune', { tuneSemitones: 48.01 }], ['NaN tune', { tuneSemitones: NaN }], ['infinite tune', { tuneSemitones: -Infinity }],
  ] as const;
  it.each(invalid)('rejects %s without partial source, base or transaction effects', (_, changes) => {
    const h = fixture(), before = structuredClone(h.project), sampler = { ...h.device.sampler!, keyZones: [{ ...h.zone, ...changes }] };
    expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Invalid level/tune', [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]))).toThrow(); expect(h.project).toEqual(before);
  });
  it('retains complete sibling/base settings through attributed history and rejects the captured stale device revision', () => {
    const h = fixture(), before = structuredClone(h.project), sampler = { ...h.device.sampler!, keyZones: [{ ...h.zone, gainDb: -6.5, tuneSemitones: 0.25 }] };
    const edit = transaction(h.project, 'Set zone level/tune', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, changes: { sampler } }]); const result = applyProjectTransaction(h.project, edit);
    expect(result.project.devices[h.device.id].sampler).toEqual(sampler); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before); expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(sampler);
  });
});
