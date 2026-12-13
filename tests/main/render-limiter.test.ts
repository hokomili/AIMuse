import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function limiter(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'limiter', name: 'Sample-peak Limiter', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: -12, max: 1, automatable: true }])) };
}

describe('sample-peak limiter', () => {
  it.each([44100, 48000, 96000])('caps both polarities immediately and preserves stereo balance at %i Hz', sampleRate => {
    for (const ceiling of [-12, -6, -1, 0]) {
      const input = Float32Array.from({ length: sampleRate }, (_, i) => 3 * Math.sin(2 * Math.PI * 1300 * i / sampleRate)); input[0] = 4;
      const data: Stereo = [input.slice(), input.map(value => -value / 4)];
      processDevice(data, limiter({ ceiling }), sampleRate);
      const cap = Math.fround(10 ** (ceiling / 20));
      expect(data[0][0]).toBe(cap); expect(data[1][0]).toBe(-cap / 4);
      let maximum = 0; let balanceError = 0;
      for (let i = 0; i < data[0].length; i++) { maximum = Math.max(maximum, Math.abs(data[0][i]), Math.abs(data[1][i])); balanceError = Math.max(balanceError, Math.abs(data[1][i] + data[0][i] / 4)); }
      expect(maximum).toBeLessThanOrEqual(cap); expect(balanceError).toBe(0);
      expect(data.every(channel => channel.every(Number.isFinite))).toBe(true);
    }
  });

  it.each([44100, 48000, 96000])('recovers the declared fraction of gain after one release time constant at %i Hz', sampleRate => {
    const release = 0.1; const frames = sampleRate / 2 + 1;
    const data: Stereo = [new Float32Array(frames).fill(0.125), new Float32Array(frames).fill(-0.0625)]; data[0][0] = 2;
    processDevice(data, limiter({ ceiling: 0, release }), sampleRate);
    expect(data[0][0]).toBe(1);
    for (const multiples of [1, 2, 5]) {
      const frame = Math.round(multiples * release * sampleRate);
      const expectedGain = 1 - 0.5 * Math.exp(-multiples);
      expect(data[0][frame] / 0.125).toBeCloseTo(expectedGain, 6);
      expect(data[1][frame] / -0.0625).toBeCloseTo(expectedGain, 6);
    }
    expect(data[0].subarray(1).every((value, i) => i === 0 || value >= data[0][i])).toBe(true);
  });

  it('leaves below-ceiling audio, silence and bypass exact and does not shift sample positions', () => {
    const original: Stereo = [new Float32Array([0, -0, 0.1, -0.1, 0.25, 0]), new Float32Array([0, 0, -0.2, 0.2, 0, -0])];
    for (const device of [limiter({ ceiling: -6 }), { ...limiter({ ceiling: -12 }), bypassed: true }]) {
      const data: Stereo = [original[0].slice(), original[1].slice()]; processDevice(data, device, 48000);
      expect(data.every((channel, c) => channel.every((value, i) => Object.is(value, original[c][i])))).toBe(true);
    }
    const bypassed: Stereo = [new Float32Array([0, 4, -4, 0]), new Float32Array(4)]; processDevice(bypassed, { ...limiter(), bypassed: true }, 48000);
    expect([...bypassed[0]]).toEqual([0, 4, -4, 0]);
    const impulse: Stereo = [new Float32Array([0, 2, 0, 0]), new Float32Array(4)]; processDevice(impulse, limiter(), 48000);
    expect([...impulse[0]]).toEqual([0, Math.fround(10 ** (-1 / 20)), 0, 0]); expect(impulse[1].every(value => value === 0)).toBe(true);
  });

  it.each([0.001, 1])('stays finite and deterministic at release=%s with extreme finite samples', release => {
    const input = new Float32Array([0, 2 ** 127, -(2 ** 127), 0.1, -0.1, 0]);
    const render = () => { const data: Stereo = [input.slice(), input.map(value => -value)]; processDevice(data, limiter({ ceiling: -12, release }), 96000); return data; };
    const data = render(); const repeat = render();
    expect(data.every(channel => channel.every(value => Number.isFinite(value) && Math.abs(value) <= Math.fround(10 ** (-12 / 20))))).toBe(true);
    expect(data.every((channel, c) => channel.every((value, i) => value === repeat[c][i]))).toBe(true);
  });
});
