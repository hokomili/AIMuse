import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, DrumRackInstrumentSchema, drumPadSourceForVelocity, entityBase, validateProject, validateProjectIntegrity, validateTransaction, type DrumRackVelocityLayer, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'drum-rack');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/unused-drum-layer-names/source.wav' }; project.assets[asset.id] = asset;
  device.drumRack = { pads: [{ note: 36, assetId: asset.id, gainDb: -3, tuneSemitones: 0.25, chokeGroup: 2, velocityLayers: [{ assetId: asset.id, lower: 0, upper: 0.25, gainDb: -6, tuneSemitones: 1.25 }, { assetId: asset.id, lower: 0.5, upper: 1 }] }, { note: 37, assetId: asset.id }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
  const edit = (layers: DrumRackVelocityLayer[]) => transaction(project, 'Name an existing Drum Rack layer', [{ kind: 'device.update', deviceId: device.id, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, changes: { drumRack: { pads: [{ ...device.drumRack!.pads[0], velocityLayers: layers }, device.drumRack!.pads[1]] } } }]); return { project, device, asset, pad: device.drumRack.pads[0], layers: device.drumRack.pads[0].velocityLayers!, edit };
}
describe('optional Drum Rack velocity layer names', () => {
  it('admits exact metadata with omitted siblings without changing mapping or source selection', () => {
    const h = fixture(), name = '  柔音 <script> & brush  ', layer = { ...h.layers[0], name }, edit = validateTransaction(h.edit([layer, h.layers[1]])), before = structuredClone(h.project), result = applyProjectTransaction(h.project, edit);
    expect(result.project.devices[h.device.id].drumRack!.pads[0].velocityLayers).toEqual([layer, h.layers[1]]); expect(Object.hasOwn(result.project.devices[h.device.id].drumRack!.pads[0].velocityLayers![1], 'name')).toBe(false); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(h.project).toEqual(before);
    expect(validateProject(result.project).devices[h.device.id].drumRack).toEqual(result.project.devices[h.device.id].drumRack); expect(validateProjectIntegrity(result.project)).toBeUndefined();
    const named = result.project.devices[h.device.id].drumRack!.pads[0]; for (const velocity of [0, 0.125, 0.25, 0.375, 0.5, 0.75, 1]) expect(drumPadSourceForVelocity(named, velocity)).toBe(drumPadSourceForVelocity(h.pad, velocity));
  });
  it('allows duplicate names and inclusive 80 UTF-16-unit boundaries without trimming or injecting defaults', () => {
    const h = fixture(); for (const name of ['x'.repeat(80), '😃'.repeat(40), '  brush  ', 'line\nname']) {
      const rack = { pads: [{ ...h.pad, velocityLayers: h.layers.map(layer => ({ ...layer, name })) }] }; expect(DrumRackInstrumentSchema.parse(rack)).toEqual(rack);
    }
    expect(DrumRackInstrumentSchema.parse(h.device.drumRack)).toEqual(h.device.drumRack); expect(Object.hasOwn(DrumRackInstrumentSchema.parse(h.device.drumRack).pads[0].velocityLayers![0], 'name')).toBe(false);
  });
  it.each(['', '   ', '\t\n', 'x'.repeat(81), '😃'.repeat(41), 12, null, {}, []])('rejects malformed names %# across stored/public/direct admission with atomic rollback', name => {
    const h = fixture(), invalid = { ...h.layers[1], name } as unknown as DrumRackVelocityLayer, layers = [h.layers[0], invalid], subject = structuredClone(h.project); subject.devices[h.device.id].drumRack!.pads[0].velocityLayers = layers;
    expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/); const edit = h.edit(layers); edit.operations.unshift({ kind: 'project.rename', name: 'Must roll back' }); const before = structuredClone(h.project); expect(() => validateTransaction(edit)).toThrow(); expect(() => applyProjectTransaction(h.project, edit)).toThrow(); expect(h.project).toEqual(before);
  });
  it('names and clears only metadata through attributed reversible history', () => {
    const h = fixture(), name = '  Tight brush  ', layer = { ...h.layers[0], name }, edit = h.edit([layer, h.layers[1]]), result = applyProjectTransaction(h.project, edit); expect(result.project.devices[h.device.id]).toMatchObject({ revision: 1, updatedBy: edit.actor.id, createdAt: h.device.createdAt });
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[h.device.id].drumRack).toEqual(h.device.drumRack); const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[h.device.id].drumRack!.pads[0].velocityLayers![0]).toEqual(layer);
    const current = redo.devices[h.device.id], cleared = { ...current.drumRack!.pads[0].velocityLayers![0] }; delete cleared.name; const clear = transaction(redo, 'Clear layer name', [{ kind: 'device.update', deviceId: current.id, expectedRevision: current.revision, expectedDeviceCreatedAt: current.createdAt, changes: { drumRack: { pads: [{ ...current.drumRack!.pads[0], velocityLayers: [cleared, current.drumRack!.pads[0].velocityLayers![1]] }, current.drumRack!.pads[1]] } } }]); const final = applyProjectTransaction(redo, clear).project; expect(final.devices[h.device.id].drumRack).toEqual(h.device.drumRack); expect(final.assets).toEqual(h.project.assets);
  });
  it('rejects captured revision and recreation drift without overwriting a peer mapping', () => {
    const h = fixture(), edit = h.edit([{ ...h.layers[0], name: 'Stale name' }, h.layers[1]]); h.device.revision++; h.device.drumRack!.pads[1].gainDb = 9; const before = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit)).toThrow(/revision/i); expect(h.project).toEqual(before);
    h.device.revision--; h.device.createdAt = '2026-01-01T00:00:00.000Z'; const recreated = structuredClone(h.project); expect(() => applyProjectTransaction(h.project, edit)).toThrow(/creation identity/i); expect(h.project).toEqual(recreated);
  });
});
