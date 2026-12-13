import { describe, expect, it } from 'vitest';
import { oscillatorSample } from '../../src/main/render-oscillator';

const size = 8192;
function magnitude(data: Float64Array, bin: number): number {
  let real = 0; let imaginary = 0;
  for (let i = 0; i < data.length; i++) { const phase = 2 * Math.PI * bin * i / data.length; real += data[i] * Math.cos(phase); imaginary -= data[i] * Math.sin(phase); }
  return 2 * Math.hypot(real, imaginary) / data.length;
}
function tone(bin: number, waveform: 0 | 1 | 2): Float64Array {
  return Float64Array.from({ length: size }, (_, i) => oscillatorSample(2 * Math.PI * ((i * bin % size) / size), bin / size, waveform));
}

describe('Muse Synth oscillator waveforms', () => {
  it('keeps the sine path exact and separates saw even harmonics from square odd harmonics', () => {
    const bin = 31; const sine = tone(bin, 0); const saw = tone(bin, 1); const square = tone(bin, 2);
    expect(sine.every((value, i) => value === Math.sin(2 * Math.PI * ((i * bin % size) / size)))).toBe(true);
    expect(magnitude(sine, bin)).toBeCloseTo(1, 10); expect(magnitude(sine, bin * 2)).toBeLessThan(1e-10);
    expect(magnitude(saw, bin * 2) / magnitude(saw, bin)).toBeCloseTo(0.5, 3);
    expect(magnitude(square, bin * 2)).toBeLessThan(1e-10); expect(magnitude(square, bin * 3) / magnitude(square, bin)).toBeCloseTo(1 / 3, 3);
    for (const data of [saw, square]) {
      expect(data.every(value => Number.isFinite(value) && Math.abs(value) <= 1)).toBe(true);
      expect(Math.abs(data.reduce((sum, value) => sum + value, 0) / size)).toBeLessThan(1e-12);
    }
  });

  it.each([44100, 48000, 96000])('reduces measured folded-harmonic energy against naive discontinuities at %i Hz', sampleRate => {
    const bin = Math.round(5783 * size / sampleRate); const lastHarmonic = Math.floor((size / 2 - 1) / bin);
    const intended = new Set(Array.from({ length: lastHarmonic }, (_, i) => (i + 1) * bin));
    for (const waveform of [1, 2] as const) {
      const corrected = tone(bin, waveform);
      const naive = Float64Array.from({ length: size }, (_, i) => { const phase = (i * bin % size) / size; return waveform === 1 ? 2 * phase - 1 : phase < 0.5 ? 1 : -1; });
      const aliases = new Set<number>();
      for (let harmonic = lastHarmonic + 1; harmonic <= lastHarmonic + 16; harmonic++) {
        if (waveform === 2 && harmonic % 2 === 0) continue;
        const wrapped = harmonic * bin % size; const folded = Math.min(wrapped, size - wrapped);
        if (folded > 0 && !intended.has(folded)) aliases.add(folded);
      }
      const energy = (data: Float64Array) => [...aliases].reduce((sum, alias) => sum + magnitude(data, alias) ** 2, 0);
      expect(aliases.size).toBeGreaterThan(3); expect(energy(naive)).toBeGreaterThan(0.001);
      expect(energy(corrected)).toBeLessThan(energy(naive) * 0.1);
      expect(magnitude(corrected, bin)).toBeGreaterThan(waveform === 1 ? 0.5 : 1);
    }
  });

  it('stays bounded from the lowest MIDI frequency through the highest bent note', () => {
    for (const sampleRate of [44100, 48000, 96000]) for (const pitch of [0, 69, 127]) for (const bend of [-2, 2]) {
      const step = 440 * 2 ** ((pitch - 69 + bend) / 12) / sampleRate;
      for (const waveform of [1, 2] as const) {
        for (let i = 0; i < 1000; i++) expect(Math.abs(oscillatorSample(2 * Math.PI * ((i * step) % 1), step, waveform))).toBeLessThanOrEqual(1);
        expect(oscillatorSample(0, step, waveform)).toBe(0);
      }
    }
  });
});
