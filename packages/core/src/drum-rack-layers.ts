import type { DrumRackPad, DrumRackVelocityLayer } from './model';

export const MAX_DRUM_VELOCITY_LAYERS = 8;

/** Every configured reference, including unused base/layers. Consumers deduplicate reads. */
export function drumPadSourceIds(pad: DrumRackPad): string[] {
  return [pad.assetId, ...(pad.velocityLayers ?? []).map(layer => layer.assetId)];
}

/** Caller supplies validated disjoint bands. Selection precedes all gain/controller scaling. */
export function drumPadLayerForVelocity(pad: DrumRackPad, velocity: number): DrumRackVelocityLayer | undefined {
  if (!Number.isFinite(velocity) || velocity < 0 || velocity > 1) throw new Error('Drum Rack velocity must be finite and between 0 and 1.');
  return pad.velocityLayers?.find(layer => velocity >= layer.lower && (velocity < layer.upper || (layer.upper === 1 && velocity === 1)));
}

export function drumPadSourceForVelocity(pad: DrumRackPad, velocity: number): string {
  return drumPadLayerForVelocity(pad, velocity)?.assetId ?? pad.assetId;
}
