import { describe, expect, it } from 'vitest';
import { estimateTruePeak } from '../../src/main/true-peak';
import type { DecodedWav } from '../../src/main/wav';

const pcm = (data: Float32Array[], sampleRate = 48000): DecodedWav => ({ data, channels: data.length, frames: data[0]?.length ?? 0, sampleRate });
function quarterTone(amplitude = 1) { return Float32Array.from({ length: 400 }, (_, n) => amplitude * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / 399)) * Math.sin(Math.PI * n / 2 + Math.PI / 4)); }

describe('estimated true peak from the selected PCM buffer', () => {
  it.each([8000, 44100, 48000, 96000, 384000])('reveals a known intersample crest while retaining admitted %i Hz metadata', sampleRate => {
    // Analytic quarter-rate sine with a Hann envelope: sampled crest ~sqrt(1/2),
    // continuous centre crest ~1. The chosen finite signal is not a meter corpus.
    const data = quarterTone(); const original = data.slice(); const samplePeak = Math.max(...data.map(Math.abs)); const result = estimateTruePeak(pcm([data], sampleRate));
    expect(samplePeak).toBeLessThan(0.71); expect(result.amplitude).toBeGreaterThan(0.96); expect(result.amplitude).toBeLessThan(1.06); expect(result.amplitude).toBeGreaterThan(samplePeak); expect(result.dbtp).toBeCloseTo(20 * Math.log10(result.amplitude), 12); expect(result).toMatchObject({ method: 'ITU-R BS.1770-5 Annex 2 example FIR 4x v1', inputSampleRate: sampleRate, oversampling: 4 }); expect(data).toEqual(original);
  });
  it('keeps independent opposite-polarity channels and finite above-full-scale amplitudes', () => {
    const mono = quarterTone(); const left = Float32Array.from(mono, x => x * 0.5), right = Float32Array.from(mono, x => -x * 2); const before = [left.slice(), right.slice()]; const reference = estimateTruePeak(pcm([mono])); const result = estimateTruePeak(pcm([left, right]));
    expect(result.amplitude).toBeCloseTo(reference.amplitude * 2, 10); expect(result.dbtp).toBeCloseTo(reference.dbtp! + 20 * Math.log10(2), 10); expect(result.amplitude).toBeGreaterThan(1); expect([left, right]).toEqual(before);
  });
  it.each([0, 16])('distinguishes measured silence with %i frames from an absent older field', frames => { const result = estimateTruePeak(pcm([new Float32Array(frames)])); expect(result.amplitude).toBe(0); expect(result.dbtp).toBeNull(); expect(result.inputSampleRate).toBe(48000); });
  it('flushes the complete short DC-pulse tail with the explicit zero boundary convention', () => {
    // Ideal bandlimited reconstruction of two adjacent unit samples at t=0.5
    // is sinc(0.5)+sinc(-0.5)=4/pi. This also exposes a missing FIR tail.
    const result = estimateTruePeak(pcm([Float32Array.of(1, 1)])); expect(result.amplitude).toBeGreaterThan(1.2); expect(result.amplitude).toBeCloseTo(4 / Math.PI, 1); expect(result.dbtp).toBeGreaterThan(1.5);
    const reversed = estimateTruePeak(pcm([Float32Array.of(-1, -1)])); expect(reversed.amplitude).toBe(result.amplitude);
  });
  it('retains the per-channel original sample-peak floor for isolated boundary impulses', () => { for (const values of [[1], [1, 0, 0], [0, 0, -2]]) expect(estimateTruePeak(pcm([Float32Array.from(values)])).amplitude).toBe(Math.max(...values.map(Math.abs))); });
  it('does not read adjacent material from the backing buffer of a selected view', () => { const backing = Float32Array.of(100, -100, 1, 1, -100, 100); expect(estimateTruePeak(pcm([backing.subarray(2, 4)]))).toEqual(estimateTruePeak(pcm([Float32Array.of(1, 1)]))); expect(backing).toEqual(Float32Array.of(100, -100, 1, 1, -100, 100)); });
  it.each([NaN, Infinity, -Infinity])('rejects non-finite %s before returning an estimate without mutating PCM', value => { const data = Float32Array.of(0.25, value); const before = data.slice(); expect(() => estimateTruePeak(pcm([data]))).toThrow(/non-finite PCM/i); expect(data).toEqual(before); });
  it('keeps mono/stereo, sample-rate and rectangular finite-PCM admission', () => { for (const decoded of [pcm([new Float32Array(2)], 7999), pcm([new Float32Array(2)], 384001), pcm([new Float32Array(2), new Float32Array(2), new Float32Array(2)]), { ...pcm([new Float32Array(2)]), frames: 3 }, pcm([new Float32Array(2), new Float32Array(1)])]) expect(() => estimateTruePeak(decoded)).toThrow(/mono\/stereo|PCM dimensions/i); });
});
