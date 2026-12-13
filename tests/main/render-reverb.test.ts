import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function reverb(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'reverb', name: 'Reverb', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: 0, max: 20, automatable: true }])) };
}
function impulse(sampleRate: number, seconds = 3, opposite = false): Stereo { const data: Stereo = [new Float32Array(sampleRate * seconds), new Float32Array(sampleRate * seconds)]; data[0][0] = 0.5; data[1][0] = opposite ? -0.5 : 0; return data; }
function energy(data: Float32Array, start = 0, end = data.length): number { let sum = 0; for (let i = start; i < end; i++) sum += data[i] ** 2; return sum; }

describe('algorithmic reverb', () => {
  it.each([44100, 48000, 96000])('produces finite, decaying stereo reflections after the dry onset at %i Hz', sampleRate => {
    const data = impulse(sampleRate); processDevice(data, reverb({ mix: 1, decay: 1 }), sampleRate);
    for (const channel of data) {
      const first = channel.findIndex(value => value !== 0);
      expect(first).toBeGreaterThan(sampleRate * 0.01); expect(first).toBeLessThan(sampleRate * 0.1);
      expect(channel.every(Number.isFinite)).toBe(true);
      expect(energy(channel, sampleRate / 10, sampleRate / 2)).toBeGreaterThan(1e-6);
      expect(energy(channel, sampleRate * 2)).toBeLessThan(energy(channel, sampleRate / 2, sampleRate) * 0.01);
    }
    expect(data[0].some((value, i) => value !== data[1][i])).toBe(true);
  });

  it('keeps zero mix and bypass bit-identical and silence silent', () => {
    for (const device of [reverb({ mix: 0 }), { ...reverb(), bypassed: true }]) {
      const data = impulse(48000); processDevice(data, device, 48000);
      expect(data[0][0]).toBe(0.5); expect(energy(data[0], 1) + energy(data[1])).toBe(0);
    }
    const silence: Stereo = [new Float32Array(48000), new Float32Array(48000)]; processDevice(silence, reverb(), 48000); expect(energy(silence[0]) + energy(silence[1])).toBe(0);
  });

  it('changes reflection timing with size and late energy with decay', () => {
    const small = impulse(48000); const large = impulse(48000);
    processDevice(small, reverb({ size: 0, decay: 2, mix: 1 }), 48000); processDevice(large, reverb({ size: 1, decay: 2, mix: 1 }), 48000);
    expect(large[0].findIndex(value => value !== 0)).toBeGreaterThan(small[0].findIndex(value => value !== 0) * 2);
    const short = impulse(48000); const long = impulse(48000);
    processDevice(short, reverb({ decay: 0.1, mix: 1 }), 48000); processDevice(long, reverb({ decay: 4, mix: 1 }), 48000);
    expect(energy(long[0], 48000)).toBeGreaterThan(1e-6); expect(energy(short[0], 48000)).toBeLessThan(energy(long[0], 48000) * 0.001);
  });

  it('preserves antiphase input, applies the authored linear mix and is deterministic', () => {
    const wet = impulse(48000, 2, true); const mixed = impulse(48000, 2, true); const repeat = impulse(48000, 2, true);
    processDevice(wet, reverb({ mix: 1 }), 48000); processDevice(mixed, reverb({ mix: 0.25 }), 48000); processDevice(repeat, reverb({ mix: 0.25 }), 48000);
    expect(energy(wet[0]) + energy(wet[1])).toBeGreaterThan(1e-5);
    expect(mixed[0][0]).toBe(0.375); expect(mixed[1][0]).toBe(-0.375);
    let error = 0; for (let i = 1; i < wet[0].length; i++) for (const channel of [0, 1]) error = Math.max(error, Math.abs(mixed[channel][i] - wet[channel][i] * 0.25));
    expect(error).toBeLessThan(1e-7); expect(repeat.every((channel, c) => channel.every((value, i) => value === mixed[c][i]))).toBe(true);
  });

  it.each([44100, 48000, 96000])('keeps the maximum decay/size combination bounded at %i Hz', sampleRate => {
    const data = impulse(sampleRate, 4); processDevice(data, reverb({ size: 1, decay: 20, mix: 1 }), sampleRate);
    for (const channel of data) { expect(channel.every(Number.isFinite)).toBe(true); expect(energy(channel)).toBeGreaterThan(1e-5); expect(energy(channel)).toBeLessThan(1); }
  });
});
