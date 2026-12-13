import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, samplerKeyZoneForKey, SamplerInstrumentSchema, SamplerZoneEnvelopeSchema, validateProject, validateTransaction, type MediaAsset, type SamplerKeyZone } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { OPERATION_SCHEMAS } from '../../src/main/composition-help';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]];
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 8192, storage: 'managed-cache', externalPath: '/unused-zone-envelope/source.wav', sampleRate: 48000, channels: 2, durationSamples: 1024 }; project.assets[asset.id] = asset;
  const device = makeBuiltinDevice(track.id, 'sampler'); device.sampler = { assetId: asset.id, rootNote: 60, reverse: true, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 40, upperKey: 80, name: 'Low', sourceStartSample: 64, sourceDurationSamples: 512, gainDb: -3, tuneSemitones: 0.25, reverse: true, loopEnabled: true, loopCrossfadeSamples: 64 }, { assetId: asset.id, rootNote: 84, lowerKey: 81, upperKey: 90, name: 'High' }] }; project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, device, zone: device.sampler.keyZones![0] };
}
function edit(h: ReturnType<typeof fixture>, zones: SamplerKeyZone[]) { return validateTransaction(transaction(h.project, 'Zone envelope', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, expectedDeviceCreatedAt: h.device.createdAt, changes: { sampler: { ...h.device.sampler!, keyZones: zones } } }])); }

describe('Sampler optional static zone envelope', () => {
  it('retains omitted legacy pairs and siblings without defaults or migration', () => {
    const h = fixture(), before = structuredClone(h.project), parsed = validateProject(h.project); expect(parsed.devices[h.device.id].sampler).toEqual(h.device.sampler); for (const zone of SamplerInstrumentSchema.parse(h.device.sampler).keyZones!) expect(Object.hasOwn(zone, 'envelope')).toBe(false); expect(h.project).toEqual(before);
  });
  it.each([[0, 0], [0, 10], [5, 0], [5, 10]])('admits explicit time endpoints %s/%s without rewriting other descriptor fields', (attackSeconds, releaseSeconds) => {
    const h = fixture(), pair = { attackSeconds, releaseSeconds }, next = { ...h.zone, envelope: pair }; expect(SamplerZoneEnvelopeSchema.parse(pair)).toEqual(pair); const result = applyProjectTransaction(h.project, edit(h, [next, h.device.sampler!.keyZones![1]])); expect(result.project.devices[h.device.id].sampler).toEqual({ ...h.device.sampler, keyZones: [next, h.device.sampler!.keyZones![1]] });
  });
  it('rejects incomplete, extra, nonfinite and out-of-bound pairs through schema/project/public transaction admission', () => {
    const h = fixture(), before = structuredClone(h.project);
    const invalid = [null, {}, { attackSeconds: 1 }, { releaseSeconds: 1 }, { attackSeconds: -0.001, releaseSeconds: 0 }, { attackSeconds: 5.001, releaseSeconds: 0 }, { attackSeconds: 0, releaseSeconds: -0.001 }, { attackSeconds: 0, releaseSeconds: 10.001 }, { attackSeconds: NaN, releaseSeconds: 0 }, { attackSeconds: Infinity, releaseSeconds: 0 }, { attackSeconds: 0, releaseSeconds: NaN }, { attackSeconds: 0, releaseSeconds: Infinity }, { attackSeconds: '1', releaseSeconds: 0 }, { attackSeconds: 0, releaseSeconds: 0, sustain: 1 }];
    for (const envelope of invalid) { const zone = { ...h.zone, envelope } as unknown as SamplerKeyZone; expect(SamplerZoneEnvelopeSchema.safeParse(envelope).success).toBe(false); expect(() => edit(h, [zone])).toThrow(); const malformed = structuredClone(h.project); malformed.devices[h.device.id].sampler!.keyZones![0] = zone; expect(() => validateProject(malformed)).toThrow(); }
    expect(SamplerInstrumentSchema.safeParse({ ...h.device.sampler, envelope: { attackSeconds: 0, releaseSeconds: 0 } }).success).toBe(false); expect(h.project).toEqual(before);
  });
  it('preserves creation, fractional values, real history and stale revision/identity rejection', () => {
    const h = fixture(), before = structuredClone(h.project), next = { ...h.zone, envelope: { attackSeconds: 0.125, releaseSeconds: 0.35 } }, tx = edit(h, [next, h.device.sampler!.keyZones![1]]), result = applyProjectTransaction(h.project, tx);
    expect(result.project.devices[h.device.id].createdAt).toBe(h.device.createdAt); expect(result.project.devices[h.device.id].createdBy).toBe(h.device.createdBy); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before); expect(() => applyProjectTransaction(result.project, tx)).toThrow(/revision/);
    const recreated = structuredClone(h.project); recreated.devices[h.device.id].createdAt = '2026-10-04T00:00:01.000Z'; expect(() => applyProjectTransaction(recreated, tx)).toThrow(/changed|created|creation|replaced|starting/i);
    const undo = applyHistoryPatches(result.project, result.inversePatches, tx.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler); const redo = applyHistoryPatches(undo, result.patches, tx.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(result.project.devices[h.device.id].sampler);
  });
  it('clears only the paired override and restores it through real undo/redo', () => {
    const h = fixture(); h.zone.envelope = { attackSeconds: 0.125, releaseSeconds: 1.25 }; const cleared = { ...h.zone }; delete cleared.envelope; const tx = edit(h, [cleared, h.device.sampler!.keyZones![1]]), result = applyProjectTransaction(h.project, tx); expect(result.project.devices[h.device.id].sampler).toEqual({ ...h.device.sampler, keyZones: [cleared, h.device.sampler!.keyZones![1]] });
    const undo = applyHistoryPatches(result.project, result.inversePatches, tx.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler); const redo = applyHistoryPatches(undo, result.patches, tx.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(result.project.devices[h.device.id].sampler);
  });
  it('keeps authored key/velocity selection and refuses overlap despite different envelope pairs', () => {
    const h = fixture(), a = { ...h.zone, lowerKey: 60, upperKey: 60, lowerVelocity: 0, upperVelocity: 0.5, envelope: { attackSeconds: 5, releaseSeconds: 10 } }, b = { ...a, lowerVelocity: 0.5, upperVelocity: 1, envelope: { attackSeconds: 0, releaseSeconds: 0 } }, settings = { ...h.device.sampler!, keyZones: [a, b] }; expect(SamplerInstrumentSchema.safeParse(settings).success).toBe(true); expect(samplerKeyZoneForKey(settings, 60, 0.25)).toBe(a); expect(samplerKeyZoneForKey(settings, 60, 1)).toBe(b); expect(samplerKeyZoneForKey(settings, 61, 0.25)).toBeUndefined(); expect(SamplerInstrumentSchema.safeParse({ ...settings, keyZones: [a, { ...b, lowerVelocity: 0.4 }] }).success).toBe(false);
  });
  it('publishes both required strict time fields and bounds in the actual MCP operation schema', () => {
    type JsonSchema = { properties?: Record<string, JsonSchema>; items?: JsonSchema; required?: string[] };
    const schema = OPERATION_SCHEMAS['device.update'] as JsonSchema; const envelope = schema.properties!.changes.properties!.sampler.properties!.keyZones.items!.properties!.envelope;
    expect(envelope).toMatchObject({ type: 'object', additionalProperties: false, required: ['attackSeconds', 'releaseSeconds'], properties: { attackSeconds: { type: 'number', minimum: 0, maximum: 5 }, releaseSeconds: { type: 'number', minimum: 0, maximum: 10 } } });
  });
});
