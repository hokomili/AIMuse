import type { AIMuseProject, MidiClip, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { validateMidiEventClipboard, type MidiEventClipboard } from '../common/midi-event-clipboard';
import { entity, transaction, type UiEditOptions } from './editor-helpers';

export type MidiEventKind = MidiEventClipboard['kind'];
export function selectedMidiEvents(clip: MidiClip, kind: MidiEventKind, ids: string[]) {
  const order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
  const data = kind === 'control' ? clip.controls : clip.pitchBends; const chosen = new Set(ids);
  if (!ids.length || ids.length > 512 || chosen.size !== ids.length || ids.some(id => !data[id] || !order.includes(id))) throw new Error('Select from 1 to 512 existing MIDI events without duplicate IDs.');
  const selected = order.filter(id => chosen.has(id)).map(id => data[id]);
  if (selected.length !== ids.length) throw new Error('The MIDI event order is inconsistent.');
  return selected;
}
export function captureMidiEventPhrase(clip: MidiClip, kind: MidiEventKind, ids: string[]): MidiEventClipboard {
  const selected = selectedMidiEvents(clip, kind, ids); const startTick = Math.min(...selected.map(event => event.tick));
  if (!Number.isSafeInteger(startTick) || startTick < 0 || selected.some(event => !Number.isSafeInteger(event.tick))) throw new Error('These MIDI events exceed exact timing bounds.');
  return validateMidiEventClipboard({ format: 'aimuse-midi-events', version: 1, ppq: 960, kind, events: selected.map(event => ({ tick: event.tick - startTick, value: event.value, channel: event.channel, ...(kind === 'control' ? { controller: clip.controls[event.id].controller } : {}) })) });
}
export function insertMidiEventPhrase(clip: MidiClip, value: unknown, kind: MidiEventKind, destination: string) {
  const phrase = validateMidiEventClipboard(value);
  if (phrase.kind !== kind) throw new Error(`This phrase contains ${phrase.kind === 'control' ? 'controller events' : 'pitch bends'}. Switch the event type before pasting.`);
  const span = Math.max(...phrase.events.map(event => event.tick)); const tick = Number(destination);
  if (!destination.trim() || !Number.isSafeInteger(tick) || tick < 0 || tick > Number.MAX_SAFE_INTEGER - span) throw new Error(`Start tick must be a whole number from 0 to ${Number.MAX_SAFE_INTEGER - span}.`);
  const ids = new Set([...Object.keys(clip.controls), ...Object.keys(clip.pitchBends)]); const added: string[] = [];
  const operations: ProjectOperation[] = phrase.events.map((values, index) => {
    const base = entity(kind === 'control' ? 'control' : 'bend');
    if (ids.has(base.id)) throw new Error('Could not create a unique MIDI event. Try again.');
    ids.add(base.id); added.push(base.id);
    const event = { ...base, ...values, tick: tick + values.tick };
    return phrase.kind === 'control' ? { kind: 'midi.control.add', clipId: clip.id, event: { ...event, controller: phrase.events[index].controller }, expectedRevision: clip.revision + index } : { kind: 'midi.pitch-bend.add', clipId: clip.id, event, expectedRevision: clip.revision + index };
  });
  return { ids: added, operations };
}
export function deleteMidiEvents(clip: MidiClip, kind: MidiEventKind, ids: string[]): ProjectOperation[] {
  return selectedMidiEvents(clip, kind, ids).map((event, index) => ({ kind: kind === 'control' ? 'midi.control.delete' : 'midi.pitch-bend.delete', clipId: clip.id, eventId: event.id, expectedRevision: clip.revision + index }));
}
export function prepareMidiEventCut(project: AIMuseProject, clip: MidiClip, kind: MidiEventKind, ids: string[]) {
  return { ids: [...ids], phrase: captureMidiEventPhrase(clip, kind, ids), edit: transaction(project, 'Cut MIDI events', deleteMidiEvents(clip, kind, ids)) };
}
export type MidiEventCutResult = { status: 'cut' } | { status: 'copy-failed'; error: string } | { status: 'copied'; reason: 'cancelled' | 'rejected' | 'failed'; error?: string };
export async function performMidiEventCut(plan: ReturnType<typeof prepareMidiEventCut>, actions: {
  write(phrase: MidiEventClipboard): Promise<{ ok: true } | { ok: false; error: string }>;
  mayDelete(): boolean; apply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}): Promise<MidiEventCutResult> {
  try { const result = await actions.write(plan.phrase); if (!result.ok) return { status: 'copy-failed', error: result.error }; }
  catch (cause) { return { status: 'copy-failed', error: cause instanceof Error ? cause.message : 'Clipboard access failed.' }; }
  if (!actions.mayDelete()) return { status: 'copied', reason: 'cancelled' };
  try { return await actions.apply(plan.edit, { preserveRevisions: true }) ? { status: 'cut' } : { status: 'copied', reason: 'rejected' }; }
  catch (cause) { return { status: 'copied', reason: 'failed', error: cause instanceof Error ? cause.message : 'Deletion failed.' }; }
}
