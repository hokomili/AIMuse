import { describe, expect, it } from 'vitest';
import { entityBase, type MidiControlEvent } from '@aimuse/core';
import { sustainNoteOff } from '../../src/main/midi-sustain';

function fixture(events: Array<[number, number, number?]>) {
  const controls = events.map(([tick, value, channel = 0]): MidiControlEvent => ({ ...entityBase('cc'), controller: 64, tick, value, channel }));
  const clip = { controls: Object.fromEntries(controls.map(event => [event.id, event])), controlOrder: controls.map(event => event.id) };
  const off = (end: number, channel = 0, cycleEnd = 1000) => sustainNoteOff(clip)({ startTick: 0, durationTicks: end, channel }, cycleEnd);
  return { clip, controls, off };
}

describe('clip/channel sustain timing', () => {
  it('holds only notes released under the pedal, including before/on event boundaries', () => {
    const { off } = fixture([[100, 1], [400, 0], [450, 1], [500, 0]]);
    expect([off(99), off(100), off(399), off(400), off(420), off(450), off(510)]).toEqual([99, 400, 400, 400, 420, 500, 510]);
  });
  it('uses binary normalized threshold, matching displayed MIDI 63/64 boundary', () => {
    for (const [value, expected] of [[0, 200], [63 / 127, 200], [0.49999, 200], [0.5, 800], [64 / 127, 800], [1, 800]]) {
      expect(fixture([[0, value], [800, 0]]).off(200)).toBe(expected);
    }
  });
  it('keeps channels separate, ignores other CCs and clamps absent/late releases to the cycle', () => {
    const { controls, off } = fixture([[100, 1, 15], [200, 1, 0], [900, 0, 15]]);
    controls[1].controller = 7;
    expect(off(300, 0)).toBe(300); expect(off(300, 15)).toBe(900);
    expect(off(300, 15, 600)).toBe(600); expect(off(1100, 0)).toBe(1000);
    controls[2].value = 1; expect(off(300, 15)).toBe(1000);
  });
  it('uses chronological order and the last canonical event for equal ticks without mutation', () => {
    const { clip, controls, off } = fixture([[500, 0], [100, 1], [100, 0], [200, 1]]);
    const before = JSON.stringify(clip);
    expect(off(150)).toBe(150); expect(off(250)).toBe(500); expect(JSON.stringify(clip)).toBe(before);
    clip.controlOrder = [controls[0].id, controls[2].id, controls[1].id, controls[3].id];
    expect(off(150)).toBe(500);
  });
  it('does not carry the preceding cycle pedal state into the next repetition', () => {
    const { off } = fixture([[500, 1], [1100, 0]]);
    expect(off(100)).toBe(100); expect(off(600)).toBe(1000); expect(off(100)).toBe(100);
  });
});
