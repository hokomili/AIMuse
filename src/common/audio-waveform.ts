import type { AudioClip } from '@aimuse/core';

/** Bounded source envelope; channels are combined by absolute peak, never summed. */
export interface AudioWaveform {
  projectId: string;
  assetId: string;
  assetRevision: number;
  assetSha256: string;
  sourceSha256: string;
  sampleRate: number;
  frames: number;
  channels: number;
  framesPerBin: number;
  peaks: number[];
}

export interface ProcessedAudioWaveformRequest {
  projectId: string; expectedProjectRevision: number; clipId: string; expectedClipRevision: number;
  expectedAssetRevision: number; expectedAssetSha256: string;
}
export interface ProcessedAudioWaveform extends AudioWaveform {
  projectRevision: number; clipId: string; clipRevision: number; startTick: number; endTick: number; warnings: string[];
}

/** Approximate the selected source region from bounded peak bins, before clip DSP. */
export function sourceWaveformPeaks(wave: AudioWaveform, clip: Pick<AudioClip, 'sourceStartSample' | 'sourceDurationSamples' | 'reverse'>, count: number): number[] | undefined {
  const start = clip.sourceStartSample; const duration = clip.sourceDurationSamples;
  if (start < 0 || duration <= 0 || start + duration > wave.frames) return undefined;
  const peaks = Array.from({ length: count }, (_, index) => {
    const low = Math.floor((start + duration * index / count) / wave.framesPerBin);
    const high = Math.min(wave.peaks.length, Math.ceil((start + duration * (index + 1) / count) / wave.framesPerBin));
    let peak = 0; for (let bin = low; bin < high; bin++) peak = Math.max(peak, wave.peaks[bin]);
    return peak;
  });
  return clip.reverse ? peaks.reverse() : peaks;
}
