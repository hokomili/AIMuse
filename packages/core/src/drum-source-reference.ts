import { z } from 'zod';
import { isDeclaredId, isDeclaredIsoTimestamp } from './declared-values';
import type { MediaAsset } from './model';

const id = z.string().min(1).max(240).refine(isDeclaredId), integer = z.number().int().nonnegative().safe();
/** A read guard for one effective WAV binding; it grants no media or filesystem authority. */
export const DrumSourceReferenceSchema = z.object({
  assetId: id,
  reference: z.object({
    revision: integer, kind: z.enum(['audio', 'audition']), createdAt: z.string().refine(isDeclaredIsoTimestamp), createdBy: id,
    sha256: z.string().regex(/^[a-f0-9]{64}$/i), byteLength: integer,
    sampleRate: z.number().int().positive().safe().optional(), channels: z.number().int().min(1).max(64).optional(), durationSamples: integer.optional(),
  }).strict(),
}).strict();
export type DrumSourceReference = z.infer<typeof DrumSourceReferenceSchema>;

export function captureDrumSourceReference(asset: MediaAsset): DrumSourceReference {
  if (!['audio', 'audition'].includes(asset.kind) || !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase())) throw new Error('The chosen source must be an available audio or audition WAV.');
  const { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
  return DrumSourceReferenceSchema.parse({ assetId: asset.id, reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } });
}
