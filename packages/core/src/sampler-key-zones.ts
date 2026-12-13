import type { SamplerInstrument, SamplerKeyZone } from './model';

export const MAX_SAMPLER_KEY_ZONES = 16;

/** Includes unused base/zones. Consumers deduplicate verified reads by asset ID. */
export function samplerSourceIds(settings: SamplerInstrument): string[] {
  return [settings.assetId, ...(settings.keyZones ?? []).map(zone => zone.assetId)];
}

/** Validated disjoint key/velocity rectangles. Key-only lookup uses full velocity.
 * Select once from authored key/velocity, before bend, controllers and gain. */
export function samplerKeyZoneForKey(settings: SamplerInstrument, key: number, velocity = 1): SamplerKeyZone | undefined {
  if (!Number.isInteger(key) || key < 0 || key > 127) throw new Error('Sampler key must be an integer MIDI note from 0 to 127.');
  if (!Number.isFinite(velocity) || velocity < 0 || velocity > 1) throw new Error('Sampler velocity must be finite and between 0 and 1.');
  return settings.keyZones?.find(zone => key >= zone.lowerKey && key <= zone.upperKey && velocity >= (zone.lowerVelocity ?? 0) && (velocity < (zone.upperVelocity ?? 1) || ((zone.upperVelocity ?? 1) === 1 && velocity === 1)));
}
