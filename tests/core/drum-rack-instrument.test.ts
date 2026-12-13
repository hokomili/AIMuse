import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, validateProject, validateProjectIntegrity, validateTransaction, type AIMuseProject, type Device, type MediaAsset, type ProjectOperation } from '@aimuse/core';

function edit(project: AIMuseProject, operations: ProjectOperation[]) {
  return validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Drum pads', createdAt: nowIso(), operations });
}
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Hit.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/hit.wav' };
  const device: Device = { ...entityBase('device'), name: 'Drum Rack', trackId: track.id, format: 'builtin', builtinKind: 'drum-rack', bypassed: false, degraded: false, latencySamples: 0, parameters: {} };
  return { project: applyProjectTransaction(project, edit(project, [{ kind: 'asset.add', asset }, { kind: 'device.add', device }])).project, device, asset, track };
}
describe('Drum Rack source mapping', () => {
  it('keeps legacy empty devices and commits distinct shared-source pads with inverse undo', () => {
    const { project, device, asset } = fixture(); expect(validateProject(project).devices[device.id].drumRack).toBeUndefined();
    const drumRack = { pads: [{ note: 0, assetId: asset.id }, { note: 127, assetId: asset.id, gainDb: -6 }] };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack } }]));
    expect(validateProject(result.project).devices[device.id].drumRack).toEqual(drumRack);
    expect(() => applyProjectTransaction(result.project, edit(result.project, [{ kind: 'asset.delete', assetId: asset.id }]))).toThrow('Asset is still referenced');
    expect(() => applyProjectTransaction(result.project, edit(result.project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads: [] } } }]))).toThrow(/revision/i);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo pads', 'undo');
    expect(undo.devices[device.id].drumRack).toBeUndefined();
    const removed = applyProjectTransaction(result.project, edit(result.project, [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [] } } }, { kind: 'asset.delete', assetId: asset.id }]));
    expect(removed.project.assets[asset.id]).toBeUndefined();
    const restored = applyHistoryPatches(removed.project, removed.inversePatches, HUMAN_ACTOR, 'Undo removal', 'undo'); expect(restored.devices[device.id].drumRack).toEqual(drumRack); expect(() => validateProjectIntegrity(restored)).not.toThrow();
  });
  it.each(['missing', 'midi', 'wrong-device'] as const)('rejects %s bindings without mutation', variant => {
    const { project, device, asset } = fixture(); const subject = structuredClone(project);
    if (variant === 'midi') subject.assets[asset.id].kind = 'midi'; if (variant === 'wrong-device') subject.devices[device.id].builtinKind = 'sampler';
    const before = structuredClone(subject);
    expect(() => applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [{ note: 36, assetId: variant === 'missing' ? 'missing' : asset.id }] } } }]))).toThrow(/Drum Rack/);
    expect(subject).toEqual(before);
  });
  it.each([{ note: -1 }, { note: 128 }, { note: 36.5 }, { gainDb: 13 }, { gainDb: NaN }, { extra: true }])('rejects invalid pad %j across schema and stored integrity', invalid => {
    const { project, asset, device } = fixture(); const subject = structuredClone(project);
    Object.assign(subject.devices[device.id], { drumRack: { pads: [{ note: 36, assetId: asset.id, ...invalid }] } });
    expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
  });
  it('rejects duplicate notes and malformed existing devices on removal/parameter/cascade paths', () => {
    const { project, asset, device, track } = fixture(); const subject = structuredClone(project);
    subject.devices[device.id].drumRack = { pads: [{ note: 36, assetId: asset.id }, { note: 36, assetId: asset.id }] };
    expect(() => validateProject(subject)).toThrow();
    for (const operation of [{ kind: 'device.update', deviceId: device.id, changes: { name: 'Rename' } }, { kind: 'device.delete', deviceId: device.id }, { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: 0 }, { kind: 'track.delete', trackId: track.id, cascade: true }] satisfies ProjectOperation[]) {
      expect(() => applyProjectTransaction(subject, edit(subject, [operation]))).toThrow(/Drum Rack/);
    }
  });
  it('stores fractional pad tuning with independent shared-source pads through guarded history without changing MIDI or media', () => {
    const { project, device, asset } = fixture(); const before = structuredClone(project);
    const drumRack = { pads: [{ note: 0, assetId: asset.id, tuneSemitones: -48 }, { note: 36, assetId: asset.id, gainDb: -6, tuneSemitones: 0.25 }, { note: 127, assetId: asset.id, tuneSemitones: 48 }] };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack } }]));
    expect(validateProject(result.project).devices[device.id].drumRack).toEqual(drumRack); expect(result.project.assets).toEqual(before.assets); expect(result.project.clips).toEqual(before.clips); expect(project).toEqual(before);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo tuning', 'undo'); expect(undo.devices[device.id].drumRack).toBeUndefined();
    const redo = applyHistoryPatches(undo, result.patches, HUMAN_ACTOR, 'Redo tuning', 'redo'); expect(validateProject(redo).devices[device.id].drumRack).toEqual(drumRack);
    expect(() => applyProjectTransaction(result.project, edit(result.project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads: [] } } }]))).toThrow(/revision/i);
  });
  it('preserves implicit legacy tuning and an explicit zero without rewriting other pad metadata', () => {
    const { project, device, asset } = fixture(); const drumRack = { pads: [{ note: 36, assetId: asset.id, gainDb: -3 }, { note: 38, assetId: asset.id, tuneSemitones: 0 }] };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, changes: { drumRack } }])); expect(validateProject(result.project).devices[device.id].drumRack).toEqual(drumRack);
  });
  it.each([-48.001, 48.001, NaN, Infinity, '1', null])('rejects invalid tuning %j through schema, integrity and raw atomic admission', tuneSemitones => {
    const { project, asset, device } = fixture(); const before = structuredClone(project); const pads = [{ note: 36, assetId: asset.id, tuneSemitones }];
    const subject = structuredClone(project); Object.assign(subject.devices[device.id], { drumRack: { pads } }); expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
    const transaction = edit(project, [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [] } } }]);
    const operation = transaction.operations[1]; if (operation.kind !== 'device.update') throw new Error('Unexpected fixture operation.'); Object.assign(operation.changes, { drumRack: { pads } });
    expect(() => applyProjectTransaction(project, transaction)).toThrow(/Drum Rack/); expect(project).toEqual(before);
  });

  it('stores optional choke groups with tuning and independent shared-source pads through guarded history', () => {
    const { project, device, asset } = fixture(); const before = structuredClone(project);
    const drumRack = { pads: [{ note: 0, assetId: asset.id, chokeGroup: 0 }, { note: 36, assetId: asset.id, gainDb: -6, tuneSemitones: 0.25, chokeGroup: 16 }, { note: 127, assetId: asset.id, chokeGroup: 16 }] };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack } }])); expect(validateProject(result.project).devices[device.id].drumRack).toEqual(drumRack); expect(result.project.assets).toEqual(before.assets); expect(project).toEqual(before);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo choke groups', 'undo'); expect(undo.devices[device.id].drumRack).toBeUndefined();
    const redo = applyHistoryPatches(undo, result.patches, HUMAN_ACTOR, 'Redo choke groups', 'redo'); expect(validateProject(redo).devices[device.id].drumRack).toEqual(drumRack);
  });

  it.each([-1, 17, 0.5, NaN, Infinity, '1', null])('rejects invalid choke group %j through schema, integrity and raw atomic admission', chokeGroup => {
    const { project, asset, device } = fixture(); const before = structuredClone(project); const pads = [{ note: 36, assetId: asset.id, chokeGroup }];
    const subject = structuredClone(project); Object.assign(subject.devices[device.id], { drumRack: { pads } }); expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Drum Rack/);
    const transaction = edit(project, [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [] } } }]); const operation = transaction.operations[1]; if (operation.kind !== 'device.update') throw new Error('Unexpected fixture operation.'); Object.assign(operation.changes, { drumRack: { pads } }); expect(() => applyProjectTransaction(project, transaction)).toThrow(/Drum Rack/); expect(project).toEqual(before);
  });

});
