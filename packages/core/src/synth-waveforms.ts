/** Stable numeric values stored by the built-in Muse Synth parameter. */
export const SYNTH_WAVEFORMS = [
  { value: 0, name: 'Sine' },
  { value: 1, name: 'Saw' },
  { value: 2, name: 'Square' },
] as const;

export type SynthWaveform = (typeof SYNTH_WAVEFORMS)[number]['value'];
export const SYNTH_WAVEFORM_PARAMETER = { id: 'waveform', name: 'Waveform', value: 0, defaultValue: 0, min: 0, max: 2, automatable: true } as const;

/** The validated descriptor contains at least one legal shape. Ties choose up. */
export function automatedSynthWaveform(value: number, min: number, max: number): SynthWaveform {
  return Math.max(Math.ceil(min), Math.min(Math.floor(max), Math.round(value))) as SynthWaveform;
}
