import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction, type MidiClip } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { captureMidiEventPhrase, deleteMidiEvents, insertMidiEventPhrase, performMidiEventCut, prepareMidiEventCut, type MidiEventKind } from '../../src/renderer/midi-event-phrase';
import { parseMidiEventClipboard, serializeMidiEventClipboard } from '../../src/common/midi-event-clipboard';

function fixture(kind: MidiEventKind = 'control') {
  const empty = createProject('song', 'Event phrase'); const clip = makeMidiClip(empty.trackOrder[0], 0);
  const events = [960, 123, 123].map((tick, i) => ({ ...entity('event'), tick, value: [0.75, 1, 0][i], channel: [3, 0, 0][i], ...(kind === 'control' ? { controller: [11, 64, 64][i] } : {}) }));
  if (kind === 'control') { clip.controls = Object.fromEntries(events.map((event, i) => [event.id, { ...event, controller: [11, 64, 64][i] }])); clip.controlOrder = events.map(event => event.id); }
  else { clip.pitchBends = Object.fromEntries(events.map(event => [event.id, event])); clip.pitchBendOrder = events.map(event => event.id); }
  const project = applyProjectTransaction(empty, transaction(empty, 'Add clip', [{ kind: 'clip.add', clip }])).project;
  return { project, clip: project.clips[clip.id] as MidiClip, ids: events.map(event => event.id) };
}
describe('MIDI event phrase transactions', () => {
  it.each(['control', 'bend'] as const)('preserves %s order/channels across clips with relative timing, fresh attribution and atomic undo/redo', kind => {
    const source = fixture(kind); const text = serializeMidiEventClipboard(captureMidiEventPhrase(source.clip, kind, [...source.ids].reverse()));
    for (const id of [source.project.id, source.clip.id, ...source.ids]) expect(text).not.toContain(id);
    const phrase = parseMidiEventClipboard(text); expect(phrase.events.map(event => [event.tick, event.value, event.channel])).toEqual([[837, 0.75, 3], [0, 1, 0], [0, 0, 0]]);
    const destination = fixture(kind); const before = structuredClone(destination.project); const insertion = insertMidiEventPhrase(destination.clip, phrase, kind, '6001'); const edit = transaction(destination.project, 'Paste events', insertion.operations);
    const result = applyProjectTransaction(destination.project, validateTransaction(edit)); const clip = result.project.clips[destination.clip.id] as MidiClip; const data = kind === 'control' ? clip.controls : clip.pitchBends; const order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
    expect(order).toEqual([...destination.ids, ...insertion.ids]); insertion.ids.forEach((id, i) => { expect(source.ids).not.toContain(id); expect(data[id]).toMatchObject({ tick: [6838, 6001, 6001][i], value: [0.75, 1, 0][i], channel: [3, 0, 0][i], createdBy: edit.actor.id }); });
    if (kind === 'control') expect(insertion.ids.map(id => clip.controls[id].controller)).toEqual([11, 64, 64]); expect(destination.project).toEqual(before);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo paste', 'undo', result.patches); expect(kind === 'control' ? (undo.clips[clip.id] as MidiClip).controlOrder : (undo.clips[clip.id] as MidiClip).pitchBendOrder).toEqual(destination.ids);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo paste', 'redo', result.inversePatches); expect(kind === 'control' ? (redo.clips[clip.id] as MidiClip).controlOrder : (redo.clips[clip.id] as MidiClip).pitchBendOrder).toEqual(order);
  });
  it('rejects invalid selections, missing identities, inconsistent order, kind mismatch and timing overflow', () => {
    const { clip, ids } = fixture();
    for (const selected of [[], ['missing'], [ids[0], ids[0]], Array(513).fill(ids[0])]) expect(() => captureMidiEventPhrase(clip, 'control', selected)).toThrow();
    expect(() => captureMidiEventPhrase({ ...clip, controlOrder: [...ids, ids[0]] }, 'control', ids)).toThrow(/order/);
    const phrase = captureMidiEventPhrase(clip, 'control', ids); expect(() => insertMidiEventPhrase(clip, phrase, 'bend', '0')).toThrow(/Switch the event type/);
    for (const tick of ['', '-1', '1.5', String(Number.MAX_SAFE_INTEGER - 836)]) expect(() => insertMidiEventPhrase(clip, phrase, 'control', tick)).toThrow(/Start tick/);
    const exact = insertMidiEventPhrase(clip, phrase, 'control', String(Number.MAX_SAFE_INTEGER - 837)); expect(exact.operations[0]).toHaveProperty('event.tick', Number.MAX_SAFE_INTEGER);
    const invalid = structuredClone(clip); invalid.controls[ids[0]].tick = Infinity; expect(() => captureMidiEventPhrase(invalid, 'control', ids)).toThrow(/exact timing/);
  });
  it.each(['control', 'bend'] as const)('cuts %s only after copy and restores original event identities/order on undo', async kind => {
    const { project, clip, ids } = fixture(kind); const plan = prepareMidiEventCut(project, clip, kind, [ids[2], ids[1]]); const order: string[] = []; let result!: ReturnType<typeof applyProjectTransaction>;
    expect(await performMidiEventCut(plan, { write: async phrase => { order.push('copy'); expect(phrase.events.map(event => event.value)).toEqual([1, 0]); return { ok: true }; }, mayDelete: () => true, apply: async (edit, options) => { order.push('delete'); expect(options).toEqual({ preserveRevisions: true }); result = applyProjectTransaction(project, validateTransaction(edit)); return true; } })).toEqual({ status: 'cut' });
    expect(order).toEqual(['copy', 'delete']); const after = result.project.clips[clip.id] as MidiClip; expect(kind === 'control' ? after.controlOrder : after.pitchBendOrder).toEqual([ids[0]]);
    const undo = applyHistoryPatches(result.project, result.inversePatches, plan.edit.actor, 'Undo Cut', 'undo', result.patches); const restored = undo.clips[clip.id] as MidiClip; expect(kind === 'control' ? restored.controlOrder : restored.pitchBendOrder).toEqual(ids);
    expect(restored.notes).toEqual(clip.notes); for (const id of ids) { const event = kind === 'control' ? clip.controls[id] : clip.pitchBends[id]; expect(kind === 'control' ? restored.controls[id] : restored.pitchBends[id]).toMatchObject({ id, tick: event.tick, value: event.value, createdBy: event.createdBy, createdAt: event.createdAt }); }
  });
  it.each(['declined', 'throw', 'cancelled'] as const)('never deletes after a %s copy stage', async mode => {
    const { project, clip, ids } = fixture(); let calls = 0;
    const result = await performMidiEventCut(prepareMidiEventCut(project, clip, 'control', ids), { write: async () => { if (mode === 'throw') throw Error('Copy failed'); return mode === 'declined' ? { ok: false, error: 'Copy failed' } : { ok: true }; }, mayDelete: () => false, apply: async () => { calls++; return true; } });
    expect(result.status).toBe(mode === 'cancelled' ? 'copied' : 'copy-failed'); expect(calls).toBe(0);
  });
  it('rejects stale Paste/Delete batches atomically and never retries an unconfirmed Cut', async () => {
    const { project, clip, ids } = fixture(); const captured = captureMidiEventPhrase(clip, 'control', ids);
    const next = applyProjectTransaction(project, transaction(project, 'Concurrent edit', [{ kind: 'midi.control.update', clipId: clip.id, eventId: ids[0], changes: { value: 0.5 }, expectedRevision: clip.revision }])).project; const before = structuredClone(next);
    for (const operations of [deleteMidiEvents(clip, 'control', ids), insertMidiEventPhrase(clip, captured, 'control', '0').operations]) expect(() => applyProjectTransaction(next, transaction(next, 'Stale phrase', operations))).toThrow(); expect(next).toEqual(before);
    let calls = 0; expect(await performMidiEventCut(prepareMidiEventCut(project, clip, 'control', ids), { write: async () => ({ ok: true }), mayDelete: () => true, apply: async () => { calls++; throw Error('Lost response'); } })).toEqual({ status: 'copied', reason: 'failed', error: 'Lost response' }); expect(calls).toBe(1);
  });
});
