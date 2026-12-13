import type { MidiNote } from '@aimuse/core';

export type MidiNoteValues = Pick<MidiNote, 'startTick' | 'durationTicks' | 'pitch' | 'velocity' | 'releaseVelocity' | 'channel' | 'probability'>;
export interface MidiNoteClipboard { format: 'aimuse-midi-notes'; version: 1; ppq: 960; notes: MidiNoteValues[] }
export const MIDI_NOTE_CLIPBOARD_MAX_TEXT = 262_144;
const fields = ['startTick', 'durationTicks', 'pitch', 'velocity', 'releaseVelocity', 'channel', 'probability'] as const;

export function musicalNoteValues(note: MidiNoteValues): MidiNoteValues {
  return { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability };
}

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
}

/** Only bounded, versioned musical data crosses the clipboard IPC boundary. */
export function validateMidiNoteClipboard(value: unknown): MidiNoteClipboard {
  if (!record(value, ['format', 'version', 'ppq', 'notes']) || value.format !== 'aimuse-midi-notes' || value.version !== 1 || value.ppq !== 960 || !Array.isArray(value.notes) || !value.notes.length || value.notes.length > 512) throw new Error('Clipboard must contain an AIMuse note phrase (version 1, up to 512 notes).');
  const notes = value.notes.map(raw => {
    if (!record(raw, fields)) throw new Error('Invalid AIMuse clipboard note fields.');
    const number = (key: typeof fields[number], min: number, max: number, integer = false) => {
      const n = raw[key]; if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || integer && !Number.isSafeInteger(n)) throw new Error(`Invalid AIMuse clipboard note ${key}.`); return n;
    };
    const startTick = number('startTick', 0, Number.MAX_SAFE_INTEGER - 1, true);
    return { startTick, durationTicks: number('durationTicks', 1, Number.MAX_SAFE_INTEGER - startTick, true), pitch: number('pitch', 0, 127, true), velocity: number('velocity', 0, 1), releaseVelocity: number('releaseVelocity', 0, 1), channel: number('channel', 0, 15, true), probability: number('probability', 0, 1) };
  });
  if (Math.min(...notes.map(note => note.startTick)) !== 0) throw new Error('An AIMuse clipboard phrase must start at relative tick zero.');
  return { format: 'aimuse-midi-notes', version: 1, ppq: 960, notes };
}

export function parseMidiNoteClipboard(text: unknown): MidiNoteClipboard {
  if (typeof text !== 'string' || !text.length) throw new Error('Clipboard does not contain an AIMuse note phrase.');
  if (text.length > MIDI_NOTE_CLIPBOARD_MAX_TEXT) throw new Error('Clipboard text is too large for an AIMuse note phrase.');
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('Clipboard does not contain an AIMuse note phrase.'); }
  return validateMidiNoteClipboard(value);
}

export function serializeMidiNoteClipboard(value: unknown): string { return JSON.stringify(validateMidiNoteClipboard(value)); }
