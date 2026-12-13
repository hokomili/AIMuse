import type { Id } from '@aimuse/core';

export const TRUE_PEAK_ESTIMATE_METHOD = 'ITU-R BS.1770-5 Annex 2 example FIR 4x v1' as const;
export interface TruePeakEstimate {
  method: typeof TRUE_PEAK_ESTIMATE_METHOD;
  inputSampleRate: number;
  oversampling: 4;
  amplitude: number;
  dbtp: number | null;
}

export interface RenderedTrackLevels {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
}

/** Measurements of one rendered revision/range, never hardware or live meters. */
export interface MixAnalysis {
  projectId: Id;
  revision: number;
  startTick: number;
  endTick: number;
  sampleRate: number;
  durationSamples: number;
  tracks: Record<Id, RenderedTrackLevels>;
  master: {
    integratedLufs: number | null;
    samplePeak: number;
    shortBlockPadded: boolean;
    truePeak?: TruePeakEstimate;
    waveformPeaks: number[];
  };
  warnings: string[];
}
