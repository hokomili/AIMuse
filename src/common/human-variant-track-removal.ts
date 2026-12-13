import { AIMuseProjectSchema, type AIMuseProject } from '@aimuse/core';
import { HumanVariantTrackRemovalContextSchema, type HumanVariantTrackRemovalContext } from './human-variants';
import { buildHumanVariantTrackCreationContext } from './human-variant-track-creation';

function declaredRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
}

function declaredArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_, index) => index).every(index => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    });
}

/** Complete removal originals; malformed maps cannot silently hide a reference. */
export function buildHumanVariantTrackRemovalContext(project: AIMuseProject): HumanVariantTrackRemovalContext | undefined {
  const maps = [project.tracks, project.clips, project.devices, project.automationLanes, project.takeLanes, project.compSegments, project.sends, project.sidechains];
  if (maps.some(map => !declaredRecord(map) || Object.entries(map).some(([id, value]) => !declaredRecord(value) || value.id !== id))) return undefined;
  if (!declaredArray(project.trackOrder) || Object.values(project.tracks).some(track => !declaredRecord(track.routing)
    || [track.clipIds, track.deviceIds, track.automationLaneIds, track.childTrackIds].some(value => !declaredArray(value)))) return undefined;
  if (!AIMuseProjectSchema.safeParse(project).success) return undefined;
  const destination = buildHumanVariantTrackCreationContext(project);
  if (!destination) return undefined;
  const allTracks = Object.values(project.tracks);
  const tracks = destination.trackOrder.map(original => {
    const track = project.tracks[original.trackId];
    const empty = track.clipIds.length === 0 && track.deviceIds.length === 0 && track.automationLaneIds.length === 0 && track.childTrackIds.length === 0;
    const deviceIds = new Set(Object.values(project.devices).filter(device => device.trackId === track.id).map(device => device.id));
    const unreferenced = !allTracks.some(other => other.routing.outputTrackId === track.id || (other.id !== track.id && (other.parentId === track.id || other.childTrackIds.includes(track.id))))
      && !Object.values(project.clips).some(clip => clip.trackId === track.id)
      && !Object.values(project.devices).some(device => device.trackId === track.id)
      && !Object.values(project.automationLanes).some(lane => lane.trackId === track.id)
      && !Object.values(project.takeLanes).some(lane => lane.trackId === track.id)
      && !Object.values(project.compSegments).some(segment => segment.trackId === track.id)
      && !Object.values(project.sends).some(send => send.sourceTrackId === track.id || send.destinationTrackId === track.id)
      && !Object.values(project.sidechains).some(route => route.sourceTrackId === track.id || deviceIds.has(route.destinationDeviceId));
    return { ...original, empty, unreferenced };
  });
  const parsed = HumanVariantTrackRemovalContextSchema.safeParse({ destination, tracks });
  return parsed.success ? parsed.data : undefined;
}
