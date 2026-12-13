import { z } from 'zod';
import type { MediaAsset } from './model';

export const MAX_WAV_CUE_POINTS = 1000;
export const MAX_WAV_CUE_LABEL = 500;
export const WavCuePointSchema = z.object({ id: z.number().int().min(0).max(0xffff_ffff), frame: z.number().int().min(0).max(0xffff_ffff), label: z.string().min(1).max(MAX_WAV_CUE_LABEL).regex(/^[\x20-\x7e\xa0-\xff]+$/u).optional() }).strict();
export const WavCueChangesSchema = z.object({ frame: WavCuePointSchema.shape.frame.optional(), label: WavCuePointSchema.shape.label.unwrap().nullable().optional() }).strict().refine(changes => Object.values(changes).some(value => value !== undefined), 'Provide a cue frame or label change.');
export type WavCueChanges = z.infer<typeof WavCueChangesSchema>;
export const WavCuePointsSchema = z.array(WavCuePointSchema).min(1).max(MAX_WAV_CUE_POINTS).refine(points => new Set(points.map(point => point.id)).size === points.length, 'WAV cue IDs must be unique.').describe('Imported source-frame WAV cues in file order, with unique DWORD IDs and optional printable default RIFF labels up to 500 characters; audio/audition WAV requires recorded duration containing every cue.');

export function validWavCuePoints(asset: MediaAsset): boolean {
  if (asset.sampleCues === undefined) return true;
  return (asset.kind === 'audio' || asset.kind === 'audition') && asset.mimeType === 'audio/wav' && WavCuePointsSchema.safeParse(asset.sampleCues).success && asset.durationSamples !== undefined && asset.sampleCues.every(point => point.frame < asset.durationSamples!);
}
