import type { DeviceParameter } from './model';
import { SYNTH_WAVEFORM_PARAMETER } from './synth-waveforms';

export const SYNTH_ENVELOPE_RANGES = { attack: [0, 5], decay: [0, 10], sustain: [0, 1], release: [0, 10] } as const;

export const SYNTH_DECAY_PARAMETER = { id: 'decay', name: 'Decay', value: 0, defaultValue: 0, min: 0, max: 10, unit: 's', automatable: true } as const;
export const SYNTH_SUSTAIN_PARAMETER = { id: 'sustain', name: 'Sustain', value: 1, defaultValue: 1, min: 0, max: 1, automatable: true } as const;

export const SYNTH_SECOND_OSCILLATOR_RANGES = { oscillator2Waveform: [0, 2], oscillator2Mix: [0, 1], oscillator2Detune: [-24, 24] } as const;
export const SYNTH_AUTOMATION_OPT_IN_RANGES = { ...SYNTH_ENVELOPE_RANGES, waveform: [0, 2], ...SYNTH_SECOND_OSCILLATOR_RANGES } as const;
export const SYNTH_SECOND_OSCILLATOR_PARAMETERS = {
  oscillator2Waveform: { ...SYNTH_WAVEFORM_PARAMETER, id: 'oscillator2Waveform', name: 'Oscillator 2 waveform', automatable: false },
  oscillator2Mix: { id: 'oscillator2Mix', name: 'Mix', value: 0, defaultValue: 0, min: 0, max: 1, automatable: false },
  oscillator2Detune: { id: 'oscillator2Detune', name: 'Tuning', value: 0, defaultValue: 0, min: -24, max: 24, unit: 'st', automatable: false },
} as const;

/** Only these later additions may be materialized by a legacy-device parameter edit. */
export function optionalSynthParameter(id: string): DeviceParameter | undefined {
  switch (id) {
    case 'waveform': return { ...SYNTH_WAVEFORM_PARAMETER };
    case 'decay': return { ...SYNTH_DECAY_PARAMETER };
    case 'sustain': return { ...SYNTH_SUSTAIN_PARAMETER };
    case 'oscillator2Waveform': return { ...SYNTH_SECOND_OSCILLATOR_PARAMETERS.oscillator2Waveform };
    case 'oscillator2Mix': return { ...SYNTH_SECOND_OSCILLATOR_PARAMETERS.oscillator2Mix };
    case 'oscillator2Detune': return { ...SYNTH_SECOND_OSCILLATOR_PARAMETERS.oscillator2Detune };
    default: return undefined;
  }
}
