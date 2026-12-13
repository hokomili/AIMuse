import type { MidiClip } from '@aimuse/core';

/** Chronological evaluation with the saved list breaking ties, never object key order. */
function orderedEvents<T extends { id: string; tick: number }>(clipId: string, label: string, order: string[], records: Record<string, T>): T[] {
  if (new Set(order).size !== order.length || Object.keys(records).length !== order.length || order.some(id => !Object.hasOwn(records, id) || records[id].id !== id)) throw new Error(`MIDI clip ${clipId} has an invalid ${label} order.`);
  return order.map(id => records[id]).sort((a, b) => a.tick - b.tick);
}

export function orderedMidiControls(clip: Pick<MidiClip, 'id' | 'controls' | 'controlOrder'>) {
  return orderedEvents(clip.id, 'control', clip.controlOrder, clip.controls);
}

export function orderedMidiBends(clip: Pick<MidiClip, 'id' | 'pitchBends' | 'pitchBendOrder'>) {
  return orderedEvents(clip.id, 'pitch-bend', clip.pitchBendOrder, clip.pitchBends);
}
