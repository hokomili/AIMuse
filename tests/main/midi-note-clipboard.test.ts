import { describe, expect, it } from 'vitest';
import { parseMidiNoteClipboard, serializeMidiNoteClipboard, validateMidiNoteClipboard, MIDI_NOTE_CLIPBOARD_MAX_TEXT } from '../../src/common/midi-note-clipboard';
import { createMidiNoteClipboardAccess } from '../../src/main/midi-note-clipboard';

const note = { startTick: 0, durationTicks: 480, pitch: 60, velocity: 0.37, releaseVelocity: 0.29, channel: 3, probability: 0.81 };
const phrase = () => ({ format: 'aimuse-midi-notes', version: 1, ppq: 960, notes: [{ ...note }, { ...note, startTick: 960, pitch: 64 }] });

describe('Bounded musical clipboard contract', () => {
  it('round-trips only exact musical values with detached validation results', () => {
    const original = phrase(); const text = serializeMidiNoteClipboard(original); const parsed = parseMidiNoteClipboard(text);
    expect(parsed).toEqual(original); parsed.notes[0].velocity = 1; expect(original.notes[0].velocity).toBe(0.37);
    expect(text).not.toContain('createdBy'); expect(text).not.toContain('revision'); expect(text).not.toContain('note_');
  });
  it.each([
    null, [], {}, { ...phrase(), version: 2 }, { ...phrase(), ppq: 480 }, { ...phrase(), format: 'other' },
    { ...phrase(), projectId: 'private-project' }, { ...phrase(), notes: [] }, { ...phrase(), notes: [null] },
    { ...phrase(), notes: [{ ...note, id: 'source-identity' }] }, { ...phrase(), notes: [{ ...note, velocity: '0.5' }] },
    { ...phrase(), notes: [{ ...note, startTick: 1 }] }, { ...phrase(), notes: Array.from({ length: 513 }, () => note) },
  ])('rejects invalid headers, identities, values and counts: %j', value => { expect(() => validateMidiNoteClipboard(value)).toThrow(); });
  it.each([
    { startTick: -1 }, { startTick: 0.5 }, { startTick: Number.MAX_SAFE_INTEGER }, { durationTicks: 0 }, { durationTicks: 1.5 },
    { pitch: 128 }, { pitch: -1 }, { velocity: NaN }, { velocity: Infinity }, { velocity: 1.1 },
    { releaseVelocity: -0.1 }, { probability: 1.1 }, { channel: 16 }, { channel: 1.5 },
  ])('rejects invalid note values %j', changes => { expect(() => validateMidiNoteClipboard({ ...phrase(), notes: [{ ...note, ...changes }] })).toThrow(); });
  it('admits zero/full boundaries, 512 notes and exact safe ending ticks', () => {
    const notes = Array.from({ length: 512 }, (_, index) => ({ ...note, startTick: index ? Number.MAX_SAFE_INTEGER - 1 : 0, durationTicks: 1, pitch: index % 128, velocity: 0, releaseVelocity: 1, probability: 0, channel: 15 }));
    const text = serializeMidiNoteClipboard({ ...phrase(), notes }); expect(text.length).toBeLessThan(MIDI_NOTE_CLIPBOARD_MAX_TEXT);
    expect(parseMidiNoteClipboard(text).notes).toHaveLength(512);
  });
  it('rejects foreign, malformed, oversized or absent text without returning its contents', () => {
    for (const text of [undefined, '', 'private clipboard text', '{', ' '.repeat(MIDI_NOTE_CLIPBOARD_MAX_TEXT + 1)]) expect(() => parseMidiNoteClipboard(text)).toThrow(/AIMuse|too large/);
    expect(() => parseMidiNoteClipboard('private clipboard text')).not.toThrow('private clipboard text');
  });
});

describe('Desktop musical clipboard adapter', () => {
  it('validates before writing and reads through validation without changing clipboard data', () => {
    let text = 'existing text'; let writes = 0;
    const access = createMidiNoteClipboardAccess({ readText: () => text, writeText: value => { text = value; writes++; } });
    expect(() => access.write({ ...phrase(), notes: [{ ...note, createdBy: 'agent' }] })).toThrow(); expect(text).toBe('existing text'); expect(writes).toBe(0);
    access.write(phrase()); expect(writes).toBe(1); expect(access.read()).toEqual(phrase()); expect(writes).toBe(1);
    text = 'private clipboard text'; expect(() => access.read()).toThrow('AIMuse'); expect(text).toBe('private clipboard text');
  });
  it('reports unavailable clipboard access without leaking native diagnostics', () => {
    const access = createMidiNoteClipboardAccess({ readText: () => { throw new Error('native secret'); }, writeText: () => { throw new Error('native secret'); } });
    expect(() => access.read()).toThrow('Cannot read the system clipboard'); expect(() => access.write(phrase())).toThrow('Cannot write to the system clipboard');
  });
});
