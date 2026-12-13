/** Global rack gain; individual pad gain remains part of the pad settings. */
export const DRUM_RACK_GAIN_PARAMETER = { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 12, unit: 'dB', automatable: true } as const;
