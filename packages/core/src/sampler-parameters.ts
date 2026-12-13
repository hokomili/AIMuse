import type { DeviceParameter } from './model';

/** Missing legacy descriptors retain the sampler's existing audible defaults. */
export const SAMPLER_PARAMETERS = {
  gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 12, unit: 'dB', automatable: true },
  attack: { id: 'attack', name: 'Attack', value: 0.005, defaultValue: 0.005, min: 0, max: 5, unit: 's', automatable: true },
  release: { id: 'release', name: 'Release', value: 0.2, defaultValue: 0.2, min: 0, max: 10, unit: 's', automatable: true },
} as const;

export function optionalSamplerParameter(id: string): DeviceParameter | undefined {
  return Object.hasOwn(SAMPLER_PARAMETERS, id) ? { ...SAMPLER_PARAMETERS[id as keyof typeof SAMPLER_PARAMETERS] } : undefined;
}
