import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type Device, type MidiClip, type ProjectOperation } from '@aimuse/core';

const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'History fixture', createdAt: nowIso(), operations });
function fixture() {
  const project = createProject('song', 'Selective history'); const trackId = project.trackOrder[0];
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 480, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId, name: 'Phrase', color: '#8b5cf6', startTick: 0, durationTicks: 3840, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  return { project: apply(project, [{ kind: 'clip.add', clip }]).project, clip, note };
}

describe('selective history entity comparisons', () => {
  it('repeats clip deletion undo/redo after history changes entity metadata', () => {
    const { project, clip } = fixture(); const deleted = apply(project, [{ kind: 'clip.delete', clipId: clip.id }]); let current = deleted.project;
    for (let cycle = 0; cycle < 3; cycle++) {
      current = applyHistoryPatches(current, deleted.inversePatches, HUMAN_ACTOR, 'Undo deletion', 'undo', deleted.patches);
      expect(current.clips[clip.id]).toBeDefined();
      current = applyHistoryPatches(current, deleted.patches, HUMAN_ACTOR, 'Redo deletion', 'redo', deleted.inversePatches);
      expect(current.clips[clip.id]).toBeUndefined();
    }
  });

  it('allows a nested note edit that has been undone before repeating deletion', () => {
    const { project, clip, note } = fixture(); const deleted = apply(project, [{ kind: 'clip.delete', clipId: clip.id }]);
    const restored = applyHistoryPatches(deleted.project, deleted.inversePatches, HUMAN_ACTOR, 'Undo deletion', 'undo', deleted.patches);
    const edited = apply(restored, [{ kind: 'midi.note.update', clipId: clip.id, noteId: note.id, changes: { pitch: 64 } }]);
    const undone = applyHistoryPatches(edited.project, edited.inversePatches, HUMAN_ACTOR, 'Undo pitch', 'undo', edited.patches);
    expect((undone.clips[clip.id] as MidiClip).notes[note.id].pitch).toBe(60);
    expect((undone.clips[clip.id] as MidiClip).notes[note.id].revision).toBeGreaterThan(0);
    expect(applyHistoryPatches(undone, deleted.patches, HUMAN_ACTOR, 'Redo deletion', 'redo', deleted.inversePatches).clips[clip.id]).toBeUndefined();
  });

  for (const change of ['pitch', 'name', 'createdBy', 'createdAt', 'invalid revision', 'invalid update time'] as const) it(`still rejects deletion over changed ${change}`, () => {
    const { project, clip, note } = fixture(); const deleted = apply(project, [{ kind: 'clip.delete', clipId: clip.id }]);
    const restored = applyHistoryPatches(deleted.project, deleted.inversePatches, HUMAN_ACTOR, 'Undo deletion', 'undo', deleted.patches);
    if (change === 'pitch') (restored.clips[clip.id] as MidiClip).notes[note.id].pitch = 64;
    if (change === 'name') restored.clips[clip.id].name = 'Later phrase';
    if (change === 'createdBy') restored.clips[clip.id].createdBy = 'other-actor';
    if (change === 'createdAt') restored.clips[clip.id].createdAt = '2026-01-01T00:00:00.000Z';
    if (change === 'invalid revision') restored.clips[clip.id].revision = -1;
    if (change === 'invalid update time') restored.clips[clip.id].updatedAt = 'not-a-timestamp';
    const before = structuredClone(restored);
    expect(() => applyHistoryPatches(restored, deleted.patches, HUMAN_ACTOR, 'Rejected redo', 'redo', deleted.inversePatches)).toThrow('overlaps newer edits');
    expect(restored).toEqual(before);
  });

  it('retains content keys named revision inside non-entity parameter dictionaries', () => {
    const { project, clip } = fixture();
    const device: Device = { ...entityBase('device'), trackId: clip.trackId, format: 'builtin', builtinKind: 'utility', name: 'Parameter fixture', bypassed: false, degraded: false, latencySamples: 0, parameters: { revision: { id: 'revision', name: 'Revision', value: 0, defaultValue: 0, min: 0, max: 1, automatable: true } } };
    const added = apply(project, [{ kind: 'device.add', device }]); const deleted = apply(added.project, [{ kind: 'device.delete', deviceId: device.id }]);
    const restored = applyHistoryPatches(deleted.project, deleted.inversePatches, HUMAN_ACTOR, 'Undo device deletion', 'undo', deleted.patches);
    const edited = apply(restored, [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'revision', value: 0.5 }]);
    expect(() => applyHistoryPatches(edited.project, deleted.patches, HUMAN_ACTOR, 'Rejected device redo', 'redo', deleted.inversePatches)).toThrow('overlaps newer edits');
    expect(edited.project.devices[device.id].parameters.revision.value).toBe(0.5);
  });
});
