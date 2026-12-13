import type { MidiControlEvent, MidiPitchBendEvent } from '@aimuse/core';

export type MidiControlValues = Pick<MidiControlEvent, 'tick' | 'controller' | 'value' | 'channel'>;
export type MidiBendValues = Pick<MidiPitchBendEvent, 'tick' | 'value' | 'channel'>;
export type MidiEventClipboard = { format: 'aimuse-midi-events'; version: 1; ppq: 960 } & (
  { kind: 'control'; events: MidiControlValues[] } | { kind: 'bend'; events: MidiBendValues[] }
);
export const MIDI_EVENT_CLIPBOARD_MAX_TEXT = 262_144;
function record(value: unknown, fields: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && fields.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => fields.includes(key));
}

/** Array order is musical data: equal-tick events retain their captured precedence. */
export function validateMidiEventClipboard(value: unknown): MidiEventClipboard {
  if (!record(value, ['format', 'version', 'ppq', 'kind', 'events']) || value.format !== 'aimuse-midi-events' || value.version !== 1 || value.ppq !== 960 || !['control', 'bend'].includes(value.kind as string) || !Array.isArray(value.events) || !value.events.length || value.events.length > 512) throw new Error('Clipboard must contain an AIMuse controller or pitch-bend phrase (up to 512 events).');
  const control = value.kind === 'control';
  const events = value.events.map(raw => {
    if (!record(raw, control ? ['tick', 'controller', 'value', 'channel'] : ['tick', 'value', 'channel'])) throw new Error('Invalid AIMuse MIDI event clipboard fields.');
    const number = (key: string, min: number, max: number, integer = false) => {
      const n = raw[key]; if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || integer && !Number.isSafeInteger(n)) throw new Error(`Invalid AIMuse MIDI event clipboard ${key}.`); return n;
    };
    return { tick: number('tick', 0, Number.MAX_SAFE_INTEGER, true), value: number('value', control ? 0 : -1, 1), channel: number('channel', 0, 15, true), ...(control ? { controller: number('controller', 0, 127, true) } : {}) };
  });
  if (!events.some(event => event.tick === 0)) throw new Error('An AIMuse MIDI event phrase must start at relative tick zero.');
  return control ? { format: 'aimuse-midi-events', version: 1, ppq: 960, kind: 'control', events: events as MidiControlValues[] } : { format: 'aimuse-midi-events', version: 1, ppq: 960, kind: 'bend', events };
}
export function parseMidiEventClipboard(text: unknown): MidiEventClipboard {
  if (typeof text !== 'string' || !text.length) throw new Error('Clipboard does not contain an AIMuse MIDI event phrase.');
  if (text.length > MIDI_EVENT_CLIPBOARD_MAX_TEXT) throw new Error('Clipboard text is too large for an AIMuse MIDI event phrase.');
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('Clipboard does not contain an AIMuse MIDI event phrase.'); }
  return validateMidiEventClipboard(value);
}
export function serializeMidiEventClipboard(value: unknown): string { return JSON.stringify(validateMidiEventClipboard(value)); }
