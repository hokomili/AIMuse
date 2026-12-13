import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function eq(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'eq', name: 'Three-band EQ', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: -18, max: 18, automatable: true }])) };
}
function tone(frequency: number, sampleRate: number): Stereo { return [Float32Array.from({ length: sampleRate }, (_, i) => 0.1 * Math.sin(2 * Math.PI * frequency * i / sampleRate)), new Float32Array(sampleRate)]; }
function rms(data: Float32Array): number { const tail = data.subarray(data.length / 2); return Math.sqrt(tail.reduce((sum, x) => sum + x * x, 0) / tail.length); }

describe('three-band EQ response', () => {
  it.each([44100, 48000, 96000])('matches shelf midpoint and bell gains at %i Hz', sampleRate => {
    for (const gain of [-18, -6, 6, 18]) {
      for (const [parameter, frequency, expected] of [['lowGain', 120, gain / 2], ['midGain', 1000, gain], ['highGain', 6000, gain / 2]] as const) {
        const audio = tone(frequency, sampleRate); const before = rms(audio[0]); processDevice(audio, eq({ [parameter]: gain }), sampleRate);
        expect(20 * Math.log10(rms(audio[0]) / before)).toBeCloseTo(expected, 3);
        expect(audio[1].every(value => value === 0)).toBe(true);
      }
    }
  });

  it('approaches the shelf gain in the intended band and leaves the opposite band unchanged', () => {
    for (const [parameter, frequency, expected] of [['lowGain', 20, 12], ['lowGain', 18000, 0], ['highGain', 20, 0], ['highGain', 18000, 12]] as const) {
      const audio = tone(frequency, 48000); const before = rms(audio[0]); processDevice(audio, eq({ [parameter]: 12 }), 48000);
      expect(20 * Math.log10(rms(audio[0]) / before)).toBeCloseTo(expected, 1);
    }
  });

  it('leaves zero gains and bypass bit-identical, including stereo polarity', () => {
    const original = tone(440, 48000); original[1] = original[0].map(value => -value);
    for (const device of [eq(), eq({ lowGain: 0, midGain: 0, highGain: 0 }), { ...eq({ lowGain: 18 }), bypassed: true }]) {
      const audio: Stereo = [original[0].slice(), original[1].slice()]; processDevice(audio, device, 48000); expect(audio).toEqual(original);
    }
  });

  it.each([44100, 48000, 96000])('keeps all gain-extreme impulse responses finite and decaying at %i Hz', sampleRate => {
    for (const lowGain of [-18, 18]) for (const midGain of [-18, 18]) for (const highGain of [-18, 18]) {
      const audio: Stereo = [new Float32Array(sampleRate), new Float32Array(sampleRate)]; audio[0][0] = 0.1; audio[1][0] = -0.1;
      processDevice(audio, eq({ lowGain, midGain, highGain }), sampleRate);
      expect(audio[0].every(Number.isFinite)).toBe(true);
      expect(Math.max(...audio[0].subarray(sampleRate - 100).map(Math.abs))).toBeLessThan(1e-10);
      expect(audio[1].every((value, i) => value === -audio[0][i])).toBe(true);
    }
  });

  it('cancels equal boosts/cuts without normalizing or clipping the signal', () => {
    const original = tone(1000, 48000); original[0] = original[0].map(value => value * 2); const audio: Stereo = [original[0].slice(), original[1].slice()];
    processDevice(audio, eq({ lowGain: 12, midGain: 18, highGain: -12 }), 48000);
    expect(Math.max(...audio[0])).toBeGreaterThan(1);
    processDevice(audio, eq({ lowGain: -12, midGain: -18, highGain: 12 }), 48000);
    let maximumError = 0; for (let i = 0; i < audio[0].length; i += 1) maximumError = Math.max(maximumError, Math.abs(audio[0][i] - original[0][i]));
    // Six cascaded float32 stage writes introduce bounded rounding error.
    expect(maximumError).toBeLessThan(1e-6);
  });
});
