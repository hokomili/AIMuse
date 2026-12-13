import assert from 'node:assert/strict';
import type { AIMuseProject } from '@aimuse/core';

// These references deliberately import no renderer, DSP, WAV or analysis implementation.
export const REFERENCE_RATE = 48_000;
export type ReferencePcm = number[][];

/** RIFF IEEE-float WAVEFORMATEX + fact, specified independently of AIMuse's encoder. */
export function referenceFloatWav(samples: ReferencePcm): Buffer {
  const channels = samples.length, frames = samples[0].length, block = channels * 4;
  assert(channels === 1 || channels === 2);
  assert(samples.every(channel => channel.length === frames && channel.every(Number.isFinite)));
  const bytes = Buffer.alloc(58 + frames * block);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(18, 16); bytes.writeUInt16LE(3, 20); bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(REFERENCE_RATE, 24); bytes.writeUInt32LE(REFERENCE_RATE * block, 28);
  bytes.writeUInt16LE(block, 32); bytes.writeUInt16LE(32, 34); bytes.writeUInt16LE(0, 36);
  bytes.write('fact', 38); bytes.writeUInt32LE(4, 42); bytes.writeUInt32LE(frames, 46);
  bytes.write('data', 50); bytes.writeUInt32LE(frames * block, 54);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) bytes.writeFloatLE(samples[channel][frame], 58 + frame * block + channel * 4);
  return bytes;
}

export function assertReferenceWav(bytes: Buffer, samples: ReferencePcm): void {
  assert.equal(bytes.readUInt16LE(22), samples.length, 'channel count');
  assert.equal(bytes.readUInt32LE(24), REFERENCE_RATE, 'sample rate');
  assert.equal(bytes.readUInt32LE(46), samples[0].length, 'fact frame count');
  assert.equal(bytes.readUInt32LE(54), samples.length * samples[0].length * 4, 'PCM byte count');
  assert.deepEqual(bytes, referenceFloatWav(samples), 'complete WAV bytes including every interleaved Float32 sample');
}

/** Closed-form impulse response of a 48-frame, feedback=.5, wet=.5 delay. */
export function referenceDelay(source: ReferencePcm): ReferencePcm {
  return source.map(channel => channel.map((dry, frame) => {
    let value = dry / 2;
    for (let repeat = 1; repeat * 48 <= frame; repeat++) value += channel[frame - repeat * 48] / 2 ** repeat;
    return Math.fround(value);
  }));
}

/** Two 20 ms sin-squared clicks at fixed 120 BPM: downbeat and ordinary beat. */
export function referenceClicks(): ReferencePcm {
  const mono = Array<number>(25_000).fill(0);
  for (const [start, frequency, level] of [[0, 1320, 0.08], [24_000, 880, 0.05]]) {
    for (let age = 0; age < 960; age++) mono[start + age] = Math.fround(level * Math.sin(Math.PI * age / 960) ** 2 * Math.sin(2 * Math.PI * frequency * age / REFERENCE_RATE));
  }
  return [mono, [...mono]];
}

/** Only the final detector sample is nonzero: its first envelope update is analytic. */
export function referenceDetector(): ReferencePcm {
  const mono = Array<number>(100).fill(0.125);
  const envelope = (1 - Math.exp(-1 / 48)) * 0.5;
  const db = 20 * Math.log10(envelope);
  mono[99] = Math.fround(0.125 * 10 ** ((-60 + (db + 60) / 4 - db) / 20));
  return [mono, [...mono]];
}

function levels(samples: ReferencePcm) {
  const channel = (data: number[]) => ({ peak: Math.max(...data.map(Math.abs)), rms: Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length) });
  const left = channel(samples[0]), right = channel(samples[1] ?? samples[0]);
  return { peakL: left.peak, peakR: right.peak, rmsL: left.rms, rmsR: right.rms };
}

/** Fixed 48 kHz K-weighting tables, evaluated with independent direct-form-I histories.
 * Source: BS.1770's 48 kHz coefficient tables (also linked in docs/LOUDNESS.md).
 * This tiny reference has exactly one 400 ms padded block, so no sliding ring or
 * relative-gate implementation is shared with the production measurement.
 */
export function referenceSparseLufs(samples: ReferencePcm): number {
  const coefficients = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ];
  let energy = 0;
  for (const channel of samples) {
    let signal = Array.from({ length: 19_200 }, (_, frame) => channel[frame] ?? 0);
    for (const [b0, b1, b2, a1, a2] of coefficients) {
      const output = Array<number>(signal.length).fill(0);
      for (let n = 0; n < output.length; n++) output[n] = b0 * signal[n] + b1 * (signal[n - 1] ?? 0) + b2 * (signal[n - 2] ?? 0) - a1 * (output[n - 1] ?? 0) - a2 * (output[n - 2] ?? 0);
      signal = output;
    }
    energy += signal.reduce((sum, value) => sum + value * value, 0);
  }
  const power = energy / 19_200;
  assert(power > 10 ** ((-70 + 0.691) / 10), 'reference is above the absolute gate; its single block also passes the relative gate');
  return -0.691 + 10 * Math.log10(power);
}

export function referenceSparseAnalysis(project: AIMuseProject, samples: ReferencePcm) {
  assert.equal(samples[0].length, 100);
  assert.equal(Object.keys(project.tracks).length, 2);
  for (const channel of samples) {
    const nonzero = channel.flatMap((value, frame) => value ? [frame] : []);
    assert(nonzero.every((frame, index) => index === 0 || frame - nonzero[index - 1] >= 12));
  }
  // Nonoverlapping impulses cannot sum in any 12-tap Annex-2 phase. Every
  // coefficient has magnitude <1; the retained original sample peak dominates.
  const peak = Math.max(...samples.flat().map(Math.abs));
  return {
    projectId: project.id, revision: project.revision, startTick: 0, endTick: 4,
    sampleRate: REFERENCE_RATE, durationSamples: 100,
    tracks: Object.fromEntries(Object.keys(project.tracks).map(id => [id, levels(samples)])),
    master: {
      integratedLufs: referenceSparseLufs(samples), samplePeak: peak, shortBlockPadded: true,
      truePeak: { method: 'ITU-R BS.1770-5 Annex 2 example FIR 4x v1', inputSampleRate: REFERENCE_RATE, oversampling: 4, amplitude: peak, dbtp: 20 * Math.log10(peak) },
      waveformPeaks: Array.from({ length: 100 }, (_, frame) => Math.max(...samples.map(channel => Math.abs(channel[frame])))),
    },
    warnings: [],
  };
}
