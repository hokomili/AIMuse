import type { MidiNote } from '@aimuse/core';
import { makeNote } from './editor-helpers';

export interface MidiNoteDraft { startTick: string; durationTicks: string; pitch: string; velocity: string; channel: string }

/** Creation fields are exact values, independent of the pointer snap grid. */
export function noteFromDraft(draft: MidiNoteDraft): MidiNote {
  const integer = (key: keyof MidiNoteDraft, label: string, min: number, max: number) => {
    const value = Number(draft[key]);
    if (!draft[key].trim() || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
    return value;
  };
  const startTick = integer('startTick', 'Start tick', 0, Number.MAX_SAFE_INTEGER - 1);
  const durationTicks = integer('durationTicks', 'Length', 1, Number.MAX_SAFE_INTEGER - startTick);
  const pitch = integer('pitch', 'Pitch', 0, 127);
  const velocity = integer('velocity', 'Velocity', 0, 127);
  const channel = integer('channel', 'Channel', 1, 16);
  return { ...makeNote(startTick, pitch, durationTicks, velocity / 127), channel: channel - 1 };
}
