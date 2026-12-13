import { z } from 'zod';
import type { AudioTrimRequest, AudioTrimResult } from '../common/audio-source-trim';
import type { DecodedWav } from './wav';

export const AudioTrimRequestSchema = z.object({
  projectId: z.string().min(1).max(240), assetId: z.string().min(1).max(240),
  expectedAssetRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  sourceStartFrame: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), sourceEndFrame: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  thresholdDb: z.number().finite().min(-120).max(0), preRollMilliseconds: z.number().finite().nonnegative(), postRollMilliseconds: z.number().finite().nonnegative(),
}).strict().refine(value => value.sourceEndFrame > value.sourceStartFrame, 'Source trim requires a nonempty frame range.');

export function parseAudioTrimRequest(value: unknown): AudioTrimRequest { return AudioTrimRequestSchema.parse(value); }

/** Sample-accurate quiet-edge proposal over the selected source, without summing channels. */
export function findQuietEdges(decoded: DecodedWav, request: AudioTrimRequest): Pick<AudioTrimResult, 'activity' | 'trim'> {
  if (decoded.channels < 1 || decoded.channels > 2 || decoded.sampleRate < 8000 || decoded.sampleRate > 192000 || !decoded.frames) throw new Error('Source trimming requires nonempty mono/stereo WAV at 8–192 kHz.');
  const { sourceStartFrame: start, sourceEndFrame: end } = request;
  if (end > decoded.frames) throw new Error('The selected source range exceeds the verified WAV.');
  const threshold = 10 ** (request.thresholdDb / 20); let first = end; let last = -1;
  for (const channel of decoded.data) for (let frame = 0; frame < decoded.frames; frame++) {
    const value = channel[frame]; if (!Number.isFinite(value)) throw new Error('WAV contains non-finite samples.');
    if (frame >= start && frame < end && Math.abs(value) >= threshold) { first = Math.min(first, frame); last = Math.max(last, frame); }
  }
  if (last < first) return {};
  const pre = Math.min(end - start, Math.round(request.preRollMilliseconds * decoded.sampleRate / 1_000));
  const post = Math.min(end - start, Math.round(request.postRollMilliseconds * decoded.sampleRate / 1_000));
  return { activity: { startFrame: first, endFrame: last + 1 }, trim: { startFrame: Math.max(start, first - pre), endFrame: Math.min(end, last + 1 + post) } };
}
