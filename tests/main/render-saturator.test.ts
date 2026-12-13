import { describe, expect, it } from 'vitest';
import { entityBase, type Device } from '@aimuse/core';
import { processDevice, type Stereo } from '../../src/main/render-dsp';

function saturator(values: Record<string, number> = {}): Device {
  return { ...entityBase('device'), trackId: 'track', format: 'builtin', builtinKind: 'saturator', name: 'Saturator', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: 0, max: 36, automatable: false }])) };
}
function harmonic(data: Float32Array, cycles: number): number {
  let real = 0; let imaginary = 0;
  for (let i = 0; i < data.length; i++) { const phase = 2 * Math.PI * cycles * i / data.length; real += data[i] * Math.cos(phase); imaginary += data[i] * Math.sin(phase); }
  return Math.hypot(real, imaginary) * 2 / data.length;
}

describe('sample-rate tanh Saturator', () => {
  it.each([44100, 48000, 96000])('adds symmetric odd harmonics as drive rises, without crosstalk at %i Hz', rate => {
    const source = Float32Array.from({ length: 9600 }, (_, i) => 0.6 * Math.sin(2 * Math.PI * i / 96));
    const clean: Stereo = [source.slice(), new Float32Array(source.length)]; processDevice(clean, saturator({ drive: 0 }), rate);
    const driven: Stereo = [source.slice(), new Float32Array(source.length)]; processDevice(driven, saturator({ drive: 18 }), rate);
    expect(harmonic(driven[0], 300)).toBeGreaterThan(harmonic(clean[0], 300) * 10);
    expect(harmonic(driven[0], 100)).toBeGreaterThan(harmonic(clean[0], 100));
    expect(harmonic(driven[0], 200)).toBeLessThan(1e-6); expect(harmonic(driven[0], 0)).toBeLessThan(1e-6);
    expect(driven[1].every(value => value === 0)).toBe(true);
    expect(driven[0].every(value => Number.isFinite(value) && Math.abs(value) <= 1)).toBe(true);
  });
  it('leaves bypass/zero mix exact, while zero drive still soft-clips and full-wet bounds large finite input', () => {
    const source = new Float32Array([0, -0, 0.125, -0.5, 1, -1, 2, -3, 3e38, -3e38]);
    for (const device of [saturator({ mix: 0 }), { ...saturator(), bypassed: true }]) {
      const data: Stereo = [source.slice(), source.slice()]; processDevice(data, device, 48000);
      expect(data.every(channel => channel.every((value, i) => Object.is(value, source[i])))).toBe(true);
    }
    const data: Stereo = [source.slice(), source.map(value => -value)]; processDevice(data, saturator({ drive: 0 }), 48000);
    expect(data[0][4]).toBeCloseTo(0.7615941559, 7); expect(data[0][8]).toBe(1); expect(data[0][9]).toBe(-1);
    expect(data[0].every((value, i) => value === -data[1][i])).toBe(true);
  });
  it('mixes dry headroom without shifting the impulse or adding a tail', () => {
    const source = new Float32Array(100); source[23] = 3;
    const data: Stereo = [source.slice(), new Float32Array(100)]; processDevice(data, saturator({ drive: 36, mix: 0.25 }), 96000);
    expect(data[0][23]).toBe(2.5); expect(data[0].filter(value => value !== 0)).toHaveLength(1);
    expect(data[1].every(value => value === 0)).toBe(true);
  });
  it('does not conceal invalid upstream samples by mapping infinity to finite saturation', () => {
    for (const invalid of [Infinity, -Infinity, NaN]) {
      expect(() => processDevice([new Float32Array([invalid]), new Float32Array(1)], saturator(), 48000)).toThrow('finite input samples');
    }
  });
});
