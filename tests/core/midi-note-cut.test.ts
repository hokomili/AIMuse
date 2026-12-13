import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { performNoteCut, prepareNoteCut } from '../../src/renderer/midi-note-cut';

function fixture() {
  const empty = createProject('song', 'Cut phrase'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const notes = [makeNote(480, 60), makeNote(1440, 64), makeNote(2400, 67)]; clip.notes = Object.fromEntries(notes.map(note => [note.id, note])); clip.noteOrder = notes.map(note => note.id);
  const project = applyProjectTransaction(empty, transaction(empty, 'Add phrase', [{ kind: 'clip.add', clip }])).project;
  return { project, clip: project.clips[clip.id] as MidiClip, ids: notes.slice(0, 2).map(note => note.id) };
}

describe('Copy-first guarded note Cut', () => {
  it('copies captured values before one exact deletion with canonical undo/redo', async () => {
    const { project, clip, ids } = fixture(); const plan = prepareNoteCut(project, clip, ids); const order: string[] = [];
    let applied: ReturnType<typeof applyProjectTransaction> | undefined;
    const result = await performNoteCut(plan, {
      write: async phrase => { order.push('copy'); expect(phrase.notes.map(note => note.startTick)).toEqual([0, 960]); expect(applied).toBeUndefined(); return { ok: true }; },
      mayDelete: () => true,
      apply: async (edit, options) => { order.push('delete'); expect(options).toEqual({ preserveRevisions: true }); applied = applyProjectTransaction(project, validateTransaction(edit)); return true; },
    });
    expect(result).toEqual({ status: 'cut' }); expect(order).toEqual(['copy', 'delete']); expect(applied).toBeDefined();
    const after = applied!; expect((after.project.clips[clip.id] as MidiClip).noteOrder).toEqual([clip.noteOrder[2]]);
    const undone = applyHistoryPatches(after.project, after.inversePatches, HUMAN_ACTOR, 'Undo cut', 'undo', after.patches); expect((undone.clips[clip.id] as MidiClip).noteOrder).toEqual(clip.noteOrder);
    for (const id of clip.noteOrder) expect((undone.clips[clip.id] as MidiClip).notes[id]).toMatchObject({ id, startTick: clip.notes[id].startTick, velocity: clip.notes[id].velocity });
    const redone = applyHistoryPatches(undone, after.patches, HUMAN_ACTOR, 'Redo cut', 'redo', after.inversePatches); expect((redone.clips[clip.id] as MidiClip).noteOrder).toEqual([clip.noteOrder[2]]);
  });
  it.each(['declined', 'throw'] as const)('never deletes after %s clipboard failure', async mode => {
    const { project, clip, ids } = fixture(); let deletes = 0;
    const result = await performNoteCut(prepareNoteCut(project, clip, ids), {
      write: async () => { if (mode === 'throw') throw new Error('Clipboard unavailable'); return { ok: false, error: 'Clipboard unavailable' }; },
      mayDelete: () => true, apply: async () => { deletes++; return true; },
    });
    expect(result).toEqual({ status: 'copy-failed', error: 'Clipboard unavailable' }); expect(deletes).toBe(0); expect(clip.noteOrder).toHaveLength(3);
  });
  it('retains a successful clipboard copy when concurrent source changes reject the deletion', async () => {
    const { project, clip, ids } = fixture(); let current = project; let copied = false;
    const plan = prepareNoteCut(project, clip, ids);
    const result = await performNoteCut(plan, {
      write: async () => { copied = true; current = applyProjectTransaction(current, transaction(current, 'Concurrent change', [{ kind: 'midi.note.update', clipId: clip.id, noteId: ids[0], changes: { velocity: 0.2 }, expectedRevision: clip.revision }])).project; return { ok: true }; },
      mayDelete: () => true,
      apply: async edit => { try { current = applyProjectTransaction(current, edit).project; return true; } catch { return false; } },
    });
    expect(result).toEqual({ status: 'copied', reason: 'rejected' }); expect(copied).toBe(true); expect((current.clips[clip.id] as MidiClip).noteOrder).toEqual(clip.noteOrder); expect((current.clips[clip.id] as MidiClip).notes[ids[0]].velocity).toBe(0.2);
  });
  it('does not delete when cancellation or editor replacement follows the copy', async () => {
    const { project, clip, ids } = fixture(); let active = true; let deletes = 0;
    const result = await performNoteCut(prepareNoteCut(project, clip, ids), { write: async () => { active = false; return { ok: true }; }, mayDelete: () => active, apply: async () => { deletes++; return true; } });
    expect(result).toEqual({ status: 'copied', reason: 'cancelled' }); expect(deletes).toBe(0);
  });
  it('distinguishes a deletion exception from a clipboard failure', async () => {
    const { project, clip, ids } = fixture();
    const result = await performNoteCut(prepareNoteCut(project, clip, ids), { write: async () => ({ ok: true }), mayDelete: () => true, apply: async () => { throw new Error('Deletion failed'); } });
    expect(result).toEqual({ status: 'copied', reason: 'failed', error: 'Deletion failed' }); expect(clip.noteOrder).toHaveLength(3);
  });
});
