import { describe, expect, it } from 'vitest';
import { createAutomatedSamplerEnvelope } from '../../src/main/sampler-envelope';
import { createSynthEnvelope } from '../../src/main/render-envelope';

describe('automated Sampler envelope', () => {
  it.each([44100, 48000, 96000])('preserves the exact static AR law at %i Hz', rate => {
    for (const attack of [0, 0.000001, 0.021, 5]) for (const release of [0, 0.031, 10]) {
      const held = 712; const staticEnvelope = createSynthEnvelope(rate, { attack, decay: 0, sustain: 1, release }, held); const automated = createAutomatedSamplerEnvelope(rate, held);
      for (let frame = 0; frame < held + 5000; frame++) if (automated(frame, attack, release) !== staticEnvelope(frame)) throw new Error(`Constant automation changed PCM at ${rate}/${attack}/${release}/${frame}`);
    }
  });
  it('preserves progress at duration changes and never restarts a completed stage', () => {
    const envelope = createAutomatedSamplerEnvelope(1000, 750); const values = new Map<number, number>();
    for (let frame = 0; frame <= 1500; frame++) values.set(frame, envelope(frame, frame < 250 ? 1 : frame < 700 ? 0.5 : 5, frame < 850 ? 0.2 : frame < 1400 ? 1 : 10));
    for (const [frame, level] of [[0, 0], [250, 0.25], [500, 0.75], [625, 1], [700, 1], [750, 1], [850, 0.5], [950, 0.4], [1350, 0], [1500, 0]]) expect(values.get(frame)).toBeCloseTo(level, 14);
    expect(values.get(250)! - values.get(249)!).toBeCloseTo(0.001, 14); expect(values.get(251)! - values.get(250)!).toBeCloseTo(0.002, 14);
    expect(values.get(850)! - values.get(849)!).toBeCloseTo(-0.005, 14); expect(values.get(851)! - values.get(850)!).toBeCloseTo(-0.001, 14);
  });
  it('releases from the actual interrupted attack level and retains the one-sample minimum', () => {
    const envelope = createAutomatedSamplerEnvelope(1000, 50); const values = new Map<number, number>();
    for (let frame = 0; frame <= 110; frame++) values.set(frame, envelope(frame, frame < 20 ? 0.1 : 0.2, frame < 100 ? 0.2 : 0));
    expect(values.get(50)).toBeCloseTo(0.35, 14); expect(values.get(100)).toBeCloseTo(0.35 * 0.75, 14); expect(values.get(101)).toBe(0);
    const immediate = createAutomatedSamplerEnvelope(1000, 5); expect(Array.from({ length: 8 }, (_, frame) => immediate(frame, 0, 0))).toEqual([0, 1, 1, 1, 1, 1, 0, 0]);
  });
  it('integrates rapid duration changes with bounded monotonic stages', () => {
    const envelope = createAutomatedSamplerEnvelope(1000, 6000); let previous = 0; let maximum = 0;
    for (let frame = 0; frame <= 16000; frame++) {
      const level = envelope(frame, frame % 2 ? 5 : 0.001, frame % 3 ? 10 : 0.001); expect(Number.isFinite(level) && level >= 0 && level <= 1).toBe(true);
      if (frame <= 6000) expect(level).toBeGreaterThanOrEqual(previous); else expect(level).toBeLessThanOrEqual(previous);
      maximum = Math.max(maximum, level); previous = level;
    }
    expect(maximum).toBe(1); expect(previous).toBe(0);
  });
});
