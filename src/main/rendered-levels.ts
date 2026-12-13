import type { RenderedTrackLevels } from '../common/mix-analysis';

export function renderedLevels(channels: Float32Array[], start = 0, end = channels[0].length): RenderedTrackLevels {
  const frames = Math.max(1, end - start);
  const measure = (data: Float32Array) => {
    let peak = 0; let power = 0;
    for (let i = start; i < end; i++) {
      const sample = data[i];
      if (!Number.isFinite(sample)) throw new Error('Audio measurement encountered non-finite samples.');
      peak = Math.max(peak, Math.abs(sample)); power += sample * sample;
    }
    return { peak, rms: Math.sqrt(power / frames) };
  };
  const left = measure(channels[0]); const right = channels[1] ? measure(channels[1]) : left;
  return { peakL: left.peak, peakR: right.peak, rmsL: left.rms, rmsR: right.rms };
}

export function waveformPeaks(channels: Float32Array[], buckets = 160): number[] {
  const frames = channels[0].length; const count = Math.min(buckets, frames);
  return Array.from({ length: count }, (_, bucket) => {
    const start = Math.floor(bucket * frames / count); const end = Math.floor((bucket + 1) * frames / count);
    let peak = 0;
    for (const channel of channels) for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(channel[i]));
    return peak;
  });
}
