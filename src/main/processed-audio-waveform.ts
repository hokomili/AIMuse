import { z } from 'zod';
import { ticksToSamples, type AIMuseProject, type AudioClip } from '@aimuse/core';
import type { ProcessedAudioWaveformRequest } from '../common/audio-waveform';
import type { DecodedWav } from './wav';
import { renderAudioClipPcm } from './project-renderer';
import type { Stereo } from './render-dsp';

const Request = z.object({ projectId: z.string().min(1).max(240), clipId: z.string().min(1).max(240), expectedProjectRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), expectedClipRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), expectedAssetRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/i) }).strict();
export function parseProcessedWaveformRequest(value: unknown): ProcessedAudioWaveformRequest { return Request.parse(value); }

/** Isolated clip timeline after clip DSP, before track devices/faders/routing. */
export function processedClipPeaks(project: AIMuseProject, clip: AudioClip, decoded: DecodedWav): { frames: number; framesPerBin: number; peaks: number[]; warnings: string[] } {
  if (decoded.channels < 1 || decoded.channels > 2 || decoded.sampleRate < 8000 || decoded.sampleRate > 192000 || !decoded.frames) throw new Error('Processed waveforms require nonempty mono/stereo WAV at 8–192 kHz.');
  const start = ticksToSamples(project, clip.startTick); const end = ticksToSamples(project, clip.startTick + clip.durationTicks); const frames = end - start;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || frames < 1 || frames * 2 * 4 > 256 * 1024 * 1024) throw new Error('Processed clip waveform exceeds the supported 256 MiB stereo frame buffer.');
  const data: Stereo = [new Float32Array(frames), new Float32Array(frames)]; const warnings = new Set<string>(); renderAudioClipPcm(project, clip, decoded, data, warnings, start);
  const framesPerBin = Math.max(1, Math.ceil(frames / 1024)); const peaks = new Array<number>(Math.ceil(frames / framesPerBin)).fill(0);
  for (const channel of data) for (let frame = 0; frame < frames; frame++) { const value = channel[frame]; if (!Number.isFinite(value)) throw new Error('Processed clip waveform contains non-finite samples.'); const bin = Math.floor(frame / framesPerBin); peaks[bin] = Math.max(peaks[bin], Math.abs(value)); }
  return { frames, framesPerBin, peaks, warnings: [...warnings] };
}
