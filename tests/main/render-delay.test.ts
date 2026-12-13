import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function delay(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'delay', name: 'Delay', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: 0, max: 2, automatable: false }])) };
}

describe('unclipped delay processing', () => {
  it.each([44100, 48000, 96000])('retains above-full-scale stereo samples and geometric feedback at %i Hz', rate => {
    const frames = rate / 100; const source: Stereo = [new Float32Array(rate / 5), new Float32Array(rate / 5)];
    source[0][0] = 4; source[1][0] = -2;
    processDevice(source, delay({ time: 0.01, feedback: 0.5, mix: 1 }), rate);
    for (let repeat = 1; repeat < 10; repeat++) {
      expect(source[0][repeat * frames]).toBe(4 * 0.5 ** (repeat - 1));
      expect(source[1][repeat * frames]).toBe(-2 * 0.5 ** (repeat - 1));
    }
    expect(source[0].subarray(0, frames).every(value => value === 0)).toBe(true);
  });
  it('interpolates a fractional delay without clipping or changing the impulse centroid', () => {
    const rate = 48000; const distance = 60.25;
    const data: Stereo = [new Float32Array(200), new Float32Array(200)]; data[0][0] = 4;
    processDevice(data, delay({ time: distance / rate, feedback: 0, mix: 1 }), rate);
    expect(data[0][60]).toBe(3); expect(data[0][61]).toBe(1);
    expect(data[0].reduce((sum, value) => sum + value, 0)).toBe(4);
    expect(data[0].reduce((sum, value, i) => sum + value * i, 0) / 4).toBe(distance);
    expect(data[1].every(value => value === 0)).toBe(true);
  });
  it('matches the stable feedback gain for a sustained signal without saturating', () => {
    const rate = 48000; const delayFrames = 48; const feedback = 0.98;
    const render = () => { const data: Stereo = [new Float32Array(24000).fill(2), new Float32Array(24000).fill(-1)]; processDevice(data, delay({ time: 0.001, feedback, mix: 1 }), rate); return data; };
    const data = render(); const repeat = render();
    for (const cycle of [1, 2, 10, 100, 499]) {
      const expected = 2 * (1 - feedback ** cycle) / (1 - feedback);
      expect(data[0][cycle * delayFrames]).toBeCloseTo(expected, 3);
      expect(data[1][cycle * delayFrames]).toBe(-data[0][cycle * delayFrames] / 2);
    }
    expect(data.every(channel => channel.every(value => Number.isFinite(value) && Math.abs(value) <= 100))).toBe(true);
    expect(data.every((channel, c) => channel.every((value, i) => value === repeat[c][i]))).toBe(true);
  });
  it('uses a linear dry/wet blend and preserves exact dry/bypass including signed zero', () => {
    const original = new Float32Array(200); original[0] = 4; original[1] = -0;
    for (const device of [delay({ mix: 0 }), { ...delay(), bypassed: true }]) {
      const data: Stereo = [original.slice(), original.slice()]; processDevice(data, device, 48000);
      expect(data.every(channel => channel.every((value, i) => Object.is(value, original[i])))).toBe(true);
    }
    const mixed: Stereo = [original.slice(), new Float32Array(original.length)]; processDevice(mixed, delay({ time: 0.001, feedback: 0, mix: 0.25 }), 48000);
    expect(mixed[0][0]).toBe(3); expect(mixed[0][48]).toBe(1);
    expect(mixed[0].filter(value => value !== 0)).toHaveLength(2);
  });
});
