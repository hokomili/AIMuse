import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, captureDrumSourceReference, createProject, entityBase, validateTransaction, type ClipAssetReference, type MediaAsset, type ProjectOperation } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture(binding: 'base' | 'layer' = 'base') {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'drum-rack');
  const assets: MediaAsset[] = ['Base', 'Layer', 'Chosen'].map(name => ({ ...entityBase('asset'), kind: 'audio', name, mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 8192, storage: 'linked', externalPath: '/unused-drum-binding/' + name + '.wav', sampleRate: 48000, channels: 2, durationSamples: 1024 }));
  for (const asset of assets) project.assets[asset.id] = asset;
  device.drumRack = { pads: [{ note: 36, assetId: assets[0].id, gainDb: -3, tuneSemitones: 0.25, chokeGroup: 2, velocityLayers: [{ assetId: assets[1].id, lower: 0, upper: 0.5, gainDb: -6, tuneSemitones: 1.25 }] }, { note: 37, assetId: assets[0].id, gainDb: 2 }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
  const asset = assets[2], { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
  const reference: ClipAssetReference = { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples };
  const rack = structuredClone(device.drumRack); if (binding === 'base') rack.pads[0].assetId = asset.id; else rack.pads[0].velocityLayers![0].assetId = asset.id;
  const operation = { kind: 'device.update', deviceId: device.id, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedDrumSource: { assetId: asset.id, reference }, changes: { drumRack: rack } } as unknown as Extract<ProjectOperation, { kind: 'device.update' }>;
  const edit = () => transaction(project, 'Guard Drum Rack WAV binding', [structuredClone(operation)]);
  return { project, device, assets, asset, rack, operation, edit };
}

describe('captured Drum Rack source binding guards', () => {
  it('accepts an observed base WAV binding without changing source descriptors or other pads', () => {
    const h = fixture(), before = structuredClone(h.project), edit = validateTransaction(h.edit()), result = applyProjectTransaction(h.project, edit);
    expect(result.project.devices[h.device.id].drumRack).toEqual(h.rack); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before);
    expect(result.project.devices[h.device.id]).toMatchObject({ revision: 1, updatedBy: edit.actor.id, createdAt: h.device.createdAt });
  });
  it('accepts a bound velocity layer source independently and retains complete omission/settings through history', () => {
    const h = fixture('layer'), edit = validateTransaction(h.edit()), result = applyProjectTransaction(h.project, edit); expect(result.project.devices[h.device.id].drumRack).toEqual(h.rack);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].drumRack).toEqual(h.device.drumRack);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].drumRack).toEqual(h.rack); expect(redo.assets).toEqual(h.project.assets);
  });
  it.each([
    ['revision', 1], ['kind', 'audition'], ['createdAt', '2026-01-01T00:00:00.000Z'], ['createdBy', 'different-source-owner'], ['sha256', 'b'.repeat(64)], ['byteLength', 8193], ['sampleRate', 44100], ['channels', 1], ['durationSamples', 1025],
  ])('atomically rejects changed captured source %s without a partial preceding rename', (field, value) => {
    const h = fixture(), edit = h.edit(); Object.assign(h.project.assets[h.asset.id], { [field as string]: value }); const before = structuredClone(h.project); edit.operations.unshift({ kind: 'project.rename', name: 'Must roll back' });
    expect(() => applyProjectTransaction(h.project, edit)).toThrow(/source|revision/i); expect(h.project).toEqual(before);
  });
  it('rejects a deleted source instead of binding or recreating an unavailable asset', () => { const h = fixture(), edit = h.edit(); delete h.project.assets[h.asset.id]; const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit)).toThrow(/source/i); expect(h.project).toEqual(before); });
  it('rejects an observed asset absent from the effective rack binding', () => { const h = fixture(); h.operation.changes.drumRack = structuredClone(h.device.drumRack); expect(() => applyProjectTransaction(h.project, h.edit())).toThrow(/bound|effective/i); });
  it('uses the effective changed rack and also permits guarding an existing bound source during an unrelated metadata edit', () => { const h = fixture(); const changed = applyProjectTransaction(h.project, h.edit()).project, device = changed.devices[h.device.id]; const operation = { ...h.operation, expectedRevision: device.revision, changes: { name: 'Same sound' } }; expect(applyProjectTransaction(changed, transaction(changed, 'Guard bound source', [operation])).project.devices[device.id].name).toBe('Same sound'); });
  it('rejects a recreated device with the same ID and revision without rewriting its current mapping', () => { const h = fixture(), edit = h.edit(); h.device.createdAt = '2026-01-01T00:00:00.000Z'; const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit)).toThrow(/creation identity/i); expect(h.project).toEqual(before); });
  it('refuses source guards on an unconfigured or different instrument', () => { const h = fixture(); delete h.device.drumRack; h.device.builtinKind = 'sampler'; h.device.sampler = { assetId: h.asset.id, rootNote: 60 }; h.operation.changes = { name: 'Wrong instrument' }; expect(() => applyProjectTransaction(h.project, h.edit())).toThrow(/Drum Rack/i); });
  it('refuses a currently non-WAV asset even when every captured content field still matches', () => { const h = fixture(); h.asset.mimeType = 'audio/mpeg'; expect(() => applyProjectTransaction(h.project, h.edit())).toThrow(/WAV/i); });
  it.each([
    ['guard', null], ['guard', {}], ['guard', { assetId: 'a', reference: {} }], ['guard', { extra: true }], ['assetId', ''],
    ['revision', -1], ['revision', 0.5], ['createdAt', 'bad'], ['sha256', 'bad'], ['byteLength', -1], ['sampleRate', Infinity], ['channels', 0], ['durationSamples', -1], ['extra', true], ['kind', 'analysis'],
  ])('rejects malformed public and direct guard %s=%s with atomic rollback', (field, value) => {
    const h = fixture(), before = structuredClone(h.project), guard = h.operation.expectedDrumSource!; const raw = field === 'guard' ? value : field === 'assetId' ? { ...guard, assetId: value } : { ...guard, reference: { ...guard.reference, [field as string]: value } };
    const operation = { ...h.operation, expectedDrumSource: raw } as unknown as ProjectOperation, edit = transaction(h.project, 'Invalid captured source', [{ kind: 'project.rename', name: 'Must roll back' }, operation]);
    expect(() => validateTransaction(edit)).toThrow(); expect(() => applyProjectTransaction(h.project, edit)).toThrow(); expect(h.project).toEqual(before);
  });
  it('captures a detached read-only content reference and refuses ineligible choices', () => {
    const h = fixture(), before = structuredClone(h.asset), captured = captureDrumSourceReference(h.asset); expect(captured).toEqual(h.operation.expectedDrumSource); captured.reference.sha256 = 'c'.repeat(64); expect(h.asset).toEqual(before);
    expect(() => captureDrumSourceReference({ ...h.asset, kind: 'analysis' })).toThrow(/WAV/i); expect(() => captureDrumSourceReference({ ...h.asset, mimeType: 'audio/mpeg' })).toThrow(/WAV/i);
    expect(() => captureDrumSourceReference({ ...h.asset, createdAt: 'bad' })).toThrow(); expect(captureDrumSourceReference({ ...h.asset, kind: 'audition', mimeType: 'Audio/X-WAV' }).reference.kind).toBe('audition');
  });
  it('preserves legacy callers and existing stored models when the optional guard is omitted', () => { const h = fixture(); delete h.operation.expectedDrumSource; delete h.operation.expectedDeviceCreatedAt; expect(validateTransaction(h.edit()).operations[0]).not.toHaveProperty('expectedDrumSource'); expect(applyProjectTransaction(h.project, h.edit()).project.devices[h.device.id].drumRack).toEqual(h.rack); });
});
