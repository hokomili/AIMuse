import { AIMuseProjectSchema, validateProjectIntegrity, type AIMuseProject } from '@aimuse/core';
import { HumanVariantClipRemovalContextSchema, type HumanVariantClipRemovalContext } from './human-variants';
import { buildHumanVariantTrackCreationContext } from './human-variant-track-creation';

/** Inspect descriptors before schema parsing, including nested musical records. */
function declaredPlainData(input: unknown): boolean {
  const pending: { value: unknown; exit?: boolean }[] = [{ value: input }], active = new WeakSet<object>(), checked = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop()!, value = item.value;
    if (item.exit && value && typeof value === 'object') { active.delete(value); checked.add(value); continue; }
    if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') continue;
    if (typeof value === 'number') { if (!Number.isFinite(value)) return false; continue; }
    if (typeof value !== 'object' || active.has(value)) return false;
    if (checked.has(value)) continue;
    active.add(value); pending.push({ value, exit: true });
    const array = Array.isArray(value), prototype = Object.getPrototypeOf(value), keys = Reflect.ownKeys(value);
    if (array) {
      if (prototype !== Array.prototype || value.length > 1_000_000 || keys.length !== value.length + 1) return false;
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor?.enumerable !== true || !Object.hasOwn(descriptor, 'value')) return false;
        pending.push({ value: descriptor.value });
      }
    } else {
      if (prototype !== Object.prototype && prototype !== null) return false;
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (typeof key !== 'string' || descriptor?.enumerable !== true || !Object.hasOwn(descriptor, 'value')) return false;
        pending.push({ value: descriptor.value });
      }
    }
  }
  return true;
}

/** Detached complete originals; no malformed membership is repaired or hidden. */
export function buildHumanVariantClipRemovalContext(project: AIMuseProject): HumanVariantClipRemovalContext | undefined {
  if (!declaredPlainData(project)) return undefined;
  const maps = [project.tracks, project.clips, project.takeLanes, project.assets];
  if (maps.some(map => !map || Array.isArray(map) || Object.keys(map).length > 100_000 || Object.entries(map).some(([id, value]) => !value || value.id !== id))) return undefined;
  if (!AIMuseProjectSchema.safeParse(project).success) return undefined;
  try { validateProjectIntegrity(project); } catch { return undefined; }
  if (Object.values(project.clips).some(clip => {
    if (clip.kind !== 'audio') return false;
    const asset = project.assets[clip.assetId];
    return !asset || asset.kind !== 'audio' || (asset.durationSamples !== undefined
      && (!Number.isSafeInteger(asset.durationSamples) || asset.durationSamples < 1 || clip.sourceStartSample > asset.durationSamples - clip.sourceDurationSamples));
  })) return undefined;
  const destination = buildHumanVariantTrackCreationContext(project);
  if (!destination) return undefined;
  const rootIds = new Set(destination.trackOrder.map(track => track.trackId));
  const orderedTracks = [...destination.trackOrder.map(track => project.tracks[track.trackId]), ...Object.values(project.tracks).filter(track => !rootIds.has(track.id)).sort((a, b) => a.id.localeCompare(b.id))];
  const tracks = orderedTracks.map(track => ({ trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind, parentId: track.parentId ?? null, clipIds: [...track.clipIds] }));
  const references = new Map<string, string[]>();
  for (const lane of Object.values(project.takeLanes)) for (const id of new Set(lane.clipIds)) { const ids = references.get(id) ?? []; ids.push(lane.id); references.set(id, ids); }
  const clips = Object.values(project.clips).map(clip => ({
    clipId: clip.id, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId,
    startTick: clip.startTick, durationTicks: clip.durationTicks, assetId: clip.kind === 'audio' ? clip.assetId : null, takeLaneId: clip.takeLaneId ?? null,
    referencingTakeLaneIds: references.get(clip.id) ?? [],
  }));
  const parsed = HumanVariantClipRemovalContextSchema.safeParse({ destination, tracks, clips });
  return parsed.success ? parsed.data : undefined;
}
