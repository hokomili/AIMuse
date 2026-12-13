import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, tempoAtTick, validateTransaction } from '@aimuse/core';
import { db, formatTime, makeBuiltinDevice, makeMidiClip, makeTrackVolumeAutomation, rebaseUiTransaction, timelineTickFromPointer, transaction } from '../../src/renderer/editor-helpers';

it('keeps finite authored attenuation distinct from digital silence', () => {
  expect(db(-120)).toBe('-120.0 dB'); expect(db(-90.25)).toBe('-90.3 dB'); expect(db(-Infinity)).toBe('-∞');
});
it('creates a valid default synth and preserves legacy controls through reversible waveform upgrade', () => {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'subtractive-synth');
  expect(device.parameters.waveform).toMatchObject({ value: 0, min: 0, max: 2, automatable: true });
  const added = applyProjectTransaction(project, transaction(project, 'Add synth', [{ kind: 'device.add', device }]));
  const legacy = structuredClone(added.project); delete legacy.devices[device.id].parameters.waveform;
  const before = legacy.devices[device.id];
  const edit = validateTransaction(transaction(legacy, 'Select square', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 2, expectedRevision: before.revision }]));
  const updated = applyProjectTransaction(legacy, edit);
  expect(updated.project.devices[device.id].parameters.cutoff).toEqual(before.parameters.cutoff);
  expect(updated.project.devices[device.id].parameters.waveform.value).toBe(2);
  const undone = applyHistoryPatches(updated.project, updated.inversePatches, HUMAN_ACTOR, 'Undo waveform', 'undo');
  expect(undone.devices[device.id].parameters).toEqual(before.parameters);
  for (const value of [-1, 0.5, 3]) expect(() => applyProjectTransaction(legacy, validateTransaction(transaction(legacy, 'Invalid waveform', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value }])))).toThrow('Muse Synth waveform');
  expect(legacy.devices[device.id].parameters).toEqual(before.parameters);
  const changed = structuredClone(legacy); changed.devices[device.id].revision++;
  expect(() => applyProjectTransaction(changed, edit)).toThrow(/revision/i);
  const otherKind = structuredClone(legacy); otherKind.devices[device.id].builtinKind = 'utility';
  expect(() => applyProjectTransaction(otherKind, edit)).toThrow('Device parameter does not exist.');
});

it.each([{ id: 'decay', value: 0.375, defaultValue: 0, max: 10 }, { id: 'sustain', value: 0.25, defaultValue: 1, max: 1 }])('upgrades legacy $id atomically with undo and bounded values', ({ id, value, defaultValue, max }) => {
  const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'subtractive-synth');
  expect(device.parameters[id]).toMatchObject({ value: defaultValue, min: 0, max, automatable: true });
  delete device.parameters.decay; delete device.parameters.sustain;
  const legacy = applyProjectTransaction(project, validateTransaction(transaction(project, 'Add legacy', [{ kind: 'device.add', device }]))).project;
  const edit = validateTransaction(transaction(legacy, 'Set envelope', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: id, value, expectedRevision: device.revision }]));
  const updated = applyProjectTransaction(legacy, edit);
  expect(updated.project.devices[device.id].parameters[id]).toMatchObject({ value, defaultValue, min: 0, max, automatable: true });
  expect(updated.project.devices[device.id].parameters[id === 'decay' ? 'sustain' : 'decay']).toBeUndefined();
  expect(updated.project.devices[device.id].parameters.cutoff).toEqual(device.parameters.cutoff);
  expect(applyHistoryPatches(updated.project, updated.inversePatches, HUMAN_ACTOR, 'Undo envelope', 'undo').devices[device.id].parameters).toEqual(device.parameters);
  for (const invalid of [-0.001, max + 0.001]) {
    expect(() => applyProjectTransaction(legacy, validateTransaction(transaction(legacy, 'Invalid', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: id, value: invalid }])))).toThrow();
  }
  const changed = structuredClone(legacy); changed.devices[device.id].revision++;
  expect(() => applyProjectTransaction(changed, edit)).toThrow(/revision/i);
  const narrowed = structuredClone(updated.project); narrowed.devices[device.id].parameters[id].max = value; narrowed.devices[device.id].parameters[id].defaultValue = value;
  expect(() => applyProjectTransaction(narrowed, validateTransaction(transaction(narrowed, 'Narrowed', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: id, value: value + 0.01 }])))).toThrow();
  const otherKind = structuredClone(legacy); otherKind.devices[device.id].builtinKind = 'utility';
  expect(() => applyProjectTransaction(otherKind, edit)).toThrow('Device parameter does not exist.');
  expect(legacy.devices[device.id].parameters).toEqual(device.parameters);
});

