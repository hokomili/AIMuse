import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { midiEventMove, moveMidiEvent, previewMidiEventDrag } from '../../src/renderer/midi-event-gesture';

describe('MIDI graph point movement', () => {
  for (const kind of ['control', 'bend'] as const) {
    it(`previews ${kind} timing and normalized value without snapping the original onset`, () => {
      const original = { tick: 121, value: 0.25 };
      expect(previewMidiEventDrag(original, kind, 2, 2, 800, 100, 3840)).toEqual(original);
      expect(previewMidiEventDrag(original, kind, 200, -25, 800, 100, 3840)).toEqual({ tick: 1081, value: kind === 'control' ? 0.5 : 0.75 });
      expect(previewMidiEventDrag(original, kind, -1600, 200, 800, 100, 3840)).toEqual({ tick: 0, value: kind === 'control' ? 0 : -1 });
      expect(previewMidiEventDrag(original, kind, 1600, -200, 800, 100, 3840)).toEqual({ tick: 3840, value: 1 });
      expect(original).toEqual({ tick: 121, value: 0.25 });
    });

    it(`saves one ${kind} position with identity, ordering and canonical undo/redo intact`, () => {
      const empty = createProject('song', 'MIDI graph'); const clip = makeMidiClip(empty.trackOrder[0], 0);
      const first = { ...entity(kind), tick: 121, value: 0.25, channel: 7, ...(kind === 'control' ? { controller: 11 } : {}) };
      const second = { ...first, ...entity(kind), tick: 240 };
      const added = transaction(empty, 'Add graph', [{ kind: 'clip.add', clip }, ...[first, second].map(event => kind === 'control'
        ? { kind: 'midi.control.add' as const, clipId: clip.id, event: { ...event, controller: 11 } }
        : { kind: 'midi.pitch-bend.add' as const, clipId: clip.id, event })]);
      const project = applyProjectTransaction(empty, validateTransaction(added)).project; const original = project.clips[clip.id] as MidiClip;
      const position = moveMidiEvent(first, kind, 119, 0.25); const operations = midiEventMove(original, kind, first.id, position);
      expect(operations).toHaveLength(1); expect(operations[0]).toMatchObject({ eventId: first.id, changes: { tick: 240, value: 0.5 }, expectedRevision: original.revision });
      const committed = applyProjectTransaction(project, validateTransaction(transaction(project, 'Move graph point', operations)));
      const values = (state: typeof project) => { const midi = state.clips[clip.id] as MidiClip; return { events: kind === 'control' ? midi.controls : midi.pitchBends, order: kind === 'control' ? midi.controlOrder : midi.pitchBendOrder }; };
      expect(values(committed.project).events[first.id]).toMatchObject({ id: first.id, tick: 240, value: 0.5, channel: 7, createdAt: values(project).events[first.id].createdAt, createdBy: values(project).events[first.id].createdBy });
      expect(values(committed.project).order).toEqual([first.id, second.id]); expect(values(committed.project).events[second.id]).toEqual(values(project).events[second.id]);
      const undone = applyHistoryPatches(committed.project, committed.inversePatches, HUMAN_ACTOR, 'Undo graph move', 'undo', committed.patches);
      expect(values(undone).events[first.id]).toMatchObject({ tick: 121, value: 0.25 });
      const redone = applyHistoryPatches(undone, committed.patches, HUMAN_ACTOR, 'Redo graph move', 'redo', committed.inversePatches);
      expect(values(redone).events[first.id]).toMatchObject({ tick: 240, value: 0.5 });
      const concurrent = applyProjectTransaction(project, transaction(project, 'Concurrent event change', midiEventMove(original, kind, first.id, { tick: 122, value: 0.25 }))).project;
      const snapshot = structuredClone(concurrent); expect(() => applyProjectTransaction(concurrent, transaction(concurrent, 'Stale graph move', operations))).toThrow(); expect(concurrent).toEqual(snapshot);
      expect(midiEventMove(original, kind, first.id, first)).toEqual([]);
    });
  }

  it('keeps keyboard increments and exact safe tick endpoints bounded', () => {
    expect(moveMidiEvent({ tick: 121, value: 0.25 }, 'control', 1, 1 / 127)).toEqual({ tick: 122, value: 0.25 + 1 / 127 });
    expect(moveMidiEvent({ tick: Number.MAX_SAFE_INTEGER - 1, value: 0 }, 'bend', 240, -0.1)).toEqual({ tick: Number.MAX_SAFE_INTEGER, value: -0.1 });
    expect(moveMidiEvent({ tick: 0, value: -1 }, 'bend', -240, -0.1)).toEqual({ tick: 0, value: -1 });
  });

  it('rejects unsafe input and missing targets before producing an edit', () => {
    for (const position of [{ tick: 0.5, value: 0 }, { tick: -1, value: 0 }, { tick: Number.MAX_SAFE_INTEGER + 1, value: 0 }, { tick: 0, value: NaN }, { tick: 0, value: 1.1 }, { tick: 0, value: -0.1 }]) expect(() => moveMidiEvent(position, 'control', 0, 0)).toThrow();
    for (const bounds of [[0, 100], [100, 0], [Infinity, 100]]) expect(() => previewMidiEventDrag({ tick: 0, value: 0 }, 'bend', 10, 10, bounds[0], bounds[1], 3840)).toThrow();
    expect(() => moveMidiEvent({ tick: 100, value: 0 }, 'bend', 0, 0, 99)).toThrow();
    expect(() => moveMidiEvent({ tick: 0, value: 0 }, 'bend', NaN, 0)).toThrow();
    expect(() => midiEventMove(makeMidiClip('track', 0), 'control', 'missing', { tick: 0, value: 0 })).toThrow(/no longer exists/);
  });
});
