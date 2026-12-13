import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, DrumRackInstrumentSchema, drumPadSourceForVelocity, drumPadSourceIds, entityBase, validateProject, validateProjectIntegrity, validateTransaction, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { drumNoteLabels } from '../../src/renderer/drum-note-labels';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'drum-rack');
  const assets = ['base', 'soft', 'hard'].map(name => ({ ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/' + name + '.wav' } satisfies MediaAsset));
  for (const asset of assets) project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.drumRack = { pads: [{ note: 36, assetId: assets[0].id, gainDb: -3, tuneSemitones: 0.125, chokeGroup: 2 }] }; return { project, device, track, assets, pad: device.drumRack.pads[0] };
}
function bands(assets: ReturnType<typeof fixture>['assets']) { return [{ assetId: assets[2].id, lower: 0.5, upper: 0.8 }, { assetId: assets[1].id, lower: 0, upper: 0.5 }]; }

describe('bounded Drum Rack velocity layer canonical contract', () => {
  it('stores disjoint unsorted bands without reordering or changing pad/clip/media metadata and supports guarded atomic history', () => {
    const { project, device, pad, assets } = fixture(); const before = structuredClone(project), velocityLayers = bands(assets);
    const edit = validateTransaction(transaction(project, 'Set velocity bands', [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads: [{ ...pad, velocityLayers }] } } }]));
    const result = applyProjectTransaction(project, edit); expect(validateProject(result.project).devices[device.id].drumRack!.pads[0]).toEqual({ ...pad, velocityLayers }); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(project).toEqual(before);
    expect(result.project.devices[device.id]).toMatchObject({ revision: 1, updatedBy: edit.actor.id, createdBy: device.createdBy });
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].drumRack).toEqual(device.drumRack);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].drumRack).toEqual(result.project.devices[device.id].drumRack);
    expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
  });
  it('selects touching bounds and gaps independently of array order and includes velocity one only in a band ending there', () => {
    const { pad, assets } = fixture(); pad.velocityLayers = bands(assets); const before = structuredClone(pad);
    for (const [velocity, expected] of [[0, 1], [0.5 - 1e-12, 1], [0.5, 2], [0.8 - 1e-12, 2], [0.8, 0], [1, 0]] as const) expect(drumPadSourceForVelocity(pad, velocity)).toBe(assets[expected].id);
    const reversed = { ...pad, velocityLayers: [...pad.velocityLayers].reverse() }; for (const velocity of [0, 0.2, 0.5, 0.79, 0.8, 0.99, 1]) expect(drumPadSourceForVelocity(reversed, velocity)).toBe(drumPadSourceForVelocity(pad, velocity)); expect(pad).toEqual(before);
    pad.velocityLayers.push({ assetId: assets[2].id, lower: 0.9, upper: 1 }); expect(drumPadSourceForVelocity(pad, 0.85)).toBe(assets[0].id); expect(drumPadSourceForVelocity(pad, 1)).toBe(assets[2].id);
  });
  it('keeps omitted and empty layers implicit and exposes every configured source including unused base/layers', () => {
    const { project, device, pad, assets } = fixture(); const before = structuredClone(project); expect(drumPadSourceForVelocity(pad, 1)).toBe(assets[0].id); expect(validateProject(project).devices[device.id].drumRack!.pads[0].velocityLayers).toBeUndefined();
    const empty = { ...pad, velocityLayers: [] }; expect(drumPadSourceForVelocity(empty, 0.5)).toBe(assets[0].id); expect(DrumRackInstrumentSchema.parse({ pads: [empty] }).pads[0].velocityLayers).toEqual([]); expect(project).toEqual(before);
    pad.velocityLayers = [{ assetId: assets[1].id, lower: 0, upper: 0.5 }, { assetId: assets[2].id, lower: 0.5, upper: 1 }]; expect(drumPadSourceIds(pad)).toEqual([assets[0].id, assets[1].id, assets[2].id]);
  });
  it.each([-0.001, 1.001, NaN, Infinity])('rejects an invalid raw selection velocity %s rather than inferring a fallback', velocity => { const { pad } = fixture(); expect(() => drumPadSourceForVelocity(pad, velocity)).toThrow(/velocity/i); });
  it('accepts eight disjoint layers and refuses a ninth across schema, stored integrity and raw atomic admission', () => {
    const { project, device, pad, assets } = fixture(); pad.velocityLayers = Array.from({ length: 8 }, (_, i) => ({ assetId: assets[i % 3].id, lower: i / 8, upper: (i + 1) / 8 })); expect(validateProject(project).devices[device.id].drumRack!.pads[0].velocityLayers).toHaveLength(8);
    const invalid = Array.from({ length: 9 }, (_, i) => ({ assetId: assets[i % 3].id, lower: i / 9, upper: (i + 1) / 9 })); const subject = structuredClone(project); subject.devices[device.id].drumRack!.pads[0].velocityLayers = invalid; expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
    const before = structuredClone(project); const edit = transaction(project, 'Rollback excessive layers', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [{ ...pad, velocityLayers: invalid }] } } }]); expect(() => applyProjectTransaction(project, edit)).toThrow(/Drum Rack/); expect(project).toEqual(before);
  });
  it.each([
    [{ assetId: 'source', lower: -0.1, upper: 0.5 }], [{ assetId: 'source', lower: 0.5, upper: 1.1 }], [{ assetId: 'source', lower: 0.5, upper: 0.5 }], [{ assetId: 'source', lower: 0.6, upper: 0.5 }],
    [{ assetId: 'source', lower: NaN, upper: 1 }], [{ assetId: 'source', lower: 0, upper: Infinity }], [{ assetId: '', lower: 0, upper: 1 }], [{ assetId: 'source', lower: 0, upper: 1, extra: true }],
    [{ assetId: 'source', lower: 0, upper: 0.6 }, { assetId: 'source', lower: 0.5, upper: 1 }], [{ assetId: 'source', lower: 0, upper: 1 }, { assetId: 'source', lower: 0.1, upper: 0.2 }],
  ].map(velocityLayers => ({ velocityLayers })))('rejects invalid bands $velocityLayers through stored/schema/raw atomic paths without repair', ({ velocityLayers }) => {
    const { project, device, pad, assets } = fixture(); const invalid = velocityLayers.map(layer => ({ ...layer, assetId: layer.assetId === 'source' ? assets[0].id : layer.assetId })); const subject = structuredClone(project); Object.assign(subject.devices[device.id].drumRack!.pads[0], { velocityLayers: invalid }); expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
    const before = structuredClone(project); const edit = transaction(project, 'Rollback invalid layers', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [{ ...pad, velocityLayers: [] }] } } }]); const operation = edit.operations[1]; if (operation.kind !== 'device.update') throw Error('fixture'); Object.assign(operation.changes, { drumRack: { pads: [{ ...pad, velocityLayers: invalid }] } }); expect(() => applyProjectTransaction(project, edit)).toThrow(/Drum Rack/); expect(project).toEqual(before);
  });
  it.each(['missing-layer', 'non-audio-layer', 'missing-base'] as const)('rejects %s even with complete bands and no MIDI hits', variant => {
    const { project, device, pad, assets } = fixture(); if (variant === 'non-audio-layer') project.assets[assets[1].id].kind = 'midi'; const before = structuredClone(project);
    const configured = { ...pad, assetId: variant === 'missing-base' ? 'missing' : pad.assetId, velocityLayers: [{ assetId: variant === 'missing-layer' ? 'missing' : assets[1].id, lower: 0, upper: 1 }] };
    expect(() => applyProjectTransaction(project, transaction(project, 'Invalid reference', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [configured] } } }]))).toThrow(/Drum Rack/); expect(project).toEqual(before);
  });
  it('protects unused base and layers from deletion, removes only detached references and restores them through inverse history', () => {
    const { project, device, pad, assets } = fixture(); pad.velocityLayers = [{ assetId: assets[1].id, lower: 0, upper: 1 }];
    for (const asset of assets.slice(0, 2)) expect(() => applyProjectTransaction(project, transaction(project, 'Delete referenced source', [{ kind: 'asset.delete', assetId: asset.id }]))).toThrow('Asset is still referenced');
    const edit = transaction(project, 'Remove layer and its unused source', [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads: [{ ...pad, velocityLayers: [] }] } } }, { kind: 'asset.delete', assetId: assets[1].id }]); const result = applyProjectTransaction(project, edit); expect(result.project.assets[assets[1].id]).toBeUndefined(); expect(result.project.devices[device.id].drumRack!.pads[0]).toEqual({ ...pad, velocityLayers: [] });
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.assets[assets[1].id]).toEqual({ ...assets[1], revision: assets[1].revision + 1, updatedBy: edit.actor.id, updatedAt: expect.any(String) }); expect(Date.parse(undo.assets[assets[1].id].updatedAt)).toBeGreaterThanOrEqual(Date.parse(assets[1].updatedAt)); expect(undo.devices[device.id].drumRack).toEqual(device.drumRack); expect(() => validateProjectIntegrity(undo)).not.toThrow();
  });
  it('names base plus configured velocity layers in MIDI pad labels without rewriting any project state', () => { const { project, track, pad, assets } = fixture(); pad.velocityLayers = bands(assets); const before = structuredClone(project); expect(drumNoteLabels(project, track.id)!.get(36)).toBe('base.wav · 2 velocity layers'); expect(project).toEqual(before); });
});
