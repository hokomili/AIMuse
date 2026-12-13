import { z } from 'zod';
import type { MediaAsset } from './model';

export const WavSampleLoopSchema = z.object({
  startFrame: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  endFrame: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
}).strict().refine(loop => loop.endFrame > loop.startFrame, 'WAV sample loop end must follow its start.').describe('One forward infinite whole-frame WAV loop, in source frames per channel with an exclusive end; audio/audition WAV requires recorded duration containing these bounds.');

export function validWavSampleLoop(asset: MediaAsset): boolean {
  if (asset.sampleLoop === undefined) return true;
  return (asset.kind === 'audio' || asset.kind === 'audition') && asset.mimeType === 'audio/wav'
    && WavSampleLoopSchema.safeParse(asset.sampleLoop).success && asset.durationSamples !== undefined
    && asset.sampleLoop.endFrame <= asset.durationSamples;
}
