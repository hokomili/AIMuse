import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, createTrack, entityBase, HUMAN_ACTOR, nowIso, validateProject, validateProjectIntegrity, validateTransaction, type AIMuseProject, type Device, type MediaAsset, type ProjectOperation } from '@aimuse/core';

function edit(project: AIMuseProject, operations: ProjectOperation[]) {
  return validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Sampler edit', createdAt: nowIso(), operations });
}
function fixture() {
  const base = createProject('song'); const track = base.tracks[base.trackOrder[0]];
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Sample.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/fixture/sample.wav', sampleRate: 48000, channels: 1, durationSamples: 10 };
  const device: Device = { ...entityBase('device'), trackId: track.id, name: 'Sampler', format: 'builtin', builtinKind: 'sampler', bypassed: false, degraded: false, latencySamples: 0, parameters: { gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 12, automatable: false } } };
  const project = applyProjectTransaction(base, edit(base, [{ kind: 'asset.add', asset }, { kind: 'device.add', device }])).project;
  return { project, asset, device, track };
}

describe('Sampler instrument contract', () => {
  it('guards an initial source selection without changing the source and preserves undo and redo', () => {
    const { project, asset, device } = fixture(); const before = structuredClone(project);
    const sampler = { assetId: asset.id, rootNote: 48, sourceStartSample: 2, sourceDurationSamples: 5, reverse: true, loopEnabled: true };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sampler } }]));
    expect(result.project.devices[device.id]).toMatchObject({ sampler, revision: 1 }); expect(result.project.assets).toEqual(before.assets); expect(project).toEqual(before);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo guarded sample', 'undo');
    expect(undone.devices[device.id].sampler).toBeUndefined(); expect(undone.assets).toEqual(before.assets);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo guarded sample', 'redo');
    expect(validateProject(redone).devices[device.id].sampler).toEqual(sampler); expect(redone.assets).toEqual(before.assets);
  });
  it('guards the newly selected asset instead of the previously configured source', () => {
    const { project, asset, device } = fixture(); const second: MediaAsset = { ...asset, ...entityBase('asset'), name: 'Second.wav' };
    const subject = structuredClone(applyProjectTransaction(project, edit(project, [{ kind: 'asset.add', asset: second }, { kind: 'device.update', deviceId: device.id, changes: { sampler: { assetId: asset.id, rootNote: 60 } } }])).project);
    subject.assets[asset.id].revision = 7; subject.assets[second.id].revision = 2; const before = structuredClone(subject);
    const changes = { sampler: { assetId: second.id, rootNote: 36 } };
    expect(() => applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 1, expectedAssetRevision: 7, changes }]))).toThrow('Sampler source asset changed from revision 7 to 2.');
    expect(subject).toEqual(before);
    const result = applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 1, expectedAssetRevision: 2, changes }]));
    expect(result.project.devices[device.id].sampler).toEqual(changes.sampler); expect(result.project.assets).toEqual(before.assets);
  });
  it('guards the current configured source when the update does not replace its mapping', () => {
    const { project, asset, device } = fixture(); const subject = structuredClone(applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { assetId: asset.id, rootNote: 60 } } }])).project);
    subject.assets[asset.id].revision = 3; const before = structuredClone(subject);
    expect(() => applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 1, expectedAssetRevision: 0, changes: { name: 'Renamed' } }]))).toThrow('Sampler source asset changed from revision 0 to 3.');
    expect(subject).toEqual(before);
    const result = applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 1, expectedAssetRevision: 3, changes: { name: 'Renamed' } }]));
    expect(result.project.devices[device.id]).toMatchObject({ name: 'Renamed', sampler: before.devices[device.id].sampler }); expect(result.project.assets).toEqual(before.assets);
  });
  it.each(['missing', 'revision'] as const)('rejects a %s source after an earlier operation without partially committing the batch', variant => {
    const { project: original, asset, device } = fixture(); const project = structuredClone(original); if (variant === 'missing') delete project.assets[asset.id]; else project.assets[asset.id].revision = 2;
    const before = structuredClone(project); const operations: ProjectOperation[] = [{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sampler: { assetId: asset.id, rootNote: 60 } } }];
    expect(() => applyProjectTransaction(project, edit(project, operations))).toThrow(variant === 'missing' ? 'Sampler source asset does not exist.' : 'Sampler source asset changed from revision 0 to 2.');
    expect(project).toEqual(before);
  });
  it.each(['sampler', 'utility', 'soundfont', 'drum-rack'] as const)('refuses a source guard on an unconfigured %s device', kind => {
    const { project: original, device } = fixture(); const project = structuredClone(original); project.devices[device.id].builtinKind = kind; const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedAssetRevision: 0, changes: { name: 'Must not apply' } }]))).toThrow('Source-asset revision guards require a configured Sampler.');
    expect(project).toEqual(before);
  });
  it('checks device drift first and retains historical behavior when the asset guard is omitted', () => {
    const { project: original, asset, device } = fixture(); const project = structuredClone(original); project.devices[device.id].revision = 2; project.assets[asset.id].revision = 4; const before = structuredClone(project);
    const changes = { sampler: { assetId: asset.id, rootNote: 60 } };
    expect(() => applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes }]))).toThrow('Device changed from revision 0 to 2.'); expect(project).toEqual(before);
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 2, changes }]));
    expect(result.project.devices[device.id]).toMatchObject({ revision: 3, sampler: changes.sampler }); expect(result.project.assets).toEqual(before.assets);
  });
  it.each([-1, 0.5, Infinity, '0', null])('rejects malformed source revision %j at transaction admission', expectedAssetRevision => {
    const { project, device } = fixture(); const before = structuredClone(project);
    expect(() => edit(project, [{ kind: 'device.update', deviceId: device.id, expectedAssetRevision, changes: { name: 'Invalid' } } as ProjectOperation])).toThrow(); expect(project).toEqual(before);
  });
  it('persists optional source-frame bounds and reverse through guarded edits and undo', () => {
    const { project, device, asset } = fixture();
    const settings = { assetId: asset.id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 5, reverse: true, loopEnabled: true };
    const changed = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler: settings } }]));
    expect(validateProject(changed.project).devices[device.id].sampler).toEqual(settings);
    const reset = applyProjectTransaction(changed.project, edit(changed.project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 1, changes: { sampler: { assetId: asset.id, rootNote: 60 } } }]));
    expect(reset.project.devices[device.id].sampler).toEqual({ assetId: asset.id, rootNote: 60 });
    const undo = applyHistoryPatches(reset.project, reset.inversePatches, HUMAN_ACTOR, 'Restore range', 'undo');
    expect(undo.devices[device.id].sampler).toEqual(settings);
  });
  it.each([{ sourceStartSample: -1 }, { sourceStartSample: 1.5 }, { sourceDurationSamples: 0 }, { sourceDurationSamples: Infinity }, { sourceStartSample: Number.MAX_SAFE_INTEGER, sourceDurationSamples: 1 }, { reverse: 1 }, { loopEnabled: 1 }])('rejects invalid source selection %j across schema and stored integrity', invalid => {
    const { project, asset, device } = fixture(); const subject = structuredClone(project);
    Object.assign(subject.devices[device.id], { sampler: { assetId: asset.id, rootNote: 60, ...invalid } });
    expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Sampler/);
  });
  it('retains unconfigured legacy devices and applies an undoable source/root choice', () => {
    const { project, asset, device } = fixture(); expect(validateProject(project).devices[device.id].sampler).toBeUndefined();
    const settings = { assetId: asset.id, rootNote: 60 };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler: settings } }]));
    expect(validateProject(result.project).devices[device.id].sampler).toEqual(settings);
    expect(result.project.devices[device.id].revision).toBe(1);
    expect(result.project.devices[device.id].parameters).toEqual(device.parameters);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo sample', 'undo');
    expect(undo.devices[device.id].sampler).toBeUndefined(); expect(validateProject(undo).assets[asset.id]).toEqual(project.assets[asset.id]);
    const stale = edit(result.project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { sampler: { assetId: asset.id, rootNote: 48 } } }]);
    expect(() => applyProjectTransaction(result.project, stale)).toThrow(/revision/i);
  });
  it.each([0, 127])('accepts root note %i and protects live sample references from deletion', rootNote => {
    const { project, asset, device } = fixture();
    const configured = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { assetId: asset.id, rootNote } } }])).project;
    expect(() => applyProjectTransaction(configured, edit(configured, [{ kind: 'asset.delete', assetId: asset.id }]))).toThrow('Asset is still referenced.');
    const removed = applyProjectTransaction(configured, edit(configured, [{ kind: 'device.delete', deviceId: device.id }, { kind: 'asset.delete', assetId: asset.id }]));
    expect(removed.project.assets[asset.id]).toBeUndefined();
    const restored = applyHistoryPatches(removed.project, removed.inversePatches, HUMAN_ACTOR, 'Undo removal', 'undo');
    expect(restored.devices[device.id].sampler).toEqual({ assetId: asset.id, rootNote }); expect(() => validateProjectIntegrity(restored)).not.toThrow();
  });
  it('rejects non-audio, missing and wrong-device bindings atomically', () => {
    const { project, asset, device } = fixture();
    for (const variant of ['missing', 'midi', 'wrong-device'] as const) {
      const subject = structuredClone(project);
      if (variant === 'midi') subject.assets[asset.id].kind = 'midi';
      if (variant === 'wrong-device') subject.devices[device.id].builtinKind = 'utility';
      const before = structuredClone(subject);
      expect(() => applyProjectTransaction(subject, edit(subject, [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { assetId: variant === 'missing' ? 'missing' : asset.id, rootNote: 60 } } }]))).toThrow(/Sampler/);
      expect(subject).toEqual(before);
    }
  });
  it('shares strict settings validation across schema and stored integrity', () => {
    const { project, asset, device } = fixture();
    for (const settings of [{ assetId: '', rootNote: 60 }, { assetId: asset.id, rootNote: -1 }, { assetId: asset.id, rootNote: 128 }, { assetId: asset.id, rootNote: 60.5 }, { assetId: asset.id, rootNote: 60, loop: true }]) {
      const subject = structuredClone(project); Object.assign(subject.devices[device.id], { sampler: settings });
      expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Sampler/);
    }
  });
  it('rejects malformed settings on existing-target and cascade paths without cleanup', () => {
    const { project, asset, device, track } = fixture(); const destination = createTrack('instrument', 'Destination', '#112233');
    const corrupt = structuredClone(applyProjectTransaction(project, edit(project, [{ kind: 'track.add', track: destination }])).project);
    corrupt.devices[device.id].sampler = { assetId: asset.id, rootNote: 128 };
    const operations: ProjectOperation[] = [
      { kind: 'device.update', deviceId: device.id, changes: { name: 'Renamed' } },
      { kind: 'device.move', deviceId: device.id, trackId: destination.id, index: 0 },
      { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6 },
      { kind: 'device.delete', deviceId: device.id },
      { kind: 'track.delete', trackId: track.id, cascade: true },
    ];
    const before = structuredClone(corrupt);
    for (const operation of operations) { expect(() => applyProjectTransaction(corrupt, edit(corrupt, [operation]))).toThrow(/Sampler/); expect(corrupt).toEqual(before); }
  });
  it('stores a guarded loop crossfade through ordinary history without changing source metadata', () => {
    const { project, asset, device } = fixture(); const before = structuredClone(project);
    const sampler = { assetId: asset.id, rootNote: 48, sourceStartSample: 1, sourceDurationSamples: 9, reverse: true, loopEnabled: true, loopCrossfadeSamples: 4 };
    const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sampler } }]));
    expect(validateProject(result.project).devices[device.id]).toMatchObject({ sampler, revision: 1 }); expect(result.project.assets).toEqual(before.assets); expect(project).toEqual(before);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo crossfade', 'undo'); expect(undone.devices[device.id].sampler).toBeUndefined();
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo crossfade', 'redo'); expect(validateProject(redone).devices[device.id].sampler).toEqual(sampler); expect(redone.assets).toEqual(before.assets);
  });
  it('keeps legacy crossfade omission implicit and retains an explicit zero while looping is off', () => {
    const { project, asset, device } = fixture();
    for (const sampler of [{ assetId: asset.id, rootNote: 60 }, { assetId: asset.id, rootNote: 60, loopEnabled: false, sourceDurationSamples: 1, loopCrossfadeSamples: 0 }]) {
      const result = applyProjectTransaction(project, edit(project, [{ kind: 'device.update', deviceId: device.id, changes: { sampler } }]));
      expect(validateProject(result.project).devices[device.id].sampler).toEqual(sampler);
    }
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '4', null, 5])('refuses invalid crossfade %j at schema and stored-integrity admission', loopCrossfadeSamples => {
    const { project, asset, device } = fixture(); const subject = structuredClone(project);
    Object.assign(subject.devices[device.id], { sampler: { assetId: asset.id, rootNote: 60, sourceDurationSamples: 9, loopCrossfadeSamples } });
    expect(() => validateProject(subject)).toThrow(); expect(() => validateProjectIntegrity(subject)).toThrow(/Sampler/);
  });
  it('rejects a too-short replacement range atomically on the raw reducer path while retaining its crossfade', () => {
    const { project, asset, device } = fixture(); const before = structuredClone(project);
    const transaction = edit(project, [{ kind: 'project.rename', name: 'Must not apply' }, { kind: 'device.update', deviceId: device.id, changes: { sampler: { assetId: asset.id, rootNote: 60, sourceDurationSamples: 9 } } }]);
    const operation = transaction.operations[1]; if (operation.kind !== 'device.update') throw new Error('Unexpected fixture operation.');
    operation.changes.sampler = { assetId: asset.id, rootNote: 60, sourceDurationSamples: 7, loopCrossfadeSamples: 4 };
    expect(() => applyProjectTransaction(project, transaction)).toThrow(/Sampler/); expect(project).toEqual(before);
  });

});
