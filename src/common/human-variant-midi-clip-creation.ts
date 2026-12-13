import type { AIMuseProject } from '@aimuse/core';
import { buildHumanVariantClipRemovalContext } from './human-variant-clip-removal';
import { HumanVariantMidiClipCreationContextSchema, type HumanVariantMidiClipCreationContext } from './human-variants';

export function buildHumanVariantMidiClipCreationContext(project: AIMuseProject): HumanVariantMidiClipCreationContext | undefined {
  const originals = buildHumanVariantClipRemovalContext(project);
  if (!originals) return undefined;
  const parsed = HumanVariantMidiClipCreationContextSchema.safeParse({
    ...originals, tracks: originals.tracks.map(track => ({ ...track, createdBy: project.tracks[track.trackId].createdBy })),
  });
  return parsed.success ? parsed.data : undefined;
}
