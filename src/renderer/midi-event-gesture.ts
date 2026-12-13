import type { MidiClip, ProjectOperation } from '@aimuse/core';
import { selectedMidiEvents } from './midi-event-phrase';
import { snapTickDelta, timePointerTick, type TimeGridWindow } from './time-grid';

export type MidiEventKind = 'control' | 'bend';
export interface MidiEventPosition { tick: number; value: number }
export interface IdentifiedMidiEventPosition extends MidiEventPosition { id: string }
interface MidiEventMoveBounds { eventId: string; startTick: number; endTick: number }
type MidiEventUpdate = Extract<ProjectOperation, { kind: 'midi.control.update' | 'midi.pitch-bend.update' }>;

/** Place a new event on the clip-origin grid, keeping the continuous normalized value. */
export function midiEventPointerPosition(kind: MidiEventKind, view: TimeGridWindow, snapTicks: number, x: number, y: number, width: number, height: number): MidiEventPosition {
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('The MIDI event graph has invalid dimensions.');
  const level = Math.max(0, Math.min(1, y / height));
  return { tick: timePointerTick(view, x / width, snapTicks), value: kind === 'control' ? 1 - level : 1 - 2 * level };
}

function validate(position: MidiEventPosition, kind: MidiEventKind) {
  if (!Number.isSafeInteger(position.tick) || position.tick < 0 || !Number.isFinite(position.value) || position.value < (kind === 'control' ? 0 : -1) || position.value > 1) throw new Error('This MIDI event exceeds exact timing or value bounds. Correct it before moving.');
}

export function moveMidiEvent(original: MidiEventPosition, kind: MidiEventKind, ticks: number, value: number, endTick = Number.MAX_SAFE_INTEGER, startTick = 0): MidiEventPosition {
  validate(original, kind);
  if (!Number.isSafeInteger(startTick) || startTick < 0 || startTick > original.tick || !Number.isSafeInteger(endTick) || endTick < original.tick || !Number.isFinite(ticks) || !Number.isFinite(value)) throw new Error('The MIDI event graph has invalid movement bounds.');
  return { tick: original.tick + Math.max(startTick - original.tick, Math.min(endTick - original.tick, Math.round(ticks))), value: Math.max(kind === 'control' ? 0 : -1, Math.min(1, original.value + value)) };
}

export function previewMidiEventDrag(original: MidiEventPosition, kind: MidiEventKind, dx: number, dy: number, width: number, height: number, endTick: number, startTick = 0): MidiEventPosition {
  if (![dx, dy, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('The MIDI event graph has invalid dimensions.');
  const moving = Math.hypot(dx, dy) >= 4;
  return moveMidiEvent(original, kind, moving ? Math.max(-1, Math.min(1, dx / width)) * (endTick - startTick) : 0, moving ? -dy / height * (kind === 'control' ? 1 : 2) : 0, endTick, startTick);
}

export function midiEventMove(clip: MidiClip, kind: MidiEventKind, eventId: string, position: MidiEventPosition): MidiEventUpdate[] {
  const original = kind === 'control' ? clip.controls[eventId] : clip.pitchBends[eventId];
  if (!original) throw new Error('The MIDI event no longer exists.');
  validate(position, kind);
  const changes: Partial<MidiEventPosition> = {};
  if (position.tick !== original.tick) changes.tick = position.tick;
  if (position.value !== original.value) changes.value = position.value;
  return Object.keys(changes).length ? [{ kind: kind === 'control' ? 'midi.control.update' : 'midi.pitch-bend.update', clipId: clip.id, eventId, changes, expectedRevision: clip.revision }] : [];
}

/** Clamp one common delta so selected timing/value intervals survive every bound. */
export function moveMidiEvents(originals: IdentifiedMidiEventPosition[], kind: MidiEventKind, ticks: number, value: number, bounds?: MidiEventMoveBounds): IdentifiedMidiEventPosition[] {
  if (!originals.length || originals.length > 512 || new Set(originals.map(event => event.id)).size !== originals.length) throw new Error('Select from 1 to 512 MIDI events without duplicate IDs.');
  originals.forEach(event => validate(event, kind));
  if (!Number.isFinite(ticks) || !Number.isFinite(value)) throw new Error('The MIDI event graph has invalid movement bounds.');
  let minimum = -Math.min(...originals.map(event => event.tick)); let maximum = Number.MAX_SAFE_INTEGER - Math.max(...originals.map(event => event.tick));
  if (bounds) {
    const anchor = originals.find(event => event.id === bounds.eventId);
    if (!anchor) throw new Error('The focused MIDI event is not in the selection.');
    moveMidiEvent(anchor, kind, 0, 0, bounds.endTick, bounds.startTick);
    minimum = Math.max(minimum, bounds.startTick - anchor.tick); maximum = Math.min(maximum, bounds.endTick - anchor.tick);
  }
  const deltaTick = Math.max(minimum, Math.min(maximum, Math.round(ticks)));
  const minValue = kind === 'control' ? 0 : -1; const lowest = Math.min(...originals.map(event => event.value)); const highest = Math.max(...originals.map(event => event.value));
  const lower = minValue - lowest; const upper = 1 - highest; const deltaValue = Math.max(lower, Math.min(upper, value));
  // Pin the limiting members exactly; subtraction/addition can otherwise leave
  // a bend at -0.9999999999999999 instead of its declared endpoint.
  return originals.map(event => ({ id: event.id, tick: event.tick + deltaTick, value: deltaValue === lower && event.value === lowest ? minValue : deltaValue === upper && event.value === highest ? 1 : event.value + deltaValue }));
}

export function previewMidiEventsDrag(originals: IdentifiedMidiEventPosition[], kind: MidiEventKind, eventId: string, dx: number, dy: number, width: number, height: number, endTick: number, startTick = 0, snapTicks = 1) {
  if (![dx, dy, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('The MIDI event graph has invalid dimensions.');
  const moving = Math.hypot(dx, dy) >= 4;
  return moveMidiEvents(originals, kind, snapTickDelta(moving ? Math.max(-1, Math.min(1, dx / width)) * (endTick - startTick) : 0, snapTicks), moving ? -dy / height * (kind === 'control' ? 1 : 2) : 0, { eventId, startTick, endTick });
}

export function midiEventsMove(clip: MidiClip, kind: MidiEventKind, positions: IdentifiedMidiEventPosition[]): MidiEventUpdate[] {
  const originals = selectedMidiEvents(clip, kind, positions.map(event => event.id)); const updated = new Map(positions.map(event => [event.id, event]));
  const operations: MidiEventUpdate[] = [];
  for (const event of originals) for (const operation of midiEventMove(clip, kind, event.id, updated.get(event.id)!)) operations.push({ ...operation, expectedRevision: clip.revision + operations.length });
  return operations;
}
