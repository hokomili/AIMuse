import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, SAMPLER_PARAMETERS, validateProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { automationParameter, deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';

function fixture() { const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'sampler'); device.parameters = {}; project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id); return { project, device }; }
describe('Sampler automation descriptors and legacy editing', () => {
  it('exposes all legacy controls without mutating the project', () => {
    const { project, device } = fixture(); const before = structuredClone(project); const choices = deviceAutomationTargets(project, device.trackId);
    expect(choices.map(value => value.parameter)).toMatchObject([{ min: -48, max: 12, current: 0, unit: 'dB' }, { min: 0, max: 5, current: 0.005, unit: 's', step: 0.0001 }, { min: 0, max: 10, current: 0.2, unit: 's', step: 0.001 }]);
    for (const { target, parameter } of choices) { const lane = makeDeviceAutomation(project, device.trackId, target); const edit = guardAutomationDevice(transaction(project, 'Add lane', [{ kind: 'automation.lane.add', lane }]), parameter); const after = applyProjectTransaction(project, validateTransaction(edit)); expect(validateProject(after.project).devices[device.id].parameters).toEqual({}); expect(after.project.devices[device.id]).toEqual(device); }
    expect(project).toEqual(before);
  });
  it.each(['gain', 'attack', 'release'] as const)('materializes only %s, guards bounds and retains undo/redo', parameterId => {
    const { project, device } = fixture(); const descriptor = SAMPLER_PARAMETERS[parameterId]; const value = (descriptor.min + descriptor.max) / 2;
    const edit = transaction(project, 'Set parameter', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value, expectedRevision: 0 }]); const result = applyProjectTransaction(project, validateTransaction(edit)); expect(result.project.devices[device.id].parameters).toEqual({ [parameterId]: { ...descriptor, value } }); expect(result.project.devices[device.id].revision).toBe(1);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual({}); const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].parameters[parameterId].value).toBe(value);
    for (const invalid of [descriptor.min - 0.001, descriptor.max + 0.001, NaN, Infinity]) expect(() => applyProjectTransaction(project, transaction(project, 'Invalid', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: invalid, expectedRevision: 0 }]))).toThrow(); expect(project.devices[device.id].parameters).toEqual({});
    expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
  });
  it('preserves narrower/fixed authored ranges and excludes malformed or unknown descriptors', () => {
    const { project, device } = fixture(); device.parameters = { attack: { ...SAMPLER_PARAMETERS.attack, min: 0.01, max: 0.03, value: 0.02, defaultValue: 0.02 }, release: { ...SAMPLER_PARAMETERS.release, min: 0.12345, max: 0.12345, value: 0.12345, defaultValue: 0.12345 } };
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'attack' }; expect(automationParameter(project, device.trackId, target)).toMatchObject({ min: 0.01, max: 0.03 }); const lane = makeDeviceAutomation(project, device.trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBeCloseTo(0.5, 14);
    expect(() => applyProjectTransaction(project, transaction(project, 'Beyond narrowed range', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'attack', value: 0.04 }]))).toThrow(); expect(deviceAutomationDescriptor(device, 'release')?.min).toBe(0.12345);
    device.parameters.attack.automatable = false; expect(deviceAutomationDescriptor(device, 'attack')).toBeUndefined(); expect(deviceAutomationDescriptor(device, 'cutoff')).toBeUndefined(); expect(() => applyProjectTransaction(project, transaction(project, 'Unknown', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'cutoff', value: 1000 }]))).toThrow('does not exist');
  });
});
