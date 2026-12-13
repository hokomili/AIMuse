import type { AIMuseProject, EntityBase, ProjectOperation } from '@aimuse/core';

export const COPYABLE_BUILTIN_EFFECTS = ['utility', 'eq', 'compressor', 'gate', 'saturator', 'chorus', 'delay', 'reverb', 'limiter', 'analyzer'] as const;

/** Static descriptor copy only; automation, sidechains and opaque state are not copied. */
export function effectSettingsCopyIssue(project: AIMuseProject, deviceId: string): string | undefined {
  const source = project.devices[deviceId];
  if (!source || source.id !== deviceId) return 'The source device is unavailable. Observe the chain before copying settings.';
  if (source.format !== 'builtin' || !COPYABLE_BUILTIN_EFFECTS.some(kind => kind === source.builtinKind)) return 'Copy settings supports built-in effects only; instruments and third-party or missing devices are unavailable.';
  if (source.degraded || source.latencySamples !== 0 || source.stateAssetId !== undefined) return 'Copy settings requires an available effect without opaque state or nonzero latency.';
  const track = project.tracks[source.trackId];
  if (!track || track.id !== source.trackId || ['folder', 'midi'].includes(track.kind) || track.deviceIds.filter(id => id === deviceId).length !== 1) return 'The source effect must belong exactly once to its current device chain. Observe the track before copying settings.';
  return undefined;
}

export function buildEffectSettingsCopy(project: AIMuseProject, deviceId: string, creation: EntityBase): Extract<ProjectOperation, { kind: 'device.add' }> {
  const issue = effectSettingsCopyIssue(project, deviceId); if (issue) throw new Error(issue);
  const source = project.devices[deviceId], track = project.tracks[source.trackId];
  if (creation.id === source.id || Object.hasOwn(project.devices, creation.id)) throw new Error('Copy settings requires a new unused device identity.');
  const device = {
    ...structuredClone(source),
    id: creation.id, revision: creation.revision, createdAt: creation.createdAt,
    updatedAt: creation.updatedAt, createdBy: creation.createdBy, updatedBy: creation.updatedBy,
  };
  return {
    kind: 'device.add', device, index: track.deviceIds.indexOf(source.id) + 1,
    expectedDestinationOrder: [...track.deviceIds],
    expectedSourceDevice: { deviceId: source.id, revision: source.revision, createdAt: source.createdAt },
  };
}
