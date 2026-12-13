import type { MidiClip, MidiControlEvent, MidiPitchBendEvent, ProjectOperation } from '@aimuse/core';
import { captureMidiEventPhrase, selectedMidiEvents, type MidiEventKind } from './midi-event-phrase';

export interface MidiEventTransformDraft { startTick: string; timeScale: string; valueScale: string; valueCenter: string }
export interface MidiEventTransformSource {
  clipId: string; revision: number; kind: MidiEventKind;
  events: Array<MidiControlEvent | MidiPitchBendEvent>; startTick: number; endTick: number;
}

export function captureMidiEventTransform(clip: MidiClip, kind: MidiEventKind, ids: string[]): MidiEventTransformSource {
  captureMidiEventPhrase(clip, kind, ids);
  const events = structuredClone(selectedMidiEvents(clip, kind, ids));
  return { clipId: clip.id, revision: clip.revision, kind, events, startTick: Math.min(...events.map(event => event.tick)), endTick: Math.max(...events.map(event => event.tick)) };
}

function finite(text: string, label: string) {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

/** Keep saved identities and order, including ties. Only changed events consume revisions. */
export function transformMidiEvents(source: MidiEventTransformSource, draft: MidiEventTransformDraft) {
  const start = finite(draft.startTick, 'Start tick');
  if (!Number.isSafeInteger(start) || start < 0) throw new Error('Start tick must be an exact nonnegative whole number.');
  const time = finite(draft.timeScale, 'Time multiplier');
  if (time <= 0) throw new Error('Time multiplier must be greater than zero.');
  const scale = finite(draft.valueScale, 'Value multiplier'); const center = finite(draft.valueCenter, 'Value center');
  const min = source.kind === 'control' ? 0 : -1; const max = source.kind === 'control' ? 127 : 1;
  if (center < min || center > max) throw new Error(`Value center must be from ${min} to ${max}.`);
  const origin = source.kind === 'control' ? center / 127 : center;
  const operations: ProjectOperation[] = [];
  const events = source.events.map(event => {
    const distance = (event.tick - source.startTick) * time;
    if (!Number.isFinite(distance) || distance > Number.MAX_SAFE_INTEGER || Math.round(distance) > Number.MAX_SAFE_INTEGER - start) throw new Error('Transformed timing exceeds the supported tick range.');
    const tick = start + Math.round(distance);
    const value = scale === 1 ? event.value : origin + (event.value - origin) * scale;
    if (!Number.isFinite(value) || value < min || value > 1) throw new Error(`Transformed values must stay from ${min} to ${max}. Change the multiplier or center.`);
    if (tick !== event.tick || value !== event.value) operations.push({ kind: source.kind === 'control' ? 'midi.control.update' : 'midi.pitch-bend.update', clipId: source.clipId, eventId: event.id, changes: { tick, value }, expectedRevision: source.revision + operations.length });
    return { ...event, tick, value };
  });
  return { events, operations };
}
