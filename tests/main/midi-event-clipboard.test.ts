import { describe, expect, it } from 'vitest';
import { MIDI_EVENT_CLIPBOARD_MAX_TEXT, parseMidiEventClipboard, serializeMidiEventClipboard, validateMidiEventClipboard } from '../../src/common/midi-event-clipboard';
import { createMidiEventClipboardAccess } from '../../src/main/midi-event-clipboard';

const event = { tick: 0, controller: 64, value: 1, channel: 15 };
const phrase = () => ({ format: 'aimuse-midi-events', version: 1, ppq: 960, kind: 'control', events: [{ ...event }, { ...event, value: 0 }] });
describe('MIDI event clipboard boundary', () => {
  it('round-trips detached same-tick controller events in array order and signed bends without identities', () => {
    const source = phrase(); const result = parseMidiEventClipboard(serializeMidiEventClipboard(source)); expect(result).toEqual(source); result.events[0].value = 0.5; expect(source.events[0].value).toBe(1);
    const bend = { ...source, kind: 'bend', events: [{ tick: 0, value: -1, channel: 0 }, { tick: Number.MAX_SAFE_INTEGER, value: 1, channel: 15 }] }; expect(validateMidiEventClipboard(bend)).toEqual(bend);
  });
  it.each([null, [], {}, { ...phrase(), format: 'aimuse-midi-notes' }, { ...phrase(), version: 2 }, { ...phrase(), ppq: 480 }, { ...phrase(), kind: 'note' }, { ...phrase(), projectId: 'private' }, { ...phrase(), events: [] }, { ...phrase(), events: Array.from({ length: 513 }, () => event) }, { ...phrase(), events: [{ ...event, tick: 1 }] }])('rejects malformed headers/counts/origin: %j', raw => { expect(() => validateMidiEventClipboard(raw)).toThrow(); });
  it.each([{ id: 'private' }, { createdBy: 'private' }, { revision: 0 }, { tick: -1 }, { tick: 0.5 }, { tick: Number.MAX_SAFE_INTEGER + 1 }, { tick: '0' }, { controller: -1 }, { controller: 128 }, { controller: 1.5 }, { value: -0.01 }, { value: 1.01 }, { value: NaN }, { value: Infinity }, { channel: 16 }, { channel: -1 }, { channel: 0.5 }])('rejects invalid musical values and metadata: %j', changes => { expect(() => validateMidiEventClipboard({ ...phrase(), events: [{ ...event, ...changes }] })).toThrow(); });
  it('requires exactly the fields for the event kind and permits 512 equal-tick events', () => {
    expect(() => validateMidiEventClipboard({ ...phrase(), kind: 'bend' })).toThrow(); expect(() => validateMidiEventClipboard({ ...phrase(), events: [{ tick: 0, value: 0, channel: 0 }] })).toThrow();
    expect(validateMidiEventClipboard({ ...phrase(), events: Array.from({ length: 512 }, () => event) }).events).toHaveLength(512);
    expect(() => validateMidiEventClipboard({ ...phrase(), kind: 'bend', events: [{ tick: 0, value: -1.01, channel: 0 }] })).toThrow();
  });
  it('validates before writing and sanitizes foreign text/native errors using injected storage only', () => {
    let text = 'private text'; let writes = 0; const access = createMidiEventClipboardAccess({ readText: () => text, writeText: next => { text = next; writes++; } });
    expect(() => access.write({ ...phrase(), id: 'private' })).toThrow(); expect(writes).toBe(0); expect(text).toBe('private text'); expect(() => access.read()).not.toThrow('private text');
    access.write(phrase()); expect(access.read()).toEqual(phrase()); expect(writes).toBe(1);
    for (const raw of [undefined, '', '{', 'private text', ' '.repeat(MIDI_EVENT_CLIPBOARD_MAX_TEXT + 1)]) expect(() => parseMidiEventClipboard(raw)).toThrow(/AIMuse|too large/);
    const failed = createMidiEventClipboardAccess({ readText: () => { throw Error('secret'); }, writeText: () => { throw Error('secret'); } }); expect(() => failed.read()).toThrow('Cannot read the system clipboard'); expect(() => failed.write(phrase())).toThrow('Cannot write to the system clipboard');
  });
});
