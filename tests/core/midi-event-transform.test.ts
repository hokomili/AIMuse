import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction, type MidiClip } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { captureMidiEventTransform, transformMidiEvents, type MidiEventTransformDraft } from '../../src/renderer/midi-event-transform';

function fixture(kind: 'control' | 'bend' = 'control') {
  const empty = createProject('song', 'Event transform'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const events = [960, 123, 123, 5000].map((tick, i) => ({ ...entity('event'), tick, value: [0.75, 1, 0, 0.5][i], channel: [3, 0, 0, 0][i] }));
  if (kind === 'control') { clip.controls = Object.fromEntries(events.map((event, i) => [event.id, { ...event, controller: [11, 64, 64, 7][i] }])); clip.controlOrder = events.map(event => event.id); }
  else { clip.pitchBends = Object.fromEntries(events.map(event => [event.id, event])); clip.pitchBendOrder = events.map(event => event.id); }
  const project = applyProjectTransaction(empty, transaction(empty, 'Add clip', [{ kind: 'clip.add', clip }])).project;
  const saved = project.clips[clip.id] as MidiClip; const ids = events.slice(0, 3).map(event => event.id);
  return { project, clip: saved, ids, source: captureMidiEventTransform(saved, kind, [...ids].reverse()) };
}
const identity: MidiEventTransformDraft = { startTick: '123', timeScale: '1', valueScale: '1', valueCenter: '0' };

describe('selected MIDI event transforms', () => {
  it.each(['control', 'bend'] as const)('transforms %s as one reversible edit preserving canonical order, identities and provenance', kind => {
    const { project, clip, ids, source } = fixture(kind); const before = structuredClone(project);
    const transformed = transformMidiEvents(source, { ...identity, startTick: '5000', timeScale: '0.5', valueScale: '-1', valueCenter: kind === 'control' ? '63.5' : '0' });
    expect(transformed.events.map(event => event.id)).toEqual(ids);
    expect(transformed.events.map(event => event.tick)).toEqual([5419, 5000, 5000]);
    expect(transformed.events.map(event => event.value)).toEqual(kind === 'control' ? [0.25, 0, 1] : [-0.75, -1, 0]);
    expect(transformed.operations.map(op => 'expectedRevision' in op ? op.expectedRevision : undefined)).toEqual([clip.revision, clip.revision + 1, clip.revision + 2]);
    const edit = transaction(project, 'Transform MIDI events', transformed.operations); const result = applyProjectTransaction(project, validateTransaction(edit));
    const changed = result.project.clips[clip.id] as MidiClip; const values = kind === 'control' ? changed.controls : changed.pitchBends;
    const original = kind === 'control' ? clip.controls : clip.pitchBends; const order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
    expect(kind === 'control' ? changed.controlOrder : changed.pitchBendOrder).toEqual(order);
    for (const event of transformed.events) expect(values[event.id]).toMatchObject({ ...event, revision: original[event.id].revision + 1, updatedAt: expect.any(String), updatedBy: edit.actor.id });
    expect(values[order[3]]).toEqual(original[order[3]]); expect(changed.durationTicks).toBe(clip.durationTicks); expect(changed.loopLengthTicks).toBe(clip.loopLengthTicks); expect(project).toEqual(before);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo transform', 'undo', result.patches); const undone = undo.clips[clip.id] as MidiClip;
    const undoValues = kind === 'control' ? undone.controls : undone.pitchBends;
    for (const id of order) expect(undoValues[id]).toMatchObject({ ...original[id], revision: ids.includes(id) ? original[id].revision + 2 : original[id].revision, updatedAt: expect.any(String) });
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo transform', 'redo', result.inversePatches); const redone = redo.clips[clip.id] as MidiClip; const redoValues = kind === 'control' ? redone.controls : redone.pitchBends;
    expect(kind === 'control' ? redone.controlOrder : redone.pitchBendOrder).toEqual(order);
    for (const id of order) expect(redoValues[id]).toMatchObject({ ...values[id], revision: ids.includes(id) ? original[id].revision + 3 : original[id].revision, updatedAt: expect.any(String) });
  });
  it('keeps exact stored values on identity and sequences revisions only for changed events', () => {
    const { source, clip, ids } = fixture(); source.events[0].value = 0.123456789123;
    expect(transformMidiEvents(source, identity).operations).toEqual([]);
    expect(transformMidiEvents(source, identity).events[0].value).toBe(0.123456789123);
    const flattened = transformMidiEvents(source, { ...identity, valueScale: '0' });
    expect(flattened.operations.map(op => 'eventId' in op && op.eventId)).toEqual(ids.slice(0, 2));
    expect(flattened.operations.map(op => 'expectedRevision' in op && op.expectedRevision)).toEqual([clip.revision, clip.revision + 1]);
  });
  it('allows rounded selected and unselected tick collisions without reordering', () => {
    const { project, source, clip } = fixture(); const result = transformMidiEvents(source, { ...identity, startTick: '5000', timeScale: '0.0001' });
    expect(result.events.map(event => event.tick)).toEqual([5000, 5000, 5000]);
    const saved = applyProjectTransaction(project, transaction(project, 'Collapse timing', result.operations)).project.clips[clip.id] as MidiClip;
    expect(saved.controlOrder).toEqual(clip.controlOrder); expect(saved.controlOrder.map(id => saved.controls[id].tick)).toEqual([5000, 5000, 5000, 5000]);
  });
  it('bounds exact timing and rejects nonfinite, empty and invalid settings without mutation', () => {
    const { source } = fixture(); const before = structuredClone(source);
    for (const [key, values] of Object.entries({ startTick: ['', '-1', '1.5', 'Infinity', String(Number.MAX_SAFE_INTEGER - 836)], timeScale: ['', '0', '-1', 'Infinity', '1e100'], valueScale: ['', 'Infinity', '2', '-1'], valueCenter: ['', 'NaN', '-1', '128'] })) {
      for (const value of values) expect(() => transformMidiEvents(source, { ...identity, [key]: value })).toThrow();
    }
    expect(source).toEqual(before);
    const maximum = transformMidiEvents(source, { ...identity, startTick: String(Number.MAX_SAFE_INTEGER - 837) }); expect(maximum.events[0].tick).toBe(Number.MAX_SAFE_INTEGER);
    const bend = fixture('bend').source; for (const valueCenter of ['-1.01', '1.01']) expect(() => transformMidiEvents(bend, { ...identity, valueCenter })).toThrow();
  });
  it('captures detached values and rejects stale batches until explicitly refreshed; deleted IDs cannot reappear', () => {
    const { project, clip, ids, source } = fixture(); const edit = transaction(project, 'Concurrent change', [{ kind: 'midi.control.update', clipId: clip.id, eventId: ids[0], changes: { value: 0.25 }, expectedRevision: clip.revision }]);
    const changed = applyProjectTransaction(project, edit).project; const before = structuredClone(changed);
    const draft = { ...identity, valueScale: '0.5' };
    expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale transform', transformMidiEvents(source, draft).operations))).toThrow(); expect(changed).toEqual(before);
    const current = changed.clips[clip.id] as MidiClip; const refreshed = captureMidiEventTransform(current, 'control', ids); expect(transformMidiEvents(refreshed, draft).events[0].value).toBe(0.125); expect(transformMidiEvents(source, draft).events[0].value).toBe(0.375);
    const removed = applyProjectTransaction(changed, transaction(changed, 'Remove', [{ kind: 'midi.control.delete', clipId: clip.id, eventId: ids[0], expectedRevision: current.revision }])).project;
    expect(() => captureMidiEventTransform(removed.clips[clip.id] as MidiClip, 'control', ids)).toThrow();
    const mutable = structuredClone(clip); const detached = captureMidiEventTransform(mutable, 'control', ids); mutable.controls[ids[0]].value = 0; expect(detached.events[0].value).toBe(0.75);
  });
  it('rejects empty, duplicate, excessive, missing, unindexed and inexact selections at capture', () => {
    const { clip, ids } = fixture(); for (const selected of [[], ['missing'], [ids[0], ids[0]], Array(513).fill(ids[0])]) expect(() => captureMidiEventTransform(clip, 'control', selected)).toThrow();
    expect(() => captureMidiEventTransform({ ...clip, controlOrder: [] }, 'control', ids)).toThrow();
    const invalid = structuredClone(clip); invalid.controls[ids[0]].tick = Number.MAX_SAFE_INTEGER + 1; expect(() => captureMidiEventTransform(invalid, 'control', ids)).toThrow();
  });
});
