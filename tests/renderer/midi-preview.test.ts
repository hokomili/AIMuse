import { describe, expect, it } from 'vitest';
import { entityBase, type MidiClip, type MidiNote } from '@aimuse/core';
import { midiPreview, MIDI_PREVIEW_LIMIT } from '../../src/renderer/midi-preview';

function clip(notes: Array<Partial<MidiNote>> = []): MidiClip {
  const values = notes.map(value => ({ ...entityBase('note'), startTick: 0, durationTicks: 240, pitch: 60, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1, ...value }));
  return { ...entityBase('clip'), kind: 'midi', trackId: 'track', name: 'Preview', color: '#fff', startTick: 0, durationTicks: 1920, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(values.map(note => [note.id, note])), noteOrder: values.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
}

describe('MIDI arrangement preview', () => {
  it('distinguishes empty notes from notes outside the clip without drawing decorative content', () => {
    expect(midiPreview(clip())).toMatchObject({ rectangles: [], emptyLabel: 'No notes', truncated: false });
    expect(midiPreview(clip([{ startTick: 1920 }]))).toMatchObject({ rectangles: [], emptyLabel: 'No notes in range' });
  });
  it('keeps the full MIDI pitch range and clipped note ends within the preview', () => {
    const result = midiPreview(clip([{ pitch: 0 }, { pitch: 127, startTick: 1919, durationTicks: 480 }]));
    expect(result.rectangles).toHaveLength(2);
    expect(result.rectangles[0].bottom).toBe(0); expect(result.rectangles[1].bottom).toBe(85);
    for (const note of result.rectangles) { expect(note.left).toBeGreaterThanOrEqual(0); expect(note.left + note.width).toBeLessThanOrEqual(100); }
  });
  it('repeats notes at actual loop offsets and clips their ends to each cycle', () => {
    const value = clip([{ startTick: 120, durationTicks: 960 }, { startTick: 700 }]); value.loopEnabled = true; value.loopLengthTicks = 480; value.durationTicks = 1600;
    const result = midiPreview(value); expect(result.truncated).toBe(false);
    expect(result.rectangles.map(note => note.left)).toEqual([7.5, 37.5, 67.5, 97.5]);
    expect(result.rectangles.map(note => note.width)).toEqual([22.5, 22.5, 22.5, 2.5]);
    value.loopLengthTicks = undefined; expect(midiPreview(value)).toMatchObject({ rectangles: [], emptyLabel: 'Set loop length' });
  });
  it('bounds dense loop output and discloses truncation without changing the clip', () => {
    const value = clip([{ durationTicks: 1 }]); value.durationTicks = 1_000_000; value.loopEnabled = true; value.loopLengthTicks = 1;
    const original = structuredClone(value); const result = midiPreview(value);
    expect(result.rectangles).toHaveLength(MIDI_PREVIEW_LIMIT); expect(result.truncated).toBe(true); expect(value).toEqual(original);
    value.durationTicks = MIDI_PREVIEW_LIMIT; expect(midiPreview(value).truncated).toBe(false);
  });
});
