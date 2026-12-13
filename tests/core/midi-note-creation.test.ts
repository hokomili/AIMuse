import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { noteFromDraft, type MidiNoteDraft } from '../../src/renderer/midi-note-creation';

const draft: MidiNoteDraft = { startTick: '121', durationTicks: '600', pitch: '72', velocity: '93', channel: '3' };

describe('Exact MIDI note creation', () => {
  it('authors one attributed note with exact values and reversible canonical history', () => {
    const empty = createProject('song', 'Keyboard creation'); const clip = makeMidiClip(empty.trackOrder[0], 0);
    const project = applyProjectTransaction(empty, transaction(empty, 'Add clip', [{ kind: 'clip.add', clip }])).project;
    const note = noteFromDraft(draft);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Add MIDI note', [{ kind: 'midi.note.add', clipId: clip.id, note, expectedRevision: 0 }])));
    const added = result.project.clips[clip.id] as MidiClip;
    expect(added.noteOrder).toEqual([note.id]);
    expect(added.notes[note.id]).toMatchObject({ startTick: 121, durationTicks: 600, pitch: 72, velocity: 93 / 127, channel: 2, createdBy: HUMAN_ACTOR.id, releaseVelocity: 0.5, probability: 1 });
    expect(added.durationTicks).toBe(clip.durationTicks);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo addition', 'undo', result.patches);
    expect((undone.clips[clip.id] as MidiClip).noteOrder).toEqual([]);
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo addition', 'redo', result.inversePatches);
    expect((redone.clips[clip.id] as MidiClip).notes[note.id]).toMatchObject({ id: note.id, startTick: 121, pitch: 72, durationTicks: 600 });
    expect(() => applyProjectTransaction(result.project, transaction(result.project, 'Stale addition', [{ kind: 'midi.note.add', clipId: clip.id, note: noteFromDraft(draft), expectedRevision: 0 }]))).toThrow();
    expect((result.project.clips[clip.id] as MidiClip).noteOrder).toHaveLength(1);
  });
  it('allows exact extreme end ticks and explicit zero velocity without rounding or snapping', () => {
    const note = noteFromDraft({ startTick: String(Number.MAX_SAFE_INTEGER - 1), durationTicks: '1', pitch: '127', velocity: '0', channel: '16' });
    expect(note.startTick + note.durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    expect(note).toMatchObject({ pitch: 127, velocity: 0, channel: 15 });
  });
  it.each([
    { startTick: '' }, { startTick: '1.5' }, { startTick: '-1' }, { durationTicks: '0' },
    { startTick: String(Number.MAX_SAFE_INTEGER - 1), durationTicks: '2' },
    { pitch: '128' }, { pitch: 'NaN' }, { velocity: '128' }, { channel: '17' }, { channel: '1.5' },
  ])('rejects invalid creation input %j before generating a project edit', changes => {
    expect(() => noteFromDraft({ ...draft, ...changes })).toThrow();
  });
});
