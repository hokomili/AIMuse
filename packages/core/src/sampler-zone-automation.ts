import { z } from 'zod';
import { isDeclaredId } from './declared-values';
import type { AIMuseProject, AutomationLane } from './model';

/** Explicit stable identity and opt-in; no identity is synthesized for legacy rows. */
export const SamplerZoneAutomationSchema = z.object({
  id: z.string().min(1).max(240), gain: z.literal(true),
}).strict();
export const SAMPLER_ZONE_GAIN_RANGE = { min: -48, max: 12 } as const;

/** Only a defined zone scope changes the existing device/gain target contract. */
export function samplerZoneAutomationIssue(project: AIMuseProject, lane: Pick<AutomationLane, 'trackId' | 'target' | 'points'>): string | undefined {
  const target = lane.target;
  if (target.kind !== 'device' || target.samplerZoneId === undefined) return;
  if (!isDeclaredId(target.deviceId) || !isDeclaredId(target.samplerZoneId) || target.parameterId !== 'gain'
    || Object.keys(target).some(key => !['kind', 'deviceId', 'parameterId', 'samplerZoneId'].includes(key))) return 'Sampler zone automation has an invalid scoped gain target.';
  const device = project.devices[target.deviceId], track = project.tracks[lane.trackId];
  if (!device || device.format !== 'builtin' || device.builtinKind !== 'sampler' || !device.sampler || device.trackId !== lane.trackId
    || !track || !Array.isArray(track.deviceIds) || track.deviceIds.filter(id => id === device.id).length !== 1) return 'Sampler zone automation requires a current same-track builtin Sampler insert.';
  const zones = device.sampler.keyZones ?? [];
  if (!Array.isArray(zones)) return 'Sampler zone automation requires a valid key-zone list.';
  const matches = zones.filter(zone => zone?.automation?.id === target.samplerZoneId);
  if (matches.length !== 1 || !SamplerZoneAutomationSchema.safeParse(matches[0].automation).success) return 'Sampler zone automation identity is missing or not opted in.';
  if (Object.values(lane.points).some(point => !Number.isFinite(point.value) || point.value < 0 || point.value > 1)) return 'Sampler zone automation points require normalized values from 0 to 1.';
}