describe('tempo-aware display', () => {
  it('shows ramped elapsed time and current BPM, including minute rounding', () => {
    const project = createProject('song');
    const first = project.tempoEvents[project.tempoOrder[0]]; first.curve = 'linear';
    const second = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const };
    project.tempoEvents[second.id] = second; project.tempoOrder.push(second.id);
    expect(formatTime(1920, project)).toBe('0:00.69');
    expect(formatTime(2880, project)).toBe('0:00.94');
    expect(tempoAtTick(project, 960)).toBe(180);
    expect(tempoAtTick(project, 2880)).toBe(240);
    project.tempoOrder = [first.id]; first.curve = 'step';
    expect(formatTime(115_198, project)).toBe('1:00.00');
  });
});

describe('timeline pointer conversion', () => {
  it('maps exact ruler positions to unsnapped ticks and clamps before the origin', () => {
    expect(timelineTickFromPointer(150.25, 100, 12.5)).toBe(628);
    expect(timelineTickFromPointer(80, 100, 12.5)).toBe(0);
    expect(timelineTickFromPointer(Number.NaN, 100, 12.5)).toBe(0);
  });
});

describe('renderer transaction preparation', () => {
  it('rebases queued human revision guards without changing the operation intent', () => {
    const project = createProject('song');
    const track = project.tracks[project.trackOrder[0]];
    track.revision = 7;
    const edit = transaction(project, 'Queued mute', [{ kind: 'track.update', trackId: track.id, changes: { mute: true }, expectedRevision: 0 }]);

    const rebased = rebaseUiTransaction(edit, project);
    expect(rebased).not.toBe(edit);
    expect(rebased.clientOperationId).toBe(edit.clientOperationId);
    expect(rebased.operations[0]).toMatchObject({ kind: 'track.update', changes: { mute: true }, expectedRevision: 7 });
  });

  it('creates a valid visible volume-automation lane for the selected track', () => {
    const project = createProject('song');
    const trackId = project.trackOrder[0];
    const lane = makeTrackVolumeAutomation(project, trackId);
    const applied = applyProjectTransaction(project, transaction(project, 'Add automation', [{ kind: 'automation.lane.add', lane }]), { authenticatedActor: HUMAN_ACTOR }).project;

    expect(applied.automationLanes[lane.id]).toMatchObject({ trackId, target: { kind: 'track', parameter: 'gainDb' }, visible: true });
    expect(applied.tracks[trackId].automationLaneIds).toContain(lane.id);
  });

  it('rebases MIDI clip edits against the current clip revision', () => {
    const project = createProject('song');
    const trackId = project.trackOrder[0];
    const clip = makeMidiClip(trackId, 0);
    clip.revision = 11;
    project.clips[clip.id] = clip;
    project.tracks[trackId].clipIds.push(clip.id);
    const edit = transaction(project, 'Queued note', [{ kind: 'midi.note.add', clipId: clip.id, note: { ...laneEntity('note'), startTick: 0, durationTicks: 240, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 1, probability: 1 }, expectedRevision: 3 }]);

    expect(rebaseUiTransaction(edit, project).operations[0]).toMatchObject({ expectedRevision: 11 });
  });
});

function laneEntity(prefix: string) {
  const timestamp = new Date().toISOString();
  return { id: `${prefix}_test`, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id };
}
