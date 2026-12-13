import { describe, expect, it } from 'vitest';
import { createSynthEnvelope } from '../../src/main/render-envelope';

describe('Muse Synth linear amplitude envelope', () => {
  it.each([44100, 48000, 96000])('meets attack, decay, sustain and release boundaries at %i Hz', rate => {
    const envelope = createSynthEnvelope(rate, { attack: 0.1, decay: 0.2, sustain: 0.25, release: 0.4 }, rate);
    for (const [seconds, amplitude] of [[0, 0], [0.05, 0.5], [0.1, 1], [0.2, 0.625], [0.3, 0.25], [0.8, 0.25], [1, 0.25], [1.2, 0.125], [1.4, 0], [2, 0]]) {
      expect(envelope(seconds * rate)).toBeCloseTo(amplitude, 12);
    }
  });
  it.each([[0.05, 0.5], [0.2, 0.625], [0.5, 0.25]])('releases from the actual level when note-off occurs at %f seconds', (noteOff, level) => {
    const rate = 48000;
    const envelope = createSynthEnvelope(rate, { attack: 0.1, decay: 0.2, sustain: 0.25, release: 0.1 }, noteOff * rate);
    expect(envelope(noteOff * rate)).toBeCloseTo(level, 12);
    expect(envelope((noteOff + 0.05) * rate)).toBeCloseTo(level / 2, 12);
    expect(envelope((noteOff + 0.1) * rate)).toBeCloseTo(0, 12);
    expect(Math.abs(envelope(noteOff * rate) - envelope(noteOff * rate - 1))).toBeLessThan(1.01 / (rate * 0.1));
  });
  it('allows zero sustain plucks and zero decay without dividing by zero', () => {
    const pluck = createSynthEnvelope(48000, { attack: 0, decay: 0.1, sustain: 0, release: 1 }, 48000);
    expect(pluck(0)).toBe(0); expect(pluck(1)).toBe(1); expect(pluck(2401)).toBe(0.5);
    expect(pluck(4801)).toBe(0); expect(pluck(48000)).toBe(0);
    const immediate = createSynthEnvelope(48000, { attack: 0, decay: 0, sustain: 0.25, release: 0 }, 20);
    expect([0, 1, 19, 20, 21].map(immediate)).toEqual([0, 0.25, 0.25, 0.25, 0]);
  });
  it('is sample-exact to the old attack/release law with sustain one, including sub-sample times', () => {
    for (const rate of [44100, 48000, 96000]) for (const attackSeconds of [0, 0.000001, 0.021, 5]) for (const releaseSeconds of [0, 0.031, 10]) {
      const held = 712; const attack = Math.max(1, rate * attackSeconds); const release = Math.max(1, rate * releaseSeconds);
      const envelope = createSynthEnvelope(rate, { attack: attackSeconds, decay: 0, sustain: 1, release: releaseSeconds }, held);
      for (let frame = 0; frame < held + 5000; frame++) {
        const before = frame < held ? Math.min(1, frame / attack) : Math.min(1, held / attack) * Math.max(0, 1 - (frame - held) / release);
        if (envelope(frame) !== before) throw new Error(`Legacy envelope drift at rate ${rate}, attack ${attackSeconds}, release ${releaseSeconds}, frame ${frame}`);
      }
    }
  });
});
