import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, automatedSynthWaveform, createProject, validateProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { deviceAutomationDescriptor, synthWaveformAutomationUpgrade } from '../../src/common/device-automation-parameters';

function fixture() {
  const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'subtractive-synth');
  project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id); return { project, device };
}

describe('Muse Synth waveform automation descriptors', () => {
  it('exposes waveform shape automation with a held initial point without materializing a legacy descriptor', () => {
    const { project, device } = fixture(); delete device.parameters.waveform; const before = structuredClone(project);
    const choice = deviceAutomationTargets(project, device.trackId).find(choice => choice.target.parameterId === 'waveform');
    expect(choice).toBeDefined(); expect(choice!.parameter).toMatchObject({ current: 0, min: 0, max: 2, unit: 'Shape index', step: 0.01 });
    const lane = makeDeviceAutomation(project, device.trackId, choice!.target);
    expect(lane.points[lane.pointOrder[0]]).toMatchObject({ value: 0, curve: 'hold' });
    const edit = guardAutomationDevice(transaction(project, 'Add waveform lane', [{ kind: 'automation.lane.add', lane }]), choice!.parameter);
    expect(edit.operations[0]).toMatchObject({ expectedDeviceRevision: 0 }); const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(validateProject(result.project).devices[device.id].parameters.waveform).toBeUndefined(); expect(project).toEqual(before);
  });
  it('preserves explicit static opt-outs and materializes only an edited missing legacy waveform', () => {
    const { project, device } = fixture(); device.parameters.waveform.automatable = false;
    const edit = transaction(project, 'Static shape', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 2, expectedRevision: 0 }]);
    const changed = applyProjectTransaction(project, validateTransaction(edit)); expect(changed.project.devices[device.id].parameters.waveform).toMatchObject({ value: 2, automatable: false }); expect(deviceAutomationDescriptor(changed.project.devices[device.id], 'waveform')).toBeUndefined();
    delete device.parameters.waveform; delete device.parameters.decay; delete device.parameters.sustain; const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(result.project.devices[device.id].parameters.waveform).toMatchObject({ value: 2, min: 0, max: 2, automatable: true }); expect(result.project.devices[device.id].parameters.decay).toBeUndefined(); expect(result.project.devices[device.id].parameters.sustain).toBeUndefined();
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual(device.parameters);
  });
  it('explicitly enables only waveform with unchanged descriptor metadata, reversible history and captured conflict guards', () => {
    const { project, device } = fixture(); Object.assign(device.parameters.waveform, { automatable: false, min: 0.25, max: 1.8, value: 1, defaultValue: 1 }); device.parameters.decay.automatable = false; const before = structuredClone(device);
    const operations = synthWaveformAutomationUpgrade(device)!; expect(operations).toEqual([{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 1, enableAutomation: true, expectedRevision: 0 }]); expect(device).toEqual(before);
    const edit = transaction(project, 'Enable waveform', operations); const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(result.project.devices[device.id].parameters).toEqual({ ...before.parameters, waveform: { ...before.parameters.waveform, automatable: true } }); expect(synthWaveformAutomationUpgrade(result.project.devices[device.id])).toBeUndefined();
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual(before.parameters);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].parameters).toEqual(result.project.devices[device.id].parameters);
    const newer = applyProjectTransaction(project, transaction(project, 'Peer cutoff', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'cutoff', value: 440, expectedRevision: 0 }])).project;
    expect(() => applyProjectTransaction(newer, edit)).toThrow(/revision/); expect(newer.devices[device.id].parameters.waveform.automatable).toBe(false); expect(newer.devices[device.id].parameters.cutoff.value).toBe(440);
  });
  it.each([{ min: -1 }, { max: 3 }, { value: 0.5 }, { id: 'other' }, { value: NaN }, { min: 1.1, max: 1.9, value: 1.5 }])('omits invalid waveform descriptor %j from authoring and explicit upgrades', changes => {
    const { device } = fixture(); Object.assign(device.parameters.waveform, changes); expect(deviceAutomationDescriptor(device, 'waveform')).toBeUndefined(); device.parameters.waveform.automatable = false; expect(synthWaveformAutomationUpgrade(device)).toBeUndefined();
  });
  it('rejects noninteger shapes and out-of-contract opt-ins atomically before changing any project state', () => {
    const { project, device } = fixture(); device.parameters.waveform.automatable = false; const before = structuredClone(project);
    for (const value of [-1, 0.5, 3]) expect(() => applyProjectTransaction(project, validateTransaction(transaction(project, 'Bad shape', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value, enableAutomation: true }])))).toThrow('Muse Synth waveform');
    expect(project).toEqual(before); device.parameters.waveform.max = 3;
    expect(() => applyProjectTransaction(project, transaction(project, 'Bad bounds', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 0, enableAutomation: true }]))).toThrow('supported waveform bounds');
    const other = makeBuiltinDevice(device.trackId, 'utility'); project.devices[other.id] = other;
    expect(() => applyProjectTransaction(project, transaction(project, 'Wrong device', [{ kind: 'device.parameter.set', deviceId: other.id, parameterId: 'gain', value: 0, enableAutomation: true }]))).toThrow('Automation opt-in');
  });
  it('rounds ties up and keeps nearest legal shape inside narrowed or fixed authored bounds', () => {
    expect([0, 0.49999, 0.5, 1.49999, 1.5, 2].map(value => automatedSynthWaveform(value, 0, 2))).toEqual([0, 0, 1, 1, 2, 2]);
    expect([0.2, 0.5, 1, 1.5, 1.9].map(value => automatedSynthWaveform(value, 0.2, 1.9))).toEqual([1, 1, 1, 1, 1]);
    expect(automatedSynthWaveform(1, 1, 1)).toBe(1);
  });
});
