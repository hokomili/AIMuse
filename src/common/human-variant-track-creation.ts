import type { AIMuseProject } from '@aimuse/core';
import { HumanVariantTrackCreationContextSchema, type HumanVariantTrackCreationContext } from './human-variants';

/** An optional complete branch destination; malformed or incomplete graphs have no creation choice. */
export function buildHumanVariantTrackCreationContext(project: AIMuseProject): HumanVariantTrackCreationContext | undefined {
  if (!project.tracks || typeof project.tracks !== 'object' || Array.isArray(project.tracks) || !Array.isArray(project.trackOrder)) return undefined;
  const entries = Object.entries(project.tracks);
  if (entries.some(([id, track]) => !track || typeof track !== 'object' || track.id !== id
    || (track.parentId !== undefined && (typeof track.parentId !== 'string' || !Object.hasOwn(project.tracks, track.parentId)
      || project.tracks[track.parentId]?.kind !== 'folder')))) return undefined;
  const roots = entries.filter(([, track]) => track.parentId === undefined);
  if (roots.length !== project.trackOrder.length || project.trackOrder.some(id => typeof id !== 'string' || !Object.hasOwn(project.tracks, id) || project.tracks[id].parentId !== undefined)) return undefined;
  const masters = entries.filter(([, track]) => track.kind === 'master');
  if (masters.length !== 1 || masters[0][1].parentId !== undefined) return undefined;
  const original = (track: AIMuseProject['tracks'][string]) => ({ trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind });
  const parsed = HumanVariantTrackCreationContextSchema.safeParse({ trackOrder: project.trackOrder.map(id => original(project.tracks[id])), master: original(masters[0][1]) });
  return parsed.success ? parsed.data : undefined;
}
