import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { deviceAutomationTargets } from '../../src/renderer/automation-parameter';

const ids = ['oscillator2Waveform', 'oscillator2Mix', 'oscillator2Detune'] as const;
function fixture() {
  const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'subtractive-synth');
  project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id); return { project, device };
}
describe('static second Muse Synth oscillator canonical edits', () => {
  it('advertises bounded static defaults without adding automation targets', () => {
    const { project, device } = fixture();
    expect(device.parameters.oscillator2Waveform).toMatchObject({ value: 0, defaultValue: 0, min: 0, max: 2, automatable: false });
    expect(device.parameters.oscillator2Mix).toMatchObject({ name: 'Mix', value: 0, defaultValue: 0, min: 0, max: 1, automatable: false });
    expect(device.parameters.oscillator2Detune).toMatchObject({ name: 'Tuning', value: 0, defaultValue: 0, min: -24, max: 24, automatable: false, unit: 'st' });
    expect(deviceAutomationTargets(project, device.trackId).map(choice => choice.target.parameterId)).toEqual(['cutoff', 'resonance', 'attack', 'decay', 'sustain', 'release', 'waveform']);
    expect(validateProject(project).devices[device.id].parameters).toEqual(device.parameters);
  });
  it('materializes only one edited legacy second-oscillator control with reversible attributed history', () => {
    const { project, device } = fixture(); for (const id of ids) delete device.parameters[id]; const original = structuredClone(project);
    const edit = transaction(project, 'Set second oscillator mix', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Mix', value: 0.35, expectedRevision: 0 }]);
    const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(result.project.devices[device.id].parameters.oscillator2Mix).toMatchObject({ value: 0.35, min: 0, max: 1, automatable: false });
    expect(result.project.devices[device.id].parameters.oscillator2Waveform).toBeUndefined(); expect(result.project.devices[device.id].parameters.oscillator2Detune).toBeUndefined();
    expect(result.project.devices[device.id].revision).toBe(1); expect(result.project.devices[device.id].updatedBy).toBe(edit.actor.id); expect(project).toEqual(original);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual(device.parameters);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo', 'redo', result.inversePatches); expect(redo.devices[device.id].parameters).toEqual(result.project.devices[device.id].parameters);
  });
  it.each([['oscillator2Waveform', 2], ['oscillator2Mix', 0.123456], ['oscillator2Detune', -0.125]] as const)('materializes a guarded legacy %s only and rejects a later stale revision', (parameterId, value) => {
    const { project, device } = fixture(); for (const id of ids) delete device.parameters[id]; const edit = transaction(project, 'Second oscillator', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value, expectedRevision: 0 }]);
    const result = applyProjectTransaction(project, validateTransaction(edit)); expect(result.project.devices[device.id].parameters[parameterId]).toMatchObject({ value, automatable: false });
    for (const other of ids.filter(id => id !== parameterId)) expect(result.project.devices[device.id].parameters[other]).toBeUndefined();
    expect(() => applyProjectTransaction(result.project, { ...edit, id: 'stale', clientOperationId: 'stale' })).toThrow(/revision/);
  });
  it('retains narrower authored descriptors through sequential whole-device revisions and atomic undo', () => {
    const { project, device } = fixture(); Object.assign(device.parameters.oscillator2Mix, { min: 0.2, max: 0.8, value: 0.4, defaultValue: 0.4 }); Object.assign(device.parameters.oscillator2Detune, { min: -0.25, max: 0.25 });
    const before = structuredClone(device); const edit = transaction(project, 'Tune and blend', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Mix', value: 0.6, expectedRevision: 0 }, { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Detune', value: 0.125, expectedRevision: 1 }]);
    const result = applyProjectTransaction(project, validateTransaction(edit)); expect(result.project.devices[device.id].parameters.oscillator2Mix).toEqual({ ...before.parameters.oscillator2Mix, value: 0.6 }); expect(result.project.devices[device.id].revision).toBe(2);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches); expect(undo.devices[device.id].parameters).toEqual(before.parameters);
    expect(() => applyProjectTransaction(project, transaction(project, 'Outside saved range', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Mix', value: 0.9 }]))).toThrow(/Parameter value/);
  });
  it.each([['oscillator2Waveform', -1], ['oscillator2Waveform', 0.5], ['oscillator2Waveform', 3], ['oscillator2Mix', -0.1], ['oscillator2Mix', 1.1], ['oscillator2Detune', -24.01], ['oscillator2Detune', 24.01], ['oscillator2Mix', NaN]] as const)('rejects invalid %s=%s without installing preceding operations or changing input', (parameterId, value) => {
    const { project, device } = fixture(); const before = structuredClone(project); const edit = transaction(project, 'Invalid second oscillator', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.parameter.set', deviceId: device.id, parameterId, value }]);
    expect(() => applyProjectTransaction(project, edit)).toThrow(); expect(project).toEqual(before);
    if (!Number.isFinite(value)) expect(() => validateTransaction(edit)).toThrow();
  });
  it('does not automatically opt static edits into automation or synthesize controls for a foreign device', () => {
    const { project, device } = fixture(); const before = structuredClone(project);
    for (const parameterId of ids) expect(applyProjectTransaction(project, transaction(project, 'Static control', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: 0 }])).project.devices[device.id].parameters[parameterId].automatable).toBe(false);
    expect(project).toEqual(before); const foreign = structuredClone(project); const other = makeBuiltinDevice(device.trackId, 'utility'); foreign.devices[other.id] = other; foreign.tracks[device.trackId].deviceIds.push(other.id);
    expect(() => applyProjectTransaction(foreign, transaction(foreign, 'Foreign legacy parameter', [{ kind: 'device.parameter.set', deviceId: other.id, parameterId: 'oscillator2Mix', value: 0.5 }]))).toThrow(/does not exist/);
  });
  it('uses authenticated attribution for a new static control while preserving device creation metadata', () => {
    const { project, device } = fixture(); delete device.parameters.oscillator2Detune; const actor = { id: 'authenticated-agent', kind: 'agent' as const, name: 'Musician', color: '#123456' };
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'External tuning', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'oscillator2Detune', value: 0.125, expectedRevision: 0 }])), { authenticatedActor: actor });
    expect(result.transaction.actor).toEqual(actor); expect(result.project.devices[device.id].updatedBy).toBe(actor.id); expect(result.project.devices[device.id].createdBy).toBe(device.createdBy); expect(result.project.devices[device.id].parameters.oscillator2Detune).toMatchObject({ value: 0.125, automatable: false }); expect(device.parameters.oscillator2Detune).toBeUndefined();
  });
});
