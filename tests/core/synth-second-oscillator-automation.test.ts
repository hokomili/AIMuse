import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor, synthSecondOscillatorAutomationUpgrade } from '../../src/common/device-automation-parameters';
import { automationParameter, deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';

const ids = ['oscillator2Waveform', 'oscillator2Mix', 'oscillator2Detune'] as const;
function fixture() {
  const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'subtractive-synth');
  project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id); return { project, device };
}

describe('explicit second Muse Synth oscillator automation', () => {
  it.each([false, true])('keeps static defaults and missing legacy controls untouched before opt-in (legacy=%s)', legacy => {
    const { project, device } = fixture(); if (legacy) for (const id of ids) delete device.parameters[id]; const before = structuredClone(project);
    for (const id of ids) expect(deviceAutomationDescriptor(device, id)).toBeUndefined();
    expect(deviceAutomationTargets(project, device.trackId).some(choice => ids.includes(choice.target.parameterId as typeof ids[number]))).toBe(false);
    expect(synthSecondOscillatorAutomationUpgrade(device)).toHaveLength(3); expect(project).toEqual(before);
  });
  it('enables only second-oscillator flags with captured sequential revisions, unchanged metadata and atomic reversible history', () => {
    const { project, device } = fixture(); Object.assign(device.parameters.oscillator2Mix, { min: 0.2, max: 0.8, value: 0.4, defaultValue: 0.3, name: 'Blend' }); Object.assign(device.parameters.oscillator2Detune, { min: -0.25, max: 0.25, value: 0.125 });
    device.parameters.attack.automatable = false; device.parameters.waveform.automatable = false; const before = structuredClone(device);
    const operations = synthSecondOscillatorAutomationUpgrade(device)!;
    expect(operations).toEqual(ids.map((parameterId, index) => ({ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: device.parameters[parameterId].value, enableAutomation: true, expectedRevision: index })));
    const edit = validateTransaction(transaction(project, 'Enable oscillator 2 automation', operations)); const result = applyProjectTransaction(project, edit);
    const expected = structuredClone(before.parameters); for (const id of ids) expected[id].automatable = true;
    expect(result.project.devices[device.id].parameters).toEqual(expected); expect(result.project.devices[device.id].revision).toBe(3); expect(validateProject(result.project).devices[device.id].parameters).toEqual(expected); expect(device).toEqual(before);
    expect(synthSecondOscillatorAutomationUpgrade(result.project.devices[device.id])).toBeUndefined();
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual(before.parameters);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].parameters).toEqual(expected);
    const peer = applyProjectTransaction(project, transaction(project, 'Peer cutoff', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'cutoff', value: 1234, expectedRevision: 0 }])).project;
    expect(() => applyProjectTransaction(peer, edit)).toThrow(/revision/); expect(peer.devices[device.id].parameters.oscillator2Mix.automatable).toBe(false); expect(peer.devices[device.id].parameters.cutoff.value).toBe(1234);
  });
  it.each(ids)('materializes only %s for a single explicit legacy opt-in with authenticated attribution', parameterId => {
    const { project, device } = fixture(); for (const id of ids) delete device.parameters[id]; const before = structuredClone(project); const actor = { id: 'authenticated-musician', kind: 'agent' as const, name: 'Musician', color: '#123456' };
    const edit = validateTransaction(transaction(project, 'Enable one oscillator control', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: 0, enableAutomation: true, expectedRevision: 0 }]));
    const result = applyProjectTransaction(project, edit, { authenticatedActor: actor }); expect(result.project.devices[device.id].parameters[parameterId]).toMatchObject({ automatable: true, value: 0 });
    for (const other of ids.filter(id => id !== parameterId)) expect(result.project.devices[device.id].parameters[other]).toBeUndefined(); expect(result.transaction.actor).toEqual(actor); expect(result.project.devices[device.id].updatedBy).toBe(actor.id); expect(result.project.devices[device.id].createdBy).toBe(device.createdBy); expect(project).toEqual(before);
  });
  it('exposes native-unit lanes with discrete shape hints, fixed bounds and independent device read guards', () => {
    const { project, device } = fixture(); Object.assign(device.parameters.oscillator2Waveform, { min: 1, max: 1, value: 1, defaultValue: 1 });
    const enabled = applyProjectTransaction(project, transaction(project, 'Enable', synthSecondOscillatorAutomationUpgrade(device)!)).project;
    for (const id of ids) {
      const target = { kind: 'device' as const, deviceId: device.id, parameterId: id }; const descriptor = automationParameter(enabled, device.trackId, target)!;
      expect(descriptor.unit).toBe(id === 'oscillator2Detune' ? 'st' : id === 'oscillator2Mix' ? 'Mix' : 'Shape index'); expect(descriptor.step).toBe(0.01);
      const lane = makeDeviceAutomation(enabled, device.trackId, target); expect(lane.points[lane.pointOrder[0]]).toMatchObject({ value: id === 'oscillator2Detune' ? 0.5 : 0, curve: id === 'oscillator2Waveform' ? 'hold' : 'linear' });
      if (id === 'oscillator2Waveform') expect(descriptor.hint).toContain('nearest legal shape');
      const edit = guardAutomationDevice(transaction(enabled, 'Add native lane', [{ kind: 'automation.lane.add', lane }]), descriptor); expect(edit.operations[0]).toMatchObject({ expectedDeviceRevision: 3 });
      expect(applyProjectTransaction(enabled, edit).project.devices[device.id]).toEqual(enabled.devices[device.id]);
      const peer = applyProjectTransaction(enabled, transaction(enabled, 'Peer', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'cutoff', value: 620 }])).project;
      expect(() => applyProjectTransaction(peer, edit)).toThrow(/revision/);
    }
  });
  it.each([
    ['oscillator2Mix', { min: -0.1 }], ['oscillator2Mix', { max: 1.1 }], ['oscillator2Mix', { value: NaN }], ['oscillator2Mix', { id: 'foreign' }],
    ['oscillator2Detune', { min: -24.1 }], ['oscillator2Detune', { max: 24.1 }], ['oscillator2Waveform', { value: 0.5 }], ['oscillator2Waveform', { min: 0.1, max: 0.9, value: 0.5 }],
  ] as const)('omits malformed %s=%j from authoring and whole-oscillator opt-in', (id, changes) => {
    const { device } = fixture(); Object.assign(device.parameters[id], changes); const before = structuredClone(device);
    expect(synthSecondOscillatorAutomationUpgrade(device)).toBeUndefined(); device.parameters[id].automatable = true; expect(deviceAutomationDescriptor(device, id)).toBeUndefined(); device.parameters[id].automatable = false; expect(device).toEqual(before);
  });
  it('rejects out-of-contract opt-ins and foreign devices atomically without descriptor authority', () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.max = 2; const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Rollback', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Mix', value: 0, enableAutomation: true }]))).toThrow(/bounds/); expect(project).toEqual(before);
    const other = makeBuiltinDevice(device.trackId, 'utility'); project.devices[other.id] = other; project.tracks[device.trackId].deviceIds.push(other.id);
    expect(synthSecondOscillatorAutomationUpgrade(other)).toBeUndefined(); expect(() => applyProjectTransaction(project, transaction(project, 'Foreign', [{ kind: 'device.parameter.set', deviceId: other.id, parameterId: 'gain', value: 0, enableAutomation: true }]))).toThrow(/Automation opt-in/);
  });
});
