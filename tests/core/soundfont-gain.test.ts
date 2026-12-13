import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, SOUNDFONT_GAIN_PARAMETER, validateProjectIntegrity, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { automationParameter, deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';

function fixture(legacy = true) {
  const empty = createProject('song', 'SoundFont gain'); const device = makeBuiltinDevice(empty.trackOrder[0], 'soundfont');
  if (legacy) device.parameters = {};
  const project = structuredClone(applyProjectTransaction(empty, transaction(empty, 'Add SoundFont', [{ kind: 'device.add', device }])).project);
  return { project, device: project.devices[device.id], target: { kind: 'device' as const, deviceId: device.id, parameterId: 'gain' } };
}

describe('SoundFont gain compatibility and authoring', () => {
  it('offers the legacy 0 dB default and creates a guarded lane without rewriting the device', () => {
    const { project, device, target } = fixture(); const before = structuredClone(project);
    const parameter = automationParameter(project, device.trackId, target)!;
    expect(parameter).toMatchObject({ min: -48, max: 12, current: 0, unit: 'dB', step: 0.1, deviceRevision: 0 });
    expect(deviceAutomationTargets(project, device.trackId).map(value => value.parameter.label)).toEqual(['SoundFont 1 · Gain']);
    const lane = makeDeviceAutomation(project, device.trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.8); expect(project).toEqual(before);
    const edit = guardAutomationDevice(transaction(project, 'Automate Gain', [{ kind: 'automation.lane.add', lane }]), parameter);
    const result = applyProjectTransaction(project, validateTransaction(edit)); validateProjectIntegrity(result.project);
    expect(result.project.devices[device.id]).toEqual(device); expect(result.patches.some(patch => patch.path[0] === 'devices')).toBe(false);
    expect(renderAutomation(result.project, result.project.tracks[device.trackId]).devices.get(device.id)!.readers.gain!(0, 0)).toBe(0);
    const restored = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches);
    expect(restored.devices[device.id]).toEqual(device); expect(restored.automationLanes).toEqual({});
  });
  it('materializes only the edited gain and restores absence through undo/redo', () => {
    const { project, device } = fixture(); const edit = transaction(project, 'Set Gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }]);
    const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(result.project.devices[device.id].parameters).toEqual({ gain: { ...SOUNDFONT_GAIN_PARAMETER, value: -6 } }); expect(result.project.devices[device.id].revision).toBe(1); expect(project.devices[device.id].parameters).toEqual({});
    const undone = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undone.devices[device.id].parameters).toEqual({});
    const redone = applyHistoryPatches(undone, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redone.devices[device.id].parameters.gain.value).toBe(-6); validateProjectIntegrity(redone);
  });
  it.each([-48.01, 12.01, NaN, Infinity])('rejects invalid legacy gain %s without materializing it', value => {
    const { project, device } = fixture(); const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Bad gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value, expectedRevision: 0 }]))).toThrow(); expect(project).toEqual(before);
  });
  it('honors authored narrow/fixed ranges and rejects stale edits', () => {
    const { project, device, target } = fixture(false); Object.assign(device.parameters.gain, { min: -12, max: 6, value: -3 });
    const lane = makeDeviceAutomation(project, device.trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.5);
    for (const [value, expectedRevision] of [[7, 0], [-4, 1]]) expect(() => applyProjectTransaction(project, transaction(project, 'Rejected', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value, expectedRevision }]))).toThrow();
    const after = applyProjectTransaction(project, transaction(project, 'Narrow edit', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -4, expectedRevision: 0 }])).project;
    expect(after.devices[device.id].parameters.gain).toMatchObject({ min: -12, max: 6, value: -4 });
    Object.assign(device.parameters.gain, { min: -3.12345, max: -3.12345, value: -3.12345, defaultValue: -3.12345 }); const fixed = makeDeviceAutomation(project, device.trackId, target); expect(fixed.points[fixed.pointOrder[0]].value).toBe(0); expect(deviceAutomationDescriptor(device, 'gain')?.min).toBe(-3.12345);
  });
  it('never hides a malformed authored descriptor behind the default', () => {
    const { device } = fixture(false); const original = { ...device.parameters.gain };
    for (const changes of [{ min: -49 }, { max: 13 }, { automatable: false }, { id: 'wrong' }, { value: NaN }]) { device.parameters.gain = { ...original, ...changes }; expect(deviceAutomationDescriptor(device, 'gain')).toBeUndefined(); }
  });
  it('limits implicit descriptors and materialization to builtin SoundFont gain', () => {
    const { project, device } = fixture(); expect(deviceAutomationDescriptor(device, 'width')).toBeUndefined();
    expect(() => applyProjectTransaction(project, transaction(project, 'Unknown', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'width', value: 1 }]))).toThrow('does not exist');
    device.builtinKind = 'utility'; delete device.soundfont; expect(deviceAutomationDescriptor(device, 'gain')).toBeUndefined();
    expect(() => applyProjectTransaction(project, transaction(project, 'Missing', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: 0 }]))).toThrow('does not exist');
  });
});
