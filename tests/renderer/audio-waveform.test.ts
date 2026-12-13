import { describe, expect, it } from 'vitest';
import { sourceWaveformPeaks } from '../../src/common/audio-waveform';

describe('source envelope selection', () => {
  const wave = { projectId: 'p', assetId: 'a', assetRevision: 0, assetSha256: 'a'.repeat(64), sourceSha256: 'a'.repeat(64), sampleRate: 48000, frames: 8, channels: 2, framesPerBin: 2, peaks: [0, 0.25, 0.5, 1] };
  it('uses the selected sample range and reverses its envelope without applying clip DSP', () => {
    const selection = { sourceStartSample: 2, sourceDurationSamples: 4, reverse: false };
    expect(sourceWaveformPeaks(wave, selection, 2)).toEqual([0.25, 0.5]);
    expect(sourceWaveformPeaks(wave, { ...selection, reverse: true }, 2)).toEqual([0.5, 0.25]);
    expect(sourceWaveformPeaks(wave, { ...selection, sourceDurationSamples: 7 }, 2)).toBeUndefined();
  });
});
