import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type MidiClip } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { midiEventsMove, moveMidiEvent, moveMidiEvents, previewMidiEventDrag, previewMidiEventsDrag, type MidiEventKind } from '../../src/renderer/midi-event-gesture';

function fixture(kind: MidiEventKind) {
  const empty = createProject('song', 'MIDI group'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const events = [1000, 123, 123, 2000].map((tick, i) => ({ ...entity('event'), tick, value: [0.9, 0.1, 0.4, 0.5][i], channel: [3, 0, 0, 0][i] }));
  if (kind === 'control') { clip.controlOrder = events.map(event => event.id); clip.controls = Object.fromEntries(events.map((event, i) => [event.id, { ...event, controller: [7, 11, 64, 11][i] }])); }
  else { clip.pitchBendOrder = events.map(event => event.id); clip.pitchBends = Object.fromEntries(events.map(event => [event.id, event])); }
  const project = applyProjectTransaction(empty, transaction(empty, 'Add group', [{ kind: 'clip.add', clip }])).project; const saved = project.clips[clip.id] as MidiClip;
  const data = kind === 'control' ? saved.controls : saved.pitchBends;
  return { project, clip: saved, originals: events.slice(0, 3).map(event => data[event.id]), all: events.map(event => event.id) };
}

describe('MIDI controller/bend group movement', () => {
  it.each(['control', 'bend'] as const)('bounds one %s delta while preserving intervals, channels, order and atomic history', kind => {
    const { project, clip, originals, all } = fixture(kind); const before = structuredClone(project);
    const positions = moveMidiEvents(originals, kind, -200, 0.3); expect(positions.map(event => event.tick)).toEqual([877, 0, 0]); expect(positions[0].value).toBe(1); expect(positions[1].value).toBeCloseTo(0.2, 15); expect(positions[2].value).toBeCloseTo(0.5, 15);
    const operations = midiEventsMove(clip, kind, [...positions].reverse()); expect(operations.map(op => 'eventId' in op && op.eventId)).toEqual(all.slice(0, 3)); expect(operations.map(op => 'expectedRevision' in op && op.expectedRevision)).toEqual([clip.revision, clip.revision + 1, clip.revision + 2]);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Move MIDI events', operations))); const after = result.project.clips[clip.id] as MidiClip; const data = kind === 'control' ? after.controls : after.pitchBends; const original = kind === 'control' ? clip.controls : clip.pitchBends;
    expect(kind === 'control' ? after.controlOrder : after.pitchBendOrder).toEqual(all); expect(data[all[3]]).toEqual(original[all[3]]); expect(after.durationTicks).toBe(clip.durationTicks); expect(after.loopLengthTicks).toBe(clip.loopLengthTicks);
    for (const position of positions) expect(data[position.id]).toMatchObject({ ...original[position.id], ...position, revision: original[position.id].revision + 1, updatedAt: expect.any(String), updatedBy: HUMAN_ACTOR.id });
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', result.patches); const undone = undo.clips[clip.id] as MidiClip;
    for (const event of originals) expect(kind === 'control' ? undone.controls[event.id] : undone.pitchBends[event.id]).toMatchObject({ ...event, revision: event.revision + 2, updatedAt: expect.any(String) });
    const redo = applyHistoryPatches(undo, result.patches, HUMAN_ACTOR, 'Redo group', 'redo', result.inversePatches); const redone = redo.clips[clip.id] as MidiClip;
    for (const position of positions) expect(kind === 'control' ? redone.controls[position.id] : redone.pitchBends[position.id]).toMatchObject(position);
    expect(project).toEqual(before);
    expect(() => applyProjectTransaction(result.project, transaction(result.project, 'Stale group', operations))).toThrow();
  });

  it('preserves exact safe tick endpoints and allows tied selected/unselected events without clipping each member', () => {
    const last = Number.MAX_SAFE_INTEGER; const originals = [{ id: 'a', tick: last - 100, value: 0.1 }, { id: 'b', tick: last - 3, value: 0.9 }];
    expect(moveMidiEvents(originals, 'control', 240, 0).map(event => event.tick)).toEqual([last - 97, last]);
    expect(moveMidiEvents(originals, 'control', -Number.MAX_VALUE, 0).map(event => event.tick)).toEqual([0, 97]);
    const { project, clip, originals: selected, all } = fixture('control'); const moved = moveMidiEvents(selected, 'control', 1000, 0); const after = applyProjectTransaction(project, transaction(project, 'Move onto unselected', midiEventsMove(clip, 'control', moved))).project.clips[clip.id] as MidiClip;
    expect(after.controls[all[0]].tick).toBe(after.controls[all[3]].tick); expect(after.controlOrder).toEqual(all);
    expect(midiEventsMove(clip, 'control', moveMidiEvents(selected, 'control', 0, 0))).toEqual([]);
  });

  it.each(['control', 'bend'] as const)('uses the captured pointer page for the %s anchor while allowing other members outside it', kind => {
    const originals = [{ id: 'anchor', tick: 1100, value: 0.4 }, { id: 'before', tick: 100, value: 0.2 }, { id: 'after', tick: 3000, value: 0.6 }];
    expect(previewMidiEventsDrag(originals, kind, 'anchor', 2, 2, 800, 100, 1240, 1000)).toEqual(originals);
    const right = previewMidiEventsDrag(originals, kind, 'anchor', 1600, -50, 800, 100, 1240, 1000); expect(right.map(event => event.tick)).toEqual([1240, 240, 3140]); expect(right.map(event => event.value)).toEqual([0.8, 0.6000000000000001, 1]);
    expect(previewMidiEventsDrag(originals, kind, 'anchor', -1600, 0, 800, 100, 1240, 1000).map(event => event.tick)).toEqual([1000, 0, 2900]);
    for (const [ticks, value] of [[1, 1 / 127], [-240, -2], [Number.MAX_VALUE, 10]]) expect(moveMidiEvents([originals[0]], kind, ticks, value)[0]).toEqual({ id: 'anchor', ...moveMidiEvent(originals[0], kind, ticks, value) });
    expect(previewMidiEventsDrag([originals[0]], kind, 'anchor', 300, -15, 800, 100, 1240, 1000)[0]).toEqual({ id: 'anchor', ...previewMidiEventDrag(originals[0], kind, 300, -15, 800, 100, 1240, 1000) });
  });

  it('rejects invalid selections and positions before committing any part of the batch', () => {
    const { project, clip, originals } = fixture('control');
    for (const group of [[], [originals[0], originals[0]], Array(513).fill(originals[0]), [{ ...originals[0], tick: -1 }], [{ ...originals[0], value: NaN }]]) expect(() => moveMidiEvents(group, 'control', 1, 0)).toThrow();
    for (const delta of [[NaN, 0], [0, Infinity]]) expect(() => moveMidiEvents(originals, 'control', delta[0], delta[1])).toThrow();
    for (const bounds of [{ eventId: 'missing', startTick: 0, endTick: 2000 }, { eventId: originals[0].id, startTick: 1100, endTick: 2000 }, { eventId: originals[0].id, startTick: 0, endTick: 999 }]) expect(() => moveMidiEvents(originals, 'control', 0, 0, bounds)).toThrow();
    expect(() => previewMidiEventsDrag(originals, 'control', originals[0].id, 2, 2, 0, 10, 2000)).toThrow();
    const before = structuredClone(project); const positions = moveMidiEvents(originals, 'control', 10, 0); expect(() => midiEventsMove(clip, 'control', [positions[0], { ...positions[1], value: 2 }])).toThrow();
    const operations = midiEventsMove(clip, 'control', positions); expect(() => applyProjectTransaction(project, transaction(project, 'Mid-batch conflict', operations.map((op, i) => i === 1 ? { ...op, expectedRevision: 999 } : op)))).toThrow(); expect(project).toEqual(before);
  });

  it('admits exactly 512 members and sequences only changed operations', () => {
    const clip = makeMidiClip('track', 0); const events = Array.from({ length: 512 }, (_, i) => ({ ...entity('event'), tick: i, value: 0.25, channel: 0, controller: 11 })); clip.controls = Object.fromEntries(events.map(event => [event.id, event])); clip.controlOrder = events.map(event => event.id);
    const moved = moveMidiEvents(events, 'control', 1, 0); expect(midiEventsMove(clip, 'control', moved)).toHaveLength(512);
    moved[0] = events[0]; const operations = midiEventsMove(clip, 'control', moved); expect(operations).toHaveLength(511); expect(operations[0]).toHaveProperty('expectedRevision', clip.revision); expect(operations.at(-1)).toHaveProperty('expectedRevision', clip.revision + 510);
  });

  it.each(['control', 'bend'] as const)('keeps %s endpoints and relative values bounded for fractional groups', kind => {
    for (let i = 0; i < 256; i++) {
      const values = [i * 7919 % 1009 / 1009, i * 311 % 1013 / 1013].map(value => kind === 'control' ? value : value * 2 - 1); const originals = values.map((value, index) => ({ id: String(index), tick: index, value }));
      for (const delta of [-10, 10]) { const moved = moveMidiEvents(originals, kind, 0, delta); for (const point of moved) { expect(point.value).toBeGreaterThanOrEqual(kind === 'control' ? 0 : -1); expect(point.value).toBeLessThanOrEqual(1); } expect(moved[1].value - moved[0].value).toBeCloseTo(values[1] - values[0], 14); }
    }
  });
});
