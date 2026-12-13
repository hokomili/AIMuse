/** Legacy SoundFont devices without this descriptor already render at 0 dB. */
export const SOUNDFONT_GAIN_PARAMETER = { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 12, unit: 'dB', automatable: true } as const;
