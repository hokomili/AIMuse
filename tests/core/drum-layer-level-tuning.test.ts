import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, DrumRackInstrumentSchema, drumPadSourceForVelocity, entityBase, validateProject, validateProjectIntegrity, validateTransaction, type DrumRackVelocityLayer, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'drum-rack');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Layer.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/layer.wav' };
  project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.drumRack = { pads: [{ note: 36, assetId: asset.id, gainDb: -3, tuneSemitones: 0, chokeGroup: 2, velocityLayers: [{ assetId: asset.id, lower: 0, upper: 0.5 }, { assetId: asset.id, lower: 0.5, upper: 1 }] }, { note: 37, assetId: asset.id }] };
  return { project, device, asset, pad: device.drumRack.pads[0], layer: device.drumRack.pads[0].velocityLayers![0] };
}

describe('static Drum Rack velocity layer Level/Tune', () => {
  it('admits optional independent static layer adjustments without injecting defaults into siblings', () => {
    const h = fixture(); Object.assign(h.layer, { gainDb: -6.25, tuneSemitones: 1.125 }); const before = structuredClone(h.project);
    const project = validateProject(h.project); expect(project.devices[h.device.id].drumRack!.pads[0]).toEqual(h.pad);
    expect(project.devices[h.device.id].drumRack!.pads[0].velocityLayers![1]).toEqual({ assetId: h.asset.id, lower: 0.5, upper: 1 });
    expect(validateProjectIntegrity(h.project)).toBeUndefined(); expect(h.project).toEqual(before);
    delete h.layer.gainDb; expect(validateProject(h.project).devices[h.device.id].drumRack!.pads[0].velocityLayers![0].gainDb).toBeUndefined();
    delete h.layer.tuneSemitones; h.layer.gainDb = 0; expect(validateProject(h.project).devices[h.device.id].drumRack!.pads[0].velocityLayers![0].tuneSemitones).toBeUndefined();
  });
  it('accepts inclusive endpoints and fractional tuning without changing source selection', () => {
    const h = fixture(); for (const [gainDb, tuneSemitones] of [[-48, -48], [12, 48], [0.125, 0.375]]) {
      Object.assign(h.layer, { gainDb, tuneSemitones }); expect(DrumRackInstrumentSchema.parse(h.device.drumRack).pads[0].velocityLayers![0]).toEqual(h.layer);
      expect(drumPadSourceForVelocity(h.pad, 0.25)).toBe(h.asset.id); expect(drumPadSourceForVelocity(h.pad, 0.75)).toBe(h.asset.id);
    }
  });
  it.each([
    ['gainDb', -48.001], ['gainDb', 12.001], ['gainDb', NaN], ['gainDb', Infinity], ['gainDb', '1'], ['gainDb', null],
    ['tuneSemitones', -48.001], ['tuneSemitones', 48.001], ['tuneSemitones', NaN], ['tuneSemitones', -Infinity], ['tuneSemitones', '1'], ['tuneSemitones', null],
  ])('rejects invalid %s=%s across stored/public/atomic admission without partial edits', (field, value) => {
    const h = fixture(), before = structuredClone(h.project), invalid = { ...h.layer, [field as string]: value } as DrumRackVelocityLayer;
    const rack = { pads: [{ ...h.pad, velocityLayers: [invalid, h.pad.velocityLayers![1]] }] };
    const subject = structuredClone(h.project); subject.devices[h.device.id].drumRack = rack;
    expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
    const edit = transaction(h.project, 'Invalid layer rollback', [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: h.device.id, changes: { drumRack: rack } }]);
    expect(() => validateTransaction(edit)).toThrow(); expect(() => applyProjectTransaction(h.project, edit)).toThrow(); expect(h.project).toEqual(before);
  });
  it('refuses combined pad/layer pitch outside the existing bound even in an unused band', () => {
    const h = fixture(); h.pad.tuneSemitones = 0.25; h.pad.velocityLayers![1].tuneSemitones = 48;
    expect(() => validateProject(h.project)).toThrow(/48/); expect(() => validateProjectIntegrity(h.project)).toThrow(/Drum Rack/);
    h.pad.velocityLayers![1].tuneSemitones = 47.75; expect(validateProject(h.project).devices[h.device.id].drumRack).toEqual(h.device.drumRack);
    h.pad.tuneSemitones = -48; h.pad.velocityLayers![1].tuneSemitones = -0.001; expect(() => validateProject(h.project)).toThrow(/48/);
  });
  it('rejects a later pad tuning edit that would invalidate an existing layer instead of retuning the layer', () => {
    const h = fixture(); h.layer.tuneSemitones = -2; const before = structuredClone(h.project);
    const edit = transaction(h.project, 'Invalid pad sum', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, changes: { drumRack: { pads: [{ ...h.pad, tuneSemitones: -47 }] } } }]);
    expect(() => applyProjectTransaction(h.project, edit)).toThrow(/Drum Rack/); expect(h.project).toEqual(before);
  });
  it('keeps layer/pad/source order and omission through guarded attribution history and reset', () => {
    const h = fixture(), before = structuredClone(h.project), layer = { ...h.layer, gainDb: -4.5, tuneSemitones: 2.25 };
    const rack = { pads: [{ ...h.pad, velocityLayers: [layer, h.pad.velocityLayers![1]] }, h.device.drumRack!.pads[1]] };
    const edit = validateTransaction(transaction(h.project, 'Set layer balance', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, expectedDeviceCreatedAt: h.device.createdAt, changes: { drumRack: rack } }]));
    const result = applyProjectTransaction(h.project, edit); expect(result.project.devices[h.device.id].drumRack).toEqual(rack); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips);
    expect(result.project.devices[h.device.id]).toMatchObject({ revision: 1, updatedBy: edit.actor.id, createdBy: h.device.createdBy });
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].drumRack).toEqual(h.device.drumRack);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].drumRack).toEqual(rack);
    const reset: DrumRackVelocityLayer = { ...layer }; delete reset.gainDb; delete reset.tuneSemitones;
    const restored = applyProjectTransaction(result.project, transaction(result.project, 'Reset layer adjustments', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: 1, changes: { drumRack: { pads: [{ ...h.pad, velocityLayers: [reset, h.pad.velocityLayers![1]] }, h.device.drumRack!.pads[1]] } } }]));
    expect(restored.project.devices[h.device.id].drumRack).toEqual(h.device.drumRack); expect(h.project).toEqual(before); expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
  });
  it('rejects a recreated device with the same ID/revision using the captured creation identity', () => {
    const h = fixture(); const edit = transaction(h.project, 'Captured layer edit', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: 0, expectedDeviceCreatedAt: h.device.createdAt, changes: { drumRack: { pads: [{ ...h.pad, velocityLayers: [{ ...h.layer, gainDb: -6 }, h.pad.velocityLayers![1]] }] } } }]);
    h.device.createdAt = '2000-01-01T00:00:00.000Z'; const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit)).toThrow(/identity|created|replaced/i); expect(h.project).toEqual(before);
  });
  it('retains strict layer fields, disjoint bands and the eight-layer capacity', () => {
    const h = fixture(); expect(DrumRackInstrumentSchema.safeParse({ pads: [{ ...h.pad, velocityLayers: [{ ...h.layer, envelope: {} }] }] }).success).toBe(false);
    const layers = Array.from({ length: 8 }, (_, i) => ({ assetId: h.asset.id, lower: i / 8, upper: (i + 1) / 8, gainDb: -i, tuneSemitones: i / 2 }));
    expect(DrumRackInstrumentSchema.parse({ pads: [{ ...h.pad, velocityLayers: layers }] }).pads[0].velocityLayers).toEqual(layers);
  });
});
