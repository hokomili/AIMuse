import { describe, expect, it } from 'vitest';
import * as core from '@aimuse/core';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, SamplerInstrumentSchema, validateProject, validateProjectIntegrity, validateTransaction, type MediaAsset, type SamplerKeyZone } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'sampler');
  const assets = ['base', 'low', 'high'].map(name => ({ ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/' + name + '.wav' } satisfies MediaAsset));
  for (const asset of assets) project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.sampler = { assetId: assets[0].id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 10, reverse: true, loopEnabled: true, loopCrossfadeSamples: 2 };
  const zones: SamplerKeyZone[] = [{ assetId: assets[2].id, rootNote: 96, lowerKey: 80, upperKey: 127 }, { assetId: assets[1].id, rootNote: 24, lowerKey: 0, upperKey: 48 }];
  return { project, device, assets, zones };
}
describe('bounded Sampler key-zone canonical contract', () => {
  it('admits independent full-WAV key zones without changing legacy base settings or array order', () => {
    const { project, device, zones } = fixture(), before = structuredClone(project);
    const edit = validateTransaction(transaction(project, 'Add key zones', [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler: { ...device.sampler!, keyZones: zones } } }]));
    const result = applyProjectTransaction(project, edit); expect(validateProject(result.project).devices[device.id].sampler).toEqual({ ...device.sampler, keyZones: zones }); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(project).toEqual(before);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].sampler).toEqual(device.sampler);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].sampler).toEqual(result.project.devices[device.id].sampler);
    expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
  });
  it('selects inclusive bounds, single keys and gaps without array priority or mutation', () => {
    const { device, zones } = fixture(); device.sampler!.keyZones = zones; const before = structuredClone(device.sampler);
    for (const key of [0, 48]) expect(core.samplerKeyZoneForKey(device.sampler!, key)).toEqual(zones[1]);
    for (const key of [80, 127]) expect(core.samplerKeyZoneForKey(device.sampler!, key)).toEqual(zones[0]);
    for (const key of [49, 79]) expect(core.samplerKeyZoneForKey(device.sampler!, key)).toBeUndefined();
    for (const key of [0, 24, 48, 49, 79, 80, 127]) expect(core.samplerKeyZoneForKey({ ...device.sampler!, keyZones: [...zones].reverse() }, key)).toEqual(core.samplerKeyZoneForKey(device.sampler!, key));
    expect(device.sampler).toEqual(before); const single = { ...zones[0], lowerKey: 96, upperKey: 96 }; expect(SamplerInstrumentSchema.safeParse({ ...device.sampler, keyZones: [single] }).success).toBe(true);
  });
  it.each([-1, 128, 60.5, NaN, Infinity])('refuses invalid raw MIDI key %s instead of selecting base', key => { const { device } = fixture(); expect(() => core.samplerKeyZoneForKey(device.sampler!, key)).toThrow(/key/i); });
  it('keeps omitted and empty zones implicit while listing all configured references', () => {
    const { project, device, zones, assets } = fixture(); expect(validateProject(project).devices[device.id].sampler!.keyZones).toBeUndefined();
    expect(SamplerInstrumentSchema.parse({ ...device.sampler, keyZones: [] }).keyZones).toEqual([]); expect(core.samplerSourceIds({ ...device.sampler!, keyZones: zones })).toEqual([assets[0].id, assets[2].id, assets[1].id]);
  });
  it('accepts sixteen adjacent disjoint single keys and rejects a seventeenth', () => {
    const { project, device, assets } = fixture(); device.sampler!.keyZones = Array.from({ length: 16 }, (_, i) => ({ assetId: assets[i % 3].id, rootNote: i, lowerKey: i, upperKey: i })); expect(validateProject(project).devices[device.id].sampler!.keyZones).toHaveLength(16);
    const subject = structuredClone(project); subject.devices[device.id].sampler!.keyZones!.push({ assetId: assets[1].id, rootNote: 16, lowerKey: 16, upperKey: 16 }); expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow();
  });
  const invalid = [
    { lowerKey: -1 }, { upperKey: 128 }, { lowerKey: 20.5 }, { rootNote: 24.5 }, { rootNote: 128 }, { lowerKey: 40, upperKey: 20 }, { rootNote: 100 }, { assetId: '' },
  ];
  it.each(invalid)('rejects unsupported or malformed zone %j atomically across public and stored admission', extra => {
    const { project, device, zones } = fixture(), before = structuredClone(project), sampler = { ...device.sampler!, keyZones: [{ ...zones[1], ...extra }] };
    expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); const subject = structuredClone(project); subject.devices[device.id].sampler = sampler; expect(() => validateProjectIntegrity(subject)).toThrow();
    expect(() => applyProjectTransaction(project, transaction(project, 'Reject invalid zone', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.update', deviceId: device.id, changes: { sampler } }]))).toThrow(); expect(project).toEqual(before);
  });
  it.each([{ sourceStartSample: 0 }, { reverse: false }, { loopEnabled: false }, { loopCrossfadeSamples: 0 }])('admits supported explicit zone default %j without changing base or media', extra => {
    const { project, device, zones } = fixture(), before = structuredClone(project), sampler = { ...device.sampler!, keyZones: [{ ...zones[1], ...extra }] };
    expect(SamplerInstrumentSchema.parse(sampler)).toEqual(sampler);
    const edit = validateTransaction(transaction(project, 'Explicit zone default', [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler } }]));
    const result = applyProjectTransaction(project, edit); expect(validateProject(result.project).devices[device.id].sampler).toEqual(sampler); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(project).toEqual(before);
  });
  it('rejects a shared inclusive boundary but accepts adjacent keys and exact ±48 root endpoints', () => {
    const { device, assets } = fixture(); const first = { assetId: assets[1].id, rootNote: 48, lowerKey: 0, upperKey: 96 }, next = { assetId: assets[2].id, rootNote: 127, lowerKey: 97, upperKey: 127 };
    expect(SamplerInstrumentSchema.safeParse({ ...device.sampler, keyZones: [next, first] }).success).toBe(true); expect(SamplerInstrumentSchema.safeParse({ ...device.sampler, keyZones: [first, { ...next, lowerKey: 96 }] }).success).toBe(false); expect(SamplerInstrumentSchema.safeParse({ ...device.sampler, keyZones: [{ ...first, upperKey: 97 }] }).success).toBe(false);
  });
  it.each(['missing-zone', 'non-audio-zone', 'missing-base'] as const)('rejects %s including unused references without partial transactions', variant => {
    const { project, device, zones, assets } = fixture(); if (variant === 'non-audio-zone') project.assets[assets[1].id].kind = 'midi'; const before = structuredClone(project);
    const sampler = { ...device.sampler!, assetId: variant === 'missing-base' ? 'missing' : assets[0].id, keyZones: [{ ...zones[1], assetId: variant === 'missing-zone' ? 'missing' : assets[1].id }] };
    expect(() => applyProjectTransaction(project, transaction(project, 'Invalid reference', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.update', deviceId: device.id, changes: { sampler } }]))).toThrow(/Sampler/); expect(project).toEqual(before);
  });
  it('protects base and unused zone media and restores detached references through history', () => {
    const { project, device, zones, assets } = fixture(); device.sampler!.keyZones = zones;
    for (const asset of assets) expect(() => applyProjectTransaction(project, transaction(project, 'Delete source', [{ kind: 'asset.delete', assetId: asset.id }]))).toThrow('Asset is still referenced');
    const edit = transaction(project, 'Detach zone and media', [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler: { ...device.sampler!, keyZones: [zones[0]] } } }, { kind: 'asset.delete', assetId: assets[1].id }]); const result = applyProjectTransaction(project, edit); expect(result.project.assets[assets[1].id]).toBeUndefined();
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].sampler).toEqual(device.sampler); expect(undo.assets[assets[1].id]).toMatchObject({ ...assets[1], revision: 1, updatedBy: edit.actor.id, updatedAt: expect.any(String) }); expect(() => validateProjectIntegrity(undo)).not.toThrow();
  });
});
