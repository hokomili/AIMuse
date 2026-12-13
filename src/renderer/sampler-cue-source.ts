import type { SamplerInstrument, WavCuePoint } from '@aimuse/core';

export function samplerCueSource(settings: SamplerInstrument | undefined, frames: number | undefined, cues: readonly WavCuePoint[] | undefined, cueId: string): SamplerInstrument | undefined {
  if (!settings || !Number.isSafeInteger(frames) || frames! <= 0 || !cueId) return;
  const points = cues?.filter(point => String(point.id) === cueId); const cue = points?.[0];
  if (points?.length !== 1 || !cue || !Number.isInteger(cue.id) || cue.id < 0 || cue.id > 0xffff_ffff || !Number.isInteger(cue.frame) || cue.frame < 0 || cue.frame > 0xffff_ffff) return;
  const start = settings.sourceStartSample ?? 0;
  const duration = settings.sourceDurationSamples ?? frames! - start; const end = start + duration;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(duration) || duration <= 0 || !Number.isSafeInteger(end) || end > frames! || cue.frame >= end || cue.frame === start) return;
  return { ...settings, sourceStartSample: cue.frame, sourceDurationSamples: end - cue.frame };
}
