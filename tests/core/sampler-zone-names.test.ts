import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, samplerKeyZoneForKey, SamplerInstrumentSchema, validateProject, validateTransaction, type MediaAsset, type SamplerKeyZone } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]];
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 8192, storage: 'managed-cache', externalPath: '/unused-zone-names/source.wav', sampleRate: 48000, channels: 2, durationSamples: 1024 }; project.assets[asset.id] = asset;
  const device = makeBuiltinDevice(track.id, 'sampler'); device.sampler = { assetId: asset.id, rootNote: 60, reverse: true, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 40, upperKey: 80, sourceStartSample: 64, sourceDurationSamples: 512, gainDb: -3, tuneSemitones: 0.25, reverse: true, loopEnabled: true, loopCrossfadeSamples: 64, upperVelocity: 0.5 }] }; project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, device, zone: device.sampler.keyZones![0] };
}
function edit(h: ReturnType<typeof fixture>, zones: SamplerKeyZone[]) { return validateTransaction(transaction(h.project, 'Zone names', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, expectedDeviceCreatedAt: h.device.createdAt, changes: { sampler: { ...h.device.sampler!, keyZones: zones } } }])); }

describe('Sampler optional exact plain-text zone names', () => {
  it('keeps unnamed legacy zones implicit without materializing a default', () => { const h = fixture(); expect(Object.hasOwn(SamplerInstrumentSchema.parse(h.device.sampler).keyZones![0], 'name')).toBe(false); expect(Object.hasOwn(validateProject(h.project).devices[h.device.id].sampler!.keyZones![0], 'name')).toBe(false); });
  it('preserves Unicode, literal markup, duplicate names and intentional surrounding whitespace without routing changes', () => {
    const h = fixture(), before = structuredClone(h.project), name = '  柔音 <script> & low  ', zones = [{ ...h.zone, name }, { ...h.zone, name, lowerVelocity: 0.5, upperVelocity: 1 }];
    const result = applyProjectTransaction(h.project, edit(h, zones)); expect(validateProject(JSON.parse(JSON.stringify(result.project))).devices[h.device.id].sampler!.keyZones).toEqual(zones); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before); expect(samplerKeyZoneForKey(result.project.devices[h.device.id].sampler!, 60, 0.25)).toEqual(zones[0]); expect(samplerKeyZoneForKey(result.project.devices[h.device.id].sampler!, 60, 0.75)).toEqual(zones[1]);
  });
  it.each(['x'.repeat(80), '😀'.repeat(40)])('accepts an exact eighty-code-unit boundary without trimming %s', name => { const h = fixture(); expect(applyProjectTransaction(h.project, edit(h, [{ ...h.zone, name }])).project.devices[h.device.id].sampler!.keyZones![0].name).toBe(name); });
  it.each(['', ' \t\n', 'x'.repeat(81), '😀'.repeat(41), null, 12, [], {}])('rejects invalid name %j atomically without preserving earlier operations', name => {
    const h = fixture(), before = structuredClone(h.project), sampler = { ...h.device.sampler!, keyZones: [{ ...h.zone, name }] };
    expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Invalid name batch', [{ kind: 'project.rename', name: 'Earlier' }, { kind: 'device.update', deviceId: h.device.id, changes: { sampler: sampler as NonNullable<typeof h.device.sampler> } }]))).toThrow(); expect(h.project).toEqual(before);
  });
  it('does not let descriptive names resolve overlapping key/velocity rectangles', () => { const h = fixture(), before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit(h, [{ ...h.zone, name: 'A' }, { ...h.zone, name: 'B' }]))).toThrow(); expect(h.project).toEqual(before); });
  it('retains complete named descriptors, selection and real undo/redo through explicit array ordering', () => {
    const h = fixture(), first = { ...h.zone, name: 'Low' }, second = { ...h.zone, name: 'High', lowerVelocity: 0.5, upperVelocity: 1, gainDb: -8, tuneSemitones: 0.5 }; h.device.sampler!.keyZones = [first, second]; const before = structuredClone(h.project), tx = edit(h, [second, first]), result = applyProjectTransaction(h.project, tx);
    expect(result.project.devices[h.device.id].sampler).toEqual({ ...h.device.sampler, keyZones: [second, first] }); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before);
    for (const velocity of [0, 0.25, 0.5, 1]) expect(samplerKeyZoneForKey(result.project.devices[h.device.id].sampler!, 60, velocity)).toEqual(samplerKeyZoneForKey(h.device.sampler!, 60, velocity));
    const undo = applyHistoryPatches(result.project, result.inversePatches, tx.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler); const redo = applyHistoryPatches(undo, result.patches, tx.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(result.project.devices[h.device.id].sampler); expect(() => applyProjectTransaction(result.project, tx)).toThrow(/revision/);
  });
  it('clears only the optional name and retains real undo/redo and stale revision rejection', () => {
    const h = fixture(); h.zone.name = 'Quiet strings'; const before = structuredClone(h.project), cleared = { ...h.zone }; delete cleared.name; const tx = edit(h, [cleared]), result = applyProjectTransaction(h.project, tx);
    expect(result.project.devices[h.device.id].sampler).toEqual({ ...h.device.sampler, keyZones: [cleared] }); expect(h.project).toEqual(before); expect(() => applyProjectTransaction(result.project, tx)).toThrow(/revision/);
    const undo = applyHistoryPatches(result.project, result.inversePatches, tx.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler); const redo = applyHistoryPatches(undo, result.patches, tx.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(result.project.devices[h.device.id].sampler);
  });
});
