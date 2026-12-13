import { describe, expect, it } from 'vitest';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { processCompressor } from '../../src/main/render-compressor';
import type { Stereo } from '../../src/main/render-dsp';

const attenuation = (envelope: number, threshold: number, ratio: number) => Math.min(1, (10 ** (threshold / 20) / envelope) ** (1 - 1 / ratio));

describe('Compressor external stereo detector', () => {
  it.each([44100, 48000, 96000])('uses external peak amplitude without mixing it into the program at %i Hz', rate => {
    const device = makeBuiltinDevice('track', 'compressor'); device.parameters.attack.value = 0.001;
    const input: Stereo = [new Float32Array(rate).fill(0.1), new Float32Array(rate).fill(-0.04)]; const key: Stereo = [new Float32Array(rate).fill(0.8), new Float32Array(rate).fill(-0.4)]; const before = key.map(channel => channel.slice());
    processCompressor(input, device, rate, undefined, key);
    for (const i of [0, 10, 100, Math.round(rate * 0.01), rate - 1]) {
      const envelope = 0.8 * (1 - Math.exp(-(i + 1) / (rate * 0.001))); const gain = attenuation(envelope, -18, 4);
      expect(input[0][i]).toBeCloseTo(0.1 * gain, 7); expect(input[1][i]).toBeCloseTo(-0.04 * gain, 7);
    }
    expect(key).toEqual(before); expect(input[0].every(value => value <= 0.1 + 1e-8)).toBe(true);
  });
});

describe('Compressor external detector continuity and admission', () => {
  it('keeps loud program PCM exact with a silent external key and preserves legacy self detection when omitted', () => {
    const device = makeBuiltinDevice('track', 'compressor'); const program: Stereo = [new Float32Array(48000).fill(1), new Float32Array(48000).fill(-0.5)]; const silent: Stereo = [new Float32Array(48000), new Float32Array(48000)]; const before = program.map(channel => channel.slice());
    processCompressor(program, device, 48000, undefined, silent); expect(program).toEqual(before);
    const self = before.map(channel => channel.slice()) as Stereo; const external = before.map(channel => channel.slice()) as Stereo; processCompressor(self, device, 48000); processCompressor(external, device, 48000, undefined, before as Stereo); expect(external).toEqual(self);
  });
  it.each([44100, 48000, 96000])('retains rising and falling stereo peak history independently of program level at %i Hz', rate => {
    const device = makeBuiltinDevice('track', 'compressor'); device.parameters.attack.value = 0.01; device.parameters.release.value = 0.12;
    const split = Math.round(rate / 4); const key: Stereo = [new Float32Array(rate), Float32Array.from({ length: rate }, (_, i) => i < split ? -0.8 : 0)]; const program: Stereo = [new Float32Array(rate).fill(0.1), new Float32Array(rate).fill(-0.04)]; processCompressor(program, device, rate, undefined, key);
    const peak = Math.abs(key[1][0]); const held = peak * (1 - Math.exp(-split / (rate * 0.01)));
    for (const i of [split - 1, split, Math.round(rate / 2), rate - 1]) { const envelope = i < split ? peak * (1 - Math.exp(-(i + 1) / (rate * 0.01))) : held * Math.exp(-(i - split + 1) / (rate * 0.12)); const gain = attenuation(envelope, -18, 4); expect(program[0][i]).toBeCloseTo(0.1 * gain, 7); expect(program[1][i]).toBeCloseTo(-0.04 * gain, 7); }
    expect(program[0][rate - 1]).toBeCloseTo(0.1, 7);
  });
  it('keeps detector history through automated attack, threshold and ratio changes with absolute frame offsets', () => {
    const device = makeBuiltinDevice('track', 'compressor'); device.parameters.attack.value = 0.1; const rate = 48000; const key: Stereo = [new Float32Array(4000).fill(0.8), new Float32Array(4000).fill(-0.8)]; const program: Stereo = [new Float32Array(4000).fill(0.1), new Float32Array(4000).fill(-0.04)];
    processCompressor(program, device, rate, { startSample: 100, tickAt: frame => frame, readers: { attack: frame => frame < 1100 ? 0.1 : 0.001, threshold: frame => frame < 1300 ? -18 : -30, ratio: frame => frame < 2100 ? 4 : 1 } }, key);
    const oldEnvelope = Math.abs(key[0][0]) * (1 - Math.exp(-1000 / (rate * 0.1)));
    for (const i of [999, 1000, 1199, 1200, 1999, 2000, 3999]) { const envelope = i < 1000 ? Math.abs(key[0][0]) * (1 - Math.exp(-(i + 1) / (rate * 0.1))) : Math.abs(key[0][0]) - (Math.abs(key[0][0]) - oldEnvelope) * Math.exp(-(i - 1000 + 1) / (rate * 0.001)); const gain = attenuation(envelope, i < 1200 ? -18 : -30, i < 2000 ? 4 : 1); expect(program[0][i]).toBeCloseTo(0.1 * gain, 7); }
    expect(program[0][2000]).toBe(Math.fround(0.1));
  });
  it('rejects unaligned and nonfinite external detector PCM explicitly', () => {
    const device = makeBuiltinDevice('track', 'compressor'); const program: Stereo = [new Float32Array(10).fill(0.1), new Float32Array(10).fill(-0.04)]; const before = program.map(channel => channel.slice());
    expect(() => processCompressor(program, device, 48000, undefined, [new Float32Array(9), new Float32Array(10)])).toThrow('frame-aligned stereo'); expect(program).toEqual(before);
    const key: Stereo = [new Float32Array(10), new Float32Array(10)]; key[1][0] = NaN; expect(() => processCompressor(program, device, 48000, undefined, key)).toThrow('finite input samples'); expect(program).toEqual(before);
  });
});
