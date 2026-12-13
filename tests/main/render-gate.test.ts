import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function gate(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'gate', name: 'Gate', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: -80, max: 2, automatable: false }])) };
}

describe('linked peak gate', () => {
  it.each([44100, 48000, 96000])('rejects quiet signals and opens with the fixed one-ms time constant at %i Hz', rate => {
    const quiet: Stereo = [new Float32Array(rate / 10).fill(0.01), new Float32Array(rate / 10).fill(-0.02)];
    processDevice(quiet, gate({ threshold: -20 }), rate); expect(quiet.every(channel => channel.every(value => value === 0))).toBe(true);
    const data: Stereo = [new Float32Array(rate / 10).fill(0.5), new Float32Array(rate / 10).fill(-0.125)]; processDevice(data, gate({ threshold: -20 }), rate);
    const frame = Math.round(rate * 0.001) - 1;
    expect(data[0][frame] / 0.5).toBeCloseTo(1 - Math.exp(-(frame + 1) / (rate * 0.001)), 6);
    expect(data[0].at(-1)).toBe(0.5);
    expect(data[1].every((value, i) => value === -data[0][i] / 4)).toBe(true);
    expect(data[0][0]).toBeGreaterThan(0); // Opening smooths gain; it does not move the samples.
  });
  it.each([44100, 48000, 96000])('links either channel and keeps signals inside the hysteresis band open at %i Hz', rate => {
    const left = new Float32Array(rate / 2).fill(0.07); left.fill(0.2, 0, rate / 10);
    const opened: Stereo = [left.slice(), left.map(value => -value / 8)]; processDevice(opened, gate({ threshold: -20, release: 0.01 }), rate);
    const neverOpened: Stereo = [new Float32Array(rate / 2).fill(0.07), new Float32Array(rate / 2).fill(-0.00875)]; processDevice(neverOpened, gate({ threshold: -20 }), rate);
    expect(opened[0].at(-1)).toBeCloseTo(0.07, 7); expect(neverOpened[0].every(value => value === 0)).toBe(true);
    const swapped: Stereo = [left.map(value => -value / 8), left.slice()]; processDevice(swapped, gate({ threshold: -20, release: 0.01 }), rate);
    expect(swapped[1].every((value, i) => value === opened[0][i])).toBe(true);
    expect(swapped[0].every((value, i) => value === opened[1][i])).toBe(true);
  });
  it.each([0.001, 0.1, 2])('closes with release time constant %s after detector/hold time', release => {
    const rate = 48000; const off = 0.1; const duration = off + 0.15 + release * 2;
    const input = new Float32Array(Math.ceil(rate * duration)).fill(0.001); input.fill(1, 0, off * rate);
    const data: Stereo = [input.slice(), input.map(value => -value / 2)]; processDevice(data, gate({ threshold: -20, release }), rate);
    // Detector falls from 1 to the -26 dB closing threshold, then holds for 10 ms.
    const closes = off + 0.02 * Math.log(1 / 10 ** (-26 / 20)) + 0.01;
    const early = Math.floor((closes + release * 0.25) * rate); const later = early + Math.round(release * rate);
    expect(data[0][Math.floor((closes - 0.001) * rate)]).toBeCloseTo(0.001, 7);
    expect(data[0][later] / data[0][early]).toBeCloseTo(Math.exp(-1), 5);
    expect(data[0][early]).toBeCloseTo(0.001 * Math.exp(-0.25), 4);
    // At the end of a short release, Float32 subnormals can differ by one least bit.
    expect(data[1].every((value, i) => Math.abs(value + data[0][i] / 2) <= 2 ** -149)).toBe(true);
  });
  it('preserves bypass and never amplifies finite input at threshold/release extremes', () => {
    const source = Float32Array.from({ length: 10000 }, (_, i) => 8 * Math.sin(i / 10)); source[0] = -0;
    const bypassed: Stereo = [source.slice(), source.slice()]; processDevice(bypassed, { ...gate(), bypassed: true }, 48000);
    expect(bypassed.every(channel => channel.every((value, i) => Object.is(value, source[i])))).toBe(true);
    for (const threshold of [-80, 0]) for (const release of [0.001, 2]) {
      const render = () => { const data: Stereo = [source.slice(), source.slice()]; processDevice(data, gate({ threshold, release }), 48000); return data; };
      const data = render(); const repeat = render();
      expect(data.every(channel => channel.every((value, i) => Number.isFinite(value) && Math.abs(value) <= Math.abs(source[i])))).toBe(true);
      expect(data.every((channel, c) => channel.every((value, i) => value === repeat[c][i]))).toBe(true);
    }
  });
});
