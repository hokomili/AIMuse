import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { captureNotePhrase, clipboardFromPhrase, duplicateNotePhrase, phraseFromClipboard } from '../../src/renderer/midi-note-duplication';
import { parseMidiNoteClipboard, serializeMidiNoteClipboard } from '../../src/common/midi-note-clipboard';

describe('Cross-clip note phrase paste', () => {
  it('round-trips relative musical values without source identities and pastes with independent history', () => {
    const empty = createProject('song', 'Phrase reuse'); const source = makeMidiClip(empty.trackOrder[0], 0); const target = makeMidiClip(empty.trackOrder[0], 9600);
    const notes = [makeNote(480, 60, 300, 0.34), { ...makeNote(1440, 64, 720, 0.83), releaseVelocity: 0.25, channel: 7, probability: 0.5 }];
    source.notes = Object.fromEntries(notes.map(note => [note.id, note])); source.noteOrder = notes.map(note => note.id);
    const project = applyProjectTransaction(empty, transaction(empty, 'Create clips', [{ kind: 'clip.add', clip: source }, { kind: 'clip.add', clip: target }])).project;
    const captured = captureNotePhrase(source, source.noteOrder); const text = serializeMidiNoteClipboard(clipboardFromPhrase(captured));
    for (const note of notes) expect(text).not.toContain(note.id); expect(text).not.toContain(source.id);
    const phrase = phraseFromClipboard(parseMidiNoteClipboard(text)); expect(phrase.startTick).toBe(0); expect(phrase.endTick).toBe(1680);
    const insertion = duplicateNotePhrase(target, phrase, '121');
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Paste MIDI notes', insertion.operations)));
    expect(result.project.clips[source.id]).toEqual(project.clips[source.id]);
    const after = result.project.clips[target.id] as MidiClip;
    expect(after.notes[insertion.notes[0].id]).toMatchObject({ startTick: 121, pitch: 60, durationTicks: 300, velocity: 0.34, createdBy: HUMAN_ACTOR.id });
    expect(after.notes[insertion.notes[1].id]).toMatchObject({ startTick: 1081, pitch: 64, durationTicks: 720, velocity: 0.83, releaseVelocity: 0.25, channel: 7, probability: 0.5 });
    expect(after.noteOrder.some(id => source.notes[id])).toBe(false); expect(after.durationTicks).toBe(target.durationTicks);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo paste', 'undo', result.patches); expect((undone.clips[target.id] as MidiClip).noteOrder).toEqual([]);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo paste', 'redo', result.inversePatches); expect((redone.clips[target.id] as MidiClip).noteOrder).toEqual(after.noteOrder);
  });
});
