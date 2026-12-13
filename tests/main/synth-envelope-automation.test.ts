import { describe, expect, it } from 'vitest';
import { createSynthEnvelope } from '../../src/main/render-envelope';
import { createAutomatedSynthEnvelope } from '../../src/main/synth-envelope-automation';

describe('automated Muse Synth ADSR stage timing', () => {
  it.each([44100, 48000, 96000])('matches constant static ADSR including fractional stage boundaries at %i Hz', rate => {
    for (const attack of [0, 0.000001, 0.021, 5]) for (const decay of [0, 0.000001, 0.031, 10]) for (const sustain of [0, 0.25, 1]) for (const release of [0, 0.031, 10]) for (const held of [712, 4764]) {
      const values = { attack, decay, sustain, release }; const fixed = createSynthEnvelope(rate, values, held); const automated = createAutomatedSynthEnvelope(rate, held, values);
      for (let age = 0; age < held + 5000; age++) { const actual = automated.at(age, values); if (actual !== fixed(age)) throw new Error(`Constant ADSR drift at ${rate}/${JSON.stringify(values)}/${held}/${age}: ${actual} vs ${fixed(age)}`); }
    }
  });
  it('finishes a rounded unit progress even when the computed boundary is one ulp later', () => {
    const values = { attack: 0.002, decay: 0.01, sustain: 0.25, release: 0.002 }; const envelope = createAutomatedSynthEnvelope(1000, 30, values);
    for (let age = 0; age <= 55; age++) { if (age === 1) values.attack = 22.000000000000004 / 1000; if (age === 31) values.release = 22.000000000000004 / 1000; expect(Number.isFinite(envelope.at(age, values))).toBe(true); if (age === 42) expect(envelope.finished).toBe(true); }
  });
  it('preserves attack/decay progress at duration changes and never restarts completed stages', () => {
    const values = { attack: 1, decay: 0.4, sustain: 0.2, release: 0.5 }; const envelope = createAutomatedSynthEnvelope(1000, 1800, values); const levels = new Map<number, number>();
    for (let age = 0; age <= 2300; age++) { values.attack = age < 250 ? 1 : age < 700 ? 0.5 : 5; values.decay = age < 725 ? 0.4 : age < 1500 ? 1 : 10; levels.set(age, envelope.at(age, values)); }
    for (const [age, value] of [[0, 0], [250, 0.25], [625, 1], [725, 0.8], [1225, 0.4], [1475, 0.2], [1600, 0.2], [1800, 0.2], [2050, 0.1], [2300, 0]]) expect(levels.get(age)).toBeCloseTo(value, 14);
    expect(levels.get(250)! - levels.get(249)!).toBeCloseTo(0.001, 14); expect(levels.get(251)! - levels.get(250)!).toBeCloseTo(0.002, 14); expect(levels.get(726)! - levels.get(725)!).toBeCloseTo(-0.0008, 14); expect(envelope.finished).toBe(true);
  });
  it('carries fractional attack completion into decay and applies zero decay immediately', () => {
    const values = { attack: 0.0025, decay: 0.004, sustain: 0.2, release: 0.01 }; const envelope = createAutomatedSynthEnvelope(1000, 20, values);
    expect([0, 1, 2].map(age => envelope.at(age, values))).toEqual([0, 0.4, 0.8]); values.decay = 0.008; expect(envelope.at(3, values)).toBeCloseTo(0.9, 14); expect(envelope.at(4, values)).toBeCloseTo(0.8, 14); values.decay = 0; expect(envelope.at(5, values)).toBe(0.2); values.decay = 10; expect(envelope.at(6, values)).toBe(0.2);
  });
  it('uses current sustain in decay and hold but freezes the note-off level through changing release', () => {
    const values = { attack: 0.1, decay: 0.4, sustain: 0.2, release: 0.2 }; const envelope = createAutomatedSynthEnvelope(1000, 800, values); const levels = new Map<number, number>();
    for (let age = 0; age <= 1600; age++) { values.sustain = age < 300 ? 0.2 : age < 600 ? 0.6 : age < 900 ? 0.4 : 1; values.release = age < 900 ? 0.2 : 1; levels.set(age, envelope.at(age, values)); }
    for (const [age, value] of [[200, 0.8], [300, 0.8], [400, 0.7], [500, 0.6], [600, 0.4], [800, 0.4], [900, 0.2], [1000, 0.16], [1400, 0], [1600, 0]]) expect(levels.get(age)).toBeCloseTo(value, 14);
    expect(envelope.finished).toBe(true);
  });
  it.each([50, 200, 600])('releases from an interrupted stage at %i frames and cannot revive a completed release', held => {
    const values = { attack: 0.1, decay: 0.4, sustain: 0, release: 0.1 }; const envelope = createAutomatedSynthEnvelope(1000, held, values); const fixed = createSynthEnvelope(1000, values, held);
    let noteOff = 0;
    for (let age = 0; age <= held + 1000; age++) { if (age > held) { values.attack = 5; values.decay = 10; values.sustain = 1; } if (age >= held + 100) values.release = 10; const level = envelope.at(age, values); if (age === held) noteOff = level; if (age === held + 50) expect(level).toBeCloseTo(noteOff / 2, 14); if (age >= held + 100) { expect(level).toBe(0); expect(envelope.finished).toBe(true); } }
    expect(noteOff).toBe(fixed(held));
  });
  it('keeps rapid controls bounded while allowing a held zero sustain to rise again', () => {
    const values = { attack: 0, decay: 0, sustain: 0, release: 0 }; const envelope = createAutomatedSynthEnvelope(1000, 6000, values);
    for (let age = 0; age <= 16001; age++) { values.attack = age % 2 ? 5 : 0; values.decay = age % 3 ? 10 : 0; values.sustain = age % 2; values.release = age % 3 ? 10 : 0; const value = envelope.at(age, values); expect(Number.isFinite(value) && value >= 0 && value <= 1).toBe(true); if (age === 5001) expect(value).toBe(1); if (age > 6001) expect(value).toBe(0); }
    expect(envelope.finished).toBe(true);
  });
});
