import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, DRUM_RACK_GAIN_PARAMETER, validateProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { automationParameter, deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';

function fixture() { const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'drum-rack'); device.parameters = {}; device.drumRack = { pads: [] }; project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id); return { project, device, target: { kind: 'device' as const, deviceId: device.id, parameterId: 'gain' } }; }
describe('Drum Rack global gain authoring', () => {
  it('reads a legacy zero default and creates a guarded lane without rewriting the device', () => {
    const { project, device, target } = fixture(); const before = structuredClone(project); const parameter = automationParameter(project, device.trackId, target)!; expect(parameter).toMatchObject({ current: 0, min: -48, max: 12, unit: 'dB', step: 0.1, deviceRevision: 0 }); expect(deviceAutomationTargets(project, device.trackId).map(value => value.parameter.label)).toEqual(['Drum Rack 1 · Gain']);
    const lane = makeDeviceAutomation(project, device.trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.8); const edit = guardAutomationDevice(transaction(project, 'Add gain', [{ kind: 'automation.lane.add', lane }]), parameter); const result = applyProjectTransaction(project, validateTransaction(edit)); expect(validateProject(result.project).devices[device.id]).toEqual(device); expect(result.patches.some(patch => patch.path[0] === 'devices')).toBe(false); expect(project).toEqual(before);
  });
  it('materializes only global gain, retains rack settings and restores absence through history', () => {
    const { project, device } = fixture(); const edit = transaction(project, 'Gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }]); const result = applyProjectTransaction(project, edit); expect(result.project.devices[device.id].parameters).toEqual({ gain: { ...DRUM_RACK_GAIN_PARAMETER, value: -6 } }); expect(result.project.devices[device.id].drumRack).toEqual(device.drumRack); expect(result.project.devices[device.id].revision).toBe(1);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual({}); const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].parameters.gain.value).toBe(-6); expect(() => applyProjectTransaction(result.project, edit)).toThrow(/revision/);
  });
  it('rejects hard/narrow bounds and unknown parameters without materializing them', () => {
    const { project, device, target } = fixture(); for (const value of [-48.001, 12.001, NaN, Infinity]) expect(() => applyProjectTransaction(project, transaction(project, 'Invalid gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value }]))).toThrow(); expect(device.parameters).toEqual({});
    device.parameters.gain = { ...DRUM_RACK_GAIN_PARAMETER, min: -12, max: 6, value: -3 }; const lane = makeDeviceAutomation(project, device.trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.5); expect(() => applyProjectTransaction(project, transaction(project, 'Beyond authored bounds', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: 7 }]))).toThrow();
    Object.assign(device.parameters.gain, { min: -3.12345, max: -3.12345, value: -3.12345, defaultValue: -3.12345 }); const fixed = makeDeviceAutomation(project, device.trackId, target); expect(fixed.points[fixed.pointOrder[0]].value).toBe(0); device.parameters.gain.automatable = false; expect(deviceAutomationDescriptor(device, 'gain')).toBeUndefined();
    for (const parameterId of ['attack', 'release', 'choke', 'padGain']) { expect(deviceAutomationDescriptor(device, parameterId)).toBeUndefined(); expect(() => applyProjectTransaction(project, transaction(project, 'Unknown', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: 0 }]))).toThrow('does not exist'); }
  });
});
