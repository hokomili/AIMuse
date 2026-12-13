import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip, type ProjectOperation } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { deleteNoteGroup, noteGroupProperty, noteGroupUpdates, previewNoteGroup, selectedNotes } from '../../src/renderer/midi-note-group';

function fixture() {
  const project = createProject('song', 'Note groups'); const clip = makeMidiClip(project.trackOrder[0], 0);
  const notes = [makeNote(240, 60, 120), makeNote(1200, 64, 480), makeNote(2400, 67, 240)];
  clip.notes = Object.fromEntries(notes.map(note => [note.id, note])); clip.noteOrder = notes.map(note => note.id);
  const added = structuredClone(applyProjectTransaction(project, transaction(project, 'Add phrase', [{ kind: 'clip.add', clip }])).project);
  return { project: added, clip: added.clips[clip.id] as MidiClip, ids: notes.slice(0, 2).map(note => note.id), notes };
}
const content = (clip: MidiClip) => clip.noteOrder.map(id => { const { id: noteId, startTick, pitch, durationTicks, velocity, channel } = clip.notes[id]; return { noteId, startTick, pitch, durationTicks, velocity, channel }; });

describe('MIDI group authoring', () => {
  it('uses shared movement limits to keep intervals and offsets intact', () => {
    const { clip, ids } = fixture(); clip.notes[ids[1]].pitch = 125;
    const preview = previewNoteGroup(selectedNotes(clip, ids), 'move', -960, 12);
    expect(preview[ids[0]]).toEqual({ startTick: 0, durationTicks: 120, pitch: 62 });
    expect(preview[ids[1]]).toEqual({ startTick: 960, durationTicks: 480, pitch: 127 });
  });
  it('uses one resize delta at the shortest note and exact upper end', () => {
    const { clip, ids } = fixture(); const notes = selectedNotes(clip, ids);
    const shorter = previewNoteGroup(notes, 'resize', -999);
    expect(shorter[ids[0]].durationTicks).toBe(1); expect(shorter[ids[1]].durationTicks).toBe(361);
    notes[1].startTick = Number.MAX_SAFE_INTEGER - notes[1].durationTicks - 5;
    const longer = previewNoteGroup(notes, 'resize', 240);
    expect(longer[ids[0]].durationTicks).toBe(125); expect(longer[ids[1]].durationTicks).toBe(485);
    const moved = previewNoteGroup(notes, 'move', 240); expect(moved[ids[0]].startTick).toBe(245);
    expect(moved[ids[1]].startTick + moved[ids[1]].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('commits group movement once with sequential revisions and reversible history', () => {
    const { project, clip, ids, notes } = fixture();
    const operations = noteGroupUpdates(clip, previewNoteGroup(selectedNotes(clip, ids), 'move', 480, 3));
    expect(operations.map(operation => 'expectedRevision' in operation && operation.expectedRevision)).toEqual([clip.revision, clip.revision + 1]);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Move group', operations)));
    const after = result.project.clips[clip.id] as MidiClip;
    expect(after.notes[ids[0]]).toMatchObject({ startTick: 720, pitch: 63, durationTicks: 120 }); expect(after.notes[ids[1]]).toMatchObject({ startTick: 1680, pitch: 67, durationTicks: 480 });
    expect(after.notes[notes[2].id]).toEqual(clip.notes[notes[2].id]); expect(after.durationTicks).toBe(clip.durationTicks);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', result.patches);
    expect(content(undone.clips[clip.id] as MidiClip)).toEqual(content(clip));
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo group', 'redo', result.inversePatches);
    expect(content(redone.clips[clip.id] as MidiClip)).toEqual(content(after));
  });
  it('deletes only the selected group and restores its order across undo/redo', () => {
    const { project, clip, ids, notes } = fixture();
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Delete group', deleteNoteGroup(clip, ids))));
    expect((result.project.clips[clip.id] as MidiClip).noteOrder).toEqual([notes[2].id]);
    let current = result.project;
    for (let index = 0; index < 2; index++) {
      current = applyHistoryPatches(current, result.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', result.patches);
      expect(content(current.clips[clip.id] as MidiClip)).toEqual(content(clip));
      current = applyHistoryPatches(current, result.patches, HUMAN_ACTOR, 'Redo group', 'redo', result.inversePatches);
      expect((current.clips[clip.id] as MidiClip).noteOrder).toEqual([notes[2].id]);
    }
  });
  it.each(['stale first revision', 'wrong later revision', 'missing later note'])('rejects %s without partially editing earlier group members', mode => {
    const { project, clip, ids } = fixture();
    const operations = noteGroupUpdates(clip, previewNoteGroup(selectedNotes(clip, ids), 'move', 240));
    if (mode === 'stale first revision') clip.revision++;
    if (mode === 'wrong later revision') (operations[1] as Extract<ProjectOperation, { kind: 'midi.note.update' }>).expectedRevision = clip.revision;
    if (mode === 'missing later note') { delete clip.notes[ids[1]]; clip.noteOrder = clip.noteOrder.filter(id => id !== ids[1]); }
    const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Rejected group', operations))).toThrow(); expect(project).toEqual(before);
  });
  it('shifts numeric timing/pitch together and sets selected velocities/channels absolutely', () => {
    let { project, clip } = fixture(); const ids = clip.noteOrder.slice(0, 2);
    for (const [property, value] of [['startTick', 480], ['durationTicks', 240], ['pitch', 72], ['velocity', 0.25], ['channel', 5]] as const) {
      project = applyProjectTransaction(project, transaction(project, 'Group property', noteGroupProperty(clip, ids, ids[0], property, value))).project; clip = project.clips[clip.id] as MidiClip;
    }
    expect(clip.notes[ids[0]]).toMatchObject({ startTick: 480, durationTicks: 240, pitch: 72, velocity: 0.25, channel: 5 });
    expect(clip.notes[ids[1]]).toMatchObject({ startTick: 1440, durationTicks: 600, pitch: 76, velocity: 0.25, channel: 5 });
    expect(clip.notes[clip.noteOrder[2]]).toMatchObject({ startTick: 2400, pitch: 67, velocity: 0.8, channel: 0 });
    expect(noteGroupProperty(clip, ids, ids[0], 'channel', 5)).toEqual([]);
  });
  it('rejects empty, duplicate, missing, unsafe or oversized edits instead of truncating selections', () => {
    const { clip, ids } = fixture();
    for (const selection of [[], [ids[0], ids[0]], ['note_missing']]) expect(() => selectedNotes(clip, selection)).toThrow();
    expect(() => previewNoteGroup(selectedNotes(clip, ids), 'move', 0.5)).toThrow();
    const many = Array.from({ length: 513 }, (_, index) => makeNote(index, 60));
    clip.notes = Object.fromEntries(many.map(note => [note.id, note])); clip.noteOrder = many.map(note => note.id);
    expect(() => previewNoteGroup(many, 'move', 240)).toThrow('512'); expect(() => deleteNoteGroup(clip, clip.noteOrder)).toThrow('512');
    const allowed = many.slice(0, 512); expect(noteGroupUpdates(clip, previewNoteGroup(allowed, 'move', 240))).toHaveLength(512);
    many[0].startTick = Number.MAX_SAFE_INTEGER; expect(() => previewNoteGroup([many[0]], 'move', 0)).toThrow('exact timing');
  });
});
