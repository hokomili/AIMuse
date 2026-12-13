import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { entity, makeMidiClip, transaction, SNAP_OPTIONS } from '../../src/renderer/editor-helpers';
import { midiEventPointerPosition } from '../../src/renderer/midi-event-gesture';

describe('MIDI graph event placement', () => {
  it.each(['control', 'bend'] as const)('places %s on clip-zero triplets in shifted views with normalized values', kind => {
    const view = { startTick: 77, durationTicks: 1920 };
    const position = midiEventPointerPosition(kind, view, 160, (420 - 77) / 1920 * 800, 70, 800, 100);
    expect(position.tick).toBe(480); expect(position.value).toBeCloseTo(kind === 'control' ? 0.3 : -0.4, 15);
    expect(midiEventPointerPosition(kind, view, 240, -5, -10, 800, 100)).toEqual({ tick: 240, value: 1 });
    expect(midiEventPointerPosition(kind, view, 240, 900, 110, 800, 100)).toEqual({ tick: 1920, value: kind === 'control' ? 0 : -1 });
    expect(midiEventPointerPosition(kind, view, 1, (401 - 77) / 1920 * 800, 50, 800, 100)).toEqual({ tick: 401, value: kind === 'control' ? 0.5 : 0 });
  });

  it('rejects a coarse page without a grid line and allows a finer explicit choice', () => {
    const view = { startTick: 100, durationTicks: 240 };
    expect(() => midiEventPointerPosition('control', view, 960, 400, 50, 800, 100)).toThrow(/No snap line/);
    expect(midiEventPointerPosition('control', view, 1, 400, 50, 800, 100)).toEqual({ tick: 220, value: 0.5 });
  });

  it('keeps every offered grid inside the maximum-safe page', () => {
    const max = Number.MAX_SAFE_INTEGER; const view = { startTick: max - 1920, durationTicks: 1920 };
    for (const [snap] of SNAP_OPTIONS) for (const x of [0, 200, 400, 800]) {
      const point = midiEventPointerPosition('bend', view, snap, x, 50, 800, 100);
      expect(Number.isSafeInteger(point.tick)).toBe(true); expect(point.tick % snap).toBe(0); expect(point.tick).toBeGreaterThanOrEqual(view.startTick); expect(point.tick).toBeLessThanOrEqual(max);
    }
    expect(midiEventPointerPosition('bend', view, 1, 800, 50, 800, 100).tick).toBe(max);
  });

  it('rejects invalid geometry and unsafe views before producing a new event', () => {
    const view = { startTick: 0, durationTicks: 960 };
    for (const [x, y, width, height] of [[NaN, 0, 800, 100], [0, Infinity, 800, 100], [0, 0, 0, 100], [0, 0, 800, -1]]) expect(() => midiEventPointerPosition('control', view, 240, x, y, width, height)).toThrow(/dimensions/);
    for (const invalid of [{ startTick: -1, durationTicks: 960 }, { startTick: Number.MAX_SAFE_INTEGER, durationTicks: 1 }]) expect(() => midiEventPointerPosition('control', invalid, 240, 400, 50, 800, 100)).toThrow();
  });

  it.each(['control', 'bend'] as const)('adds a tied %s with canonical order, revision guards and real undo/redo', kind => {
    const empty = createProject('song', 'Graph placement'); const clip = makeMidiClip(empty.trackOrder[0], 0);
    const old = { ...entity(kind), tick: 240, value: 0.8, channel: 7 }; const first = kind === 'control' ? { kind: 'midi.control.add' as const, clipId: clip.id, event: { ...old, controller: 11 } } : { kind: 'midi.pitch-bend.add' as const, clipId: clip.id, event: old };
    const project = applyProjectTransaction(empty, transaction(empty, 'Prepare existing event', [{ kind: 'clip.add', clip }, first])).project; const saved = project.clips[clip.id] as MidiClip;
    const event = { ...entity(kind), ...midiEventPointerPosition(kind, { startTick: 0, durationTicks: 960 }, 240, 200, 75, 800, 100), channel: 7 };
    const operation = kind === 'control' ? { kind: 'midi.control.add' as const, clipId: clip.id, event: { ...event, controller: 11 }, expectedRevision: saved.revision } : { kind: 'midi.pitch-bend.add' as const, clipId: clip.id, event, expectedRevision: saved.revision };
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Place graph event', [operation])));
    const read = (state: typeof project) => { const midi = state.clips[clip.id] as MidiClip; return { order: kind === 'control' ? midi.controlOrder : midi.pitchBendOrder, data: kind === 'control' ? midi.controls : midi.pitchBends, durationTicks: midi.durationTicks }; };
    expect(read(result.project).order).toEqual([old.id, event.id]); expect(read(result.project).data[old.id]).toEqual(read(project).data[old.id]); expect(read(result.project).data[event.id]).toMatchObject({ tick: 240, value: kind === 'control' ? 0.25 : -0.5, channel: 7 }); expect(read(result.project).durationTicks).toBe(clip.durationTicks);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo insertion', 'undo', result.patches); expect(read(undo).order).toEqual([old.id]); expect(read(undo).data[event.id]).toBeUndefined();
    const redo = applyHistoryPatches(undo, result.patches, HUMAN_ACTOR, 'Redo insertion', 'redo', result.inversePatches); expect(read(redo).order).toEqual([old.id, event.id]); expect(read(redo).data[event.id]).toMatchObject({ ...read(result.project).data[event.id], revision: read(result.project).data[event.id].revision + 1, updatedAt: expect.any(String) });
    const before = structuredClone(result.project); const stale = structuredClone(operation); stale.event.id = entity(kind).id; expect(() => applyProjectTransaction(result.project, transaction(result.project, 'Stale insertion', [stale]))).toThrow(); expect(result.project).toEqual(before);
  });
});
