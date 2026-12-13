import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { captureNotePhrase, duplicateNotePhrase } from '../../src/renderer/midi-note-duplication';

function fixture() {
  const empty = createProject('song', 'Phrase repeat'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const notes = [makeNote(240, 60, 120), { ...makeNote(1200, 64, 600, 0.37), releaseVelocity: 0.19, channel: 9, probability: 0.71 }, makeNote(2400, 67)];
  clip.notes = Object.fromEntries(notes.map(note => [note.id, note])); clip.noteOrder = notes.map(note => note.id);
  const project = structuredClone(applyProjectTransaction(empty, transaction(empty, 'Add phrase', [{ kind: 'clip.add', clip }])).project);
  return { project, clip: project.clips[clip.id] as MidiClip, ids: notes.slice(0, 2).map(note => note.id) };
}
const musical = (clip: MidiClip) => clip.noteOrder.map(id => {
  const { startTick, durationTicks, pitch, velocity, releaseVelocity, channel, probability } = clip.notes[id];
  return { id, startTick, durationTicks, pitch, velocity, releaseVelocity, channel, probability };
});

describe('MIDI phrase duplication', () => {
  it('captures a detached phrase and copies exact musical values with fresh identities', () => {
    const { clip, ids } = fixture(); const phrase = captureNotePhrase(clip, ids);
    expect(phrase).toMatchObject({ startTick: 240, endTick: 1800 });
    const original = structuredClone(phrase); clip.notes[ids[0]].pitch = 99;
    const { notes, operations } = duplicateNotePhrase(clip, phrase, '2001');
    expect(notes[0]).toMatchObject({ startTick: 2001, durationTicks: 120, pitch: 60 });
    expect(notes[1]).toMatchObject({ startTick: 2961, durationTicks: 600, pitch: 64, velocity: 0.37, releaseVelocity: 0.19, channel: 9, probability: 0.71 });
    expect(new Set([...ids, ...notes.map(note => note.id)]).size).toBe(4);
    for (const note of notes) expect(note).toMatchObject({ revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    expect(operations.map(op => 'expectedRevision' in op && op.expectedRevision)).toEqual([clip.revision, clip.revision + 1]);
    expect(phrase).toEqual(original);
  });
  it('adds the phrase atomically with canonical attribution and repeated undo/redo', () => {
    const { project, clip, ids } = fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 960;
    const { notes, operations } = duplicateNotePhrase(clip, captureNotePhrase(clip, ids), '16000');
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Duplicate MIDI notes', operations)));
    const after = result.project.clips[clip.id] as MidiClip;
    expect(after.noteOrder).toEqual([...clip.noteOrder, ...notes.map(note => note.id)]);
    for (const id of clip.noteOrder) expect(after.notes[id]).toEqual(clip.notes[id]);
    expect(after).toMatchObject({ durationTicks: clip.durationTicks, loopLengthTicks: 960 });
    for (const note of notes) expect(after.notes[note.id].createdBy).toBe(HUMAN_ACTOR.id);
    let current = result.project;
    for (let cycle = 0; cycle < 2; cycle++) {
      current = applyHistoryPatches(current, result.inversePatches, HUMAN_ACTOR, 'Undo duplication', 'undo', result.patches);
      expect(musical(current.clips[clip.id] as MidiClip)).toEqual(musical(clip));
      current = applyHistoryPatches(current, result.patches, HUMAN_ACTOR, 'Redo duplication', 'redo', result.inversePatches);
      expect(musical(current.clips[clip.id] as MidiClip)).toEqual(musical(after));
    }
  });
  it.each(['stale revision', 'later revision', 'later identity collision'] as const)('rejects %s without partial copies', reason => {
    const { project, clip, ids } = fixture(); const duplicate = duplicateNotePhrase(clip, captureNotePhrase(clip, ids), '1800');
    if (reason === 'stale revision') clip.revision++;
    if (reason === 'later revision') duplicate.operations[1].expectedRevision = clip.revision;
    if (reason === 'later identity collision') duplicate.notes[1].id = ids[0];
    const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Rejected duplicate', duplicate.operations))).toThrow();
    expect(project).toEqual(before);
  });
  it.each(['', ' ', '-1', '1.5', 'NaN', 'Infinity', String(Number.MAX_SAFE_INTEGER - 1)])('rejects invalid destination %j before generating edits', start => {
    const { clip, ids } = fixture(); expect(() => duplicateNotePhrase(clip, captureNotePhrase(clip, ids), start)).toThrow('Start tick');
  });
  it('allows the exact final tick and explicit overlapping copies without snapping', () => {
    const { clip, ids } = fixture(); const phrase = captureNotePhrase(clip, ids);
    const { notes } = duplicateNotePhrase(clip, phrase, String(Number.MAX_SAFE_INTEGER - (phrase.endTick - phrase.startTick)));
    expect(Math.max(...notes.map(note => note.startTick + note.durationTicks))).toBe(Number.MAX_SAFE_INTEGER);
    expect(duplicateNotePhrase(clip, phrase, '0').notes.map(note => note.startTick)).toEqual([0, 960]);
  });
  it('rejects invalid and oversized sources while admitting all 512 selected notes', () => {
    const { clip, ids } = fixture();
    for (const chosen of [[], ['missing'], [ids[0], ids[0]]]) expect(() => captureNotePhrase(clip, chosen)).toThrow();
    clip.notes[ids[0]].startTick = Number.MAX_SAFE_INTEGER; expect(() => captureNotePhrase(clip, ids)).toThrow('exact');
    const many = Array.from({ length: 513 }, (_, index) => makeNote(index, 60, 1));
    clip.notes = Object.fromEntries(many.map(note => [note.id, note])); clip.noteOrder = many.map(note => note.id);
    expect(() => captureNotePhrase(clip, clip.noteOrder)).toThrow('512');
    const phrase = captureNotePhrase(clip, clip.noteOrder.slice(0, 512));
    expect(validateTransaction(transaction(createProject('song'), 'Maximum duplicate', duplicateNotePhrase(clip, phrase, '512').operations)).operations).toHaveLength(512);
  });
});
