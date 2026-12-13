import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { noteGroupUpdates, previewNoteVelocities, selectedNotes } from '../../src/renderer/midi-note-group';

function fixture() {
  const empty = createProject('song', 'Group dynamics'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const notes = [makeNote(0, 60, 480, 0.3), makeNote(960, 64, 480, 0.8), makeNote(1920, 67, 480, 0.5)];
  clip.notes = Object.fromEntries(notes.map(note => [note.id, note])); clip.noteOrder = notes.map(note => note.id);
  const project = structuredClone(applyProjectTransaction(empty, transaction(empty, 'Add phrase', [{ kind: 'clip.add', clip }])).project);
  return { project, clip: project.clips[clip.id] as MidiClip, ids: notes.slice(0, 2).map(note => note.id) };
}

describe('Piano velocity authoring', () => {
  it('bounds one shared delta at the quietest/loudest member without flattening dynamics', () => {
    const { clip, ids } = fixture(); const notes = selectedNotes(clip, ids);
    const louder = previewNoteVelocities(notes, 0.7); expect(louder[ids[0]].velocity).toBeCloseTo(0.5); expect(louder[ids[1]].velocity).toBe(1);
    const quieter = previewNoteVelocities(notes, -0.7); expect(quieter[ids[0]].velocity).toBe(0); expect(quieter[ids[1]].velocity).toBeCloseTo(0.5);
    for (const note of notes) expect(louder[note.id]).toMatchObject({ startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch });
    expect(notes.map(note => note.velocity)).toEqual([0.3, 0.8]);
  });
  it('dispatches only velocity changes with sequential revisions and real reversible history', () => {
    const { project, clip, ids } = fixture(); const operations = noteGroupUpdates(clip, previewNoteVelocities(selectedNotes(clip, ids), -0.1));
    expect(operations.map(op => 'changes' in op && Object.keys(op.changes))).toEqual([['velocity'], ['velocity']]);
    expect(operations.map(op => 'expectedRevision' in op && op.expectedRevision)).toEqual([clip.revision, clip.revision + 1]);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Change velocities', operations)));
    const after = result.project.clips[clip.id] as MidiClip;
    expect(after.notes[ids[0]].velocity).toBeCloseTo(0.2); expect(after.notes[ids[1]].velocity).toBeCloseTo(0.7);
    expect(after.notes[clip.noteOrder[2]]).toEqual(clip.notes[clip.noteOrder[2]]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo velocities', 'undo', result.patches);
    expect((undone.clips[clip.id] as MidiClip).noteOrder.map(id => (undone.clips[clip.id] as MidiClip).notes[id].velocity)).toEqual([0.3, 0.8, 0.5]);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo velocities', 'redo', result.inversePatches);
    expect((redone.clips[clip.id] as MidiClip).noteOrder.map(id => (redone.clips[clip.id] as MidiClip).notes[id].velocity)).toEqual(after.noteOrder.map(id => after.notes[id].velocity));
  });
  it('supports exact zero/full values and makes bounds/zero deltas transaction-free', () => {
    const { clip, ids } = fixture(); const note = clip.notes[ids[0]];
    note.velocity = 0; expect(noteGroupUpdates(clip, previewNoteVelocities([note], -1))).toEqual([]);
    note.velocity = 1; expect(noteGroupUpdates(clip, previewNoteVelocities([note], 1))).toEqual([]);
    note.velocity = 0.123456789; expect(noteGroupUpdates(clip, previewNoteVelocities([note], 0))).toEqual([]);
    expect(previewNoteVelocities([note], -1)[note.id].velocity).toBe(0); expect(previewNoteVelocities([note], 1)[note.id].velocity).toBe(1);
  });
  it('rejects stale or malformed batches without changing any note', () => {
    const { project, clip, ids } = fixture(); const operations = noteGroupUpdates(clip, previewNoteVelocities(selectedNotes(clip, ids), 0.1)); clip.revision++;
    const before = structuredClone(project); expect(() => applyProjectTransaction(project, transaction(project, 'Stale dynamics', operations))).toThrow(); expect(project).toEqual(before);
    for (const delta of [NaN, Infinity, -Infinity]) expect(() => previewNoteVelocities(selectedNotes(clip, ids), delta)).toThrow('finite');
    for (const velocity of [NaN, -0.1, 1.1]) { clip.notes[ids[0]].velocity = velocity; expect(() => previewNoteVelocities(selectedNotes(clip, ids), 0.1)).toThrow('velocity'); }
    expect(() => previewNoteVelocities([], 0.1)).toThrow(); expect(() => previewNoteVelocities(Array.from({ length: 513 }, () => makeNote(0, 60)), 0.1)).toThrow('512');
  });
});
