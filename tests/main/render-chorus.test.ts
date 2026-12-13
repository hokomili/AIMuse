import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function chorus(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'chorus', name: 'Chorus', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: 0, max: 10, automatable: false }])) };
}
function pitch(data: Float32Array, rate: number, start: number, end: number): number {
  const crossings: number[] = [];
  for (let i = Math.ceil(start * rate); i < end * rate; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings.push(i - 1 - data[i - 1] / (data[i] - data[i - 1]));
  return (crossings.length - 1) * rate / (crossings.at(-1)! - crossings[0]);
}

describe('stereo chorus', () => {
  it.each([44100, 48000, 96000])('has a 15 ms fixed delay at zero depth, independent channels and linear mix at %i Hz', rate => {
    const source = new Float32Array(rate / 10); source[0] = 1;
    const dry: Stereo = [source.slice(), new Float32Array(source.length)];
    const wet: Stereo = [source.slice(), new Float32Array(source.length)]; processDevice(wet, chorus({ depth: 0, mix: 1 }), rate);
    let weight = 0; let weightedTime = 0;
    wet[0].forEach((value, i) => { weight += value; weightedTime += value * i / rate; });
    expect(weight).toBeCloseTo(1, 10); expect(weightedTime / weight).toBeCloseTo(0.015, 10);
    expect(wet[0].filter(value => value !== 0).length).toBeLessThanOrEqual(2); expect(wet[1].every(value => value === 0)).toBe(true);
    const mixed: Stereo = [source.slice(), new Float32Array(source.length)]; processDevice(mixed, chorus({ depth: 0, mix: 0.3 }), rate);
    expect(mixed[0].every((value, i) => Math.abs(value - (dry[0][i] * 0.7 + wet[0][i] * 0.3)) < 1e-7)).toBe(true);
  });
  it.each([44100, 48000, 96000])('measures modulation rate, depth and stereo difference at %i Hz', rate => {
    const tone = Float32Array.from({ length: rate * 2 }, (_, i) => Math.sin(2 * Math.PI * 1000 * i / rate));
    const wet: Stereo = [tone.slice(), tone.slice()]; processDevice(wet, chorus({ rate: 1, depth: 1, mix: 1 }), rate);
    expect(pitch(wet[0], rate, 0.45, 0.55)).toBeGreaterThan(1028);
    expect(pitch(wet[0], rate, 0.95, 1.05)).toBeLessThan(972);
    let difference = 0; let periodError = 0;
    for (let i = rate / 10; i < rate; i++) { difference += (wet[0][i] - wet[1][i]) ** 2; periodError = Math.max(periodError, Math.abs(wet[0][i] - wet[0][i + rate])); }
    expect(difference / (rate * 0.9)).toBeGreaterThan(0.2); expect(periodError).toBeLessThan(1e-6);
    const faster: Stereo = [tone.slice(), tone.slice()]; processDevice(faster, chorus({ rate: 2, depth: 1, mix: 1 }), rate);
    expect(pitch(faster[0], rate, 0.225, 0.275)).toBeGreaterThan(1055);
    const shallow: Stereo = [tone.slice(), tone.slice()]; processDevice(shallow, chorus({ rate: 1, depth: 0.1, mix: 1 }), rate);
    expect(pitch(shallow[0], rate, 0.45, 0.55)).toBeCloseTo(1003.09, 0);
  });
  it('keeps bypass and zero mix exact, including signed zero', () => {
    const source = new Float32Array([0, -0, 0.2, -0.8, 2, -3]);
    for (const device of [chorus({ mix: 0 }), { ...chorus(), bypassed: true }]) {
      const data: Stereo = [source.slice(), source.slice()]; processDevice(data, device, 48000);
      expect(data.every(channel => channel.every((value, i) => Object.is(value, source[i])))).toBe(true);
    }
  });
  it.each([44100, 48000, 96000])('bounds output/tails and is deterministic at control extremes at %i Hz', rate => {
    for (const speed of [0.01, 10]) for (const depth of [0, 1]) {
      const source = Float32Array.from({ length: rate / 2 }, (_, i) => i < 1000 ? (i % 2 ? 2 : -2) : 0);
      const render = () => { const data: Stereo = [source.slice(), source.slice()]; processDevice(data, chorus({ rate: speed, depth, mix: 0.5 }), rate); return data; };
      const data = render(); const repeat = render();
      expect(data.every(channel => channel.every(value => Number.isFinite(value) && Math.abs(value) <= 2))).toBe(true);
      expect(data.every(channel => channel.subarray(1000 + Math.ceil(rate * 0.02) + 1).every(value => value === 0))).toBe(true);
      expect(data.every((channel, c) => channel.every((value, i) => value === repeat[c][i]))).toBe(true);
    }
    const dc: Stereo = [new Float32Array(rate / 10).fill(0.25), new Float32Array(rate / 10).fill(-0.5)]; processDevice(dc, chorus(), rate);
    expect(dc[0].subarray(Math.ceil(rate * 0.02)).every(value => value === 0.25)).toBe(true);
    expect(dc[1].subarray(Math.ceil(rate * 0.02)).every(value => value === -0.5)).toBe(true);
  });
});
