import { DEFAULT_SOUNDFONT } from './soundfont-library';
import { SYNTH_WAVEFORM_PARAMETER } from '../../packages/core/src/synth-waveforms';
import { SYNTH_DECAY_PARAMETER, SYNTH_SECOND_OSCILLATOR_PARAMETERS, SYNTH_SUSTAIN_PARAMETER } from '../../packages/core/src/synth-parameters';
import { SOUNDFONT_GAIN_PARAMETER } from '../../packages/core/src/soundfont-parameters';
import { SAMPLER_PARAMETERS } from '../../packages/core/src/sampler-parameters';
import { DRUM_RACK_GAIN_PARAMETER } from '../../packages/core/src/drum-rack-parameters';
import type { BuiltinDeviceKind, Device, DeviceParameter, EntityBase } from '@aimuse/core';

export type BuiltinDeviceDefaults = Omit<Device, keyof EntityBase | 'trackId'>;

const parameter = (id: string, name: string, value: number, min: number, max: number, unit?: string): DeviceParameter => ({
  id, name, value, defaultValue: value, min, max, unit, automatable: true,
});

const builtinParameters: Record<BuiltinDeviceKind, DeviceParameter[]> = {
  soundfont: [{ ...SOUNDFONT_GAIN_PARAMETER }],
  sampler: Object.values(SAMPLER_PARAMETERS).map(parameter => ({ ...parameter })),
  'drum-rack': [{ ...DRUM_RACK_GAIN_PARAMETER }],
  'subtractive-synth': [{ ...SYNTH_WAVEFORM_PARAMETER }, parameter('cutoff', 'Cutoff', 8_000, 20, 20_000, 'Hz'), parameter('resonance', 'Resonance', 0.15, 0, 1), parameter('attack', 'Attack', 0.01, 0, 5, 's'), { ...SYNTH_DECAY_PARAMETER }, { ...SYNTH_SUSTAIN_PARAMETER }, parameter('release', 'Release', 0.4, 0, 10, 's'), ...Object.values(SYNTH_SECOND_OSCILLATOR_PARAMETERS).map(parameter => ({ ...parameter }))],
  utility: [parameter('gain', 'Gain', 0, -48, 24, 'dB'), parameter('width', 'Width', 1, 0, 2)],
  eq: [parameter('lowGain', 'Low', 0, -18, 18, 'dB'), parameter('midGain', 'Mid', 0, -18, 18, 'dB'), parameter('highGain', 'High', 0, -18, 18, 'dB')],
  compressor: [parameter('threshold', 'Threshold', -18, -60, 0, 'dB'), parameter('ratio', 'Ratio', 4, 1, 20), parameter('attack', 'Attack', 0.01, 0.0001, 1, 's'), parameter('release', 'Release', 0.12, 0.01, 3, 's')],
  gate: [parameter('threshold', 'Threshold', -42, -80, 0, 'dBFS'), parameter('release', 'Release', 0.1, 0.001, 2, 's')],
  saturator: [parameter('drive', 'Drive', 3, 0, 36, 'dB'), parameter('mix', 'Mix', 1, 0, 1)],
  chorus: [parameter('rate', 'Rate', 0.8, 0.01, 10, 'Hz'), parameter('depth', 'Depth', 0.35, 0, 1), parameter('mix', 'Mix', 0.3, 0, 1)],
  delay: [parameter('time', 'Time', 0.25, 0.001, 2, 's'), parameter('feedback', 'Feedback', 0.35, 0, 0.98), parameter('mix', 'Mix', 0.25, 0, 1)],
  reverb: [parameter('size', 'Size', 0.55, 0, 1), parameter('decay', 'Decay', 2.2, 0.1, 20, 's'), parameter('mix', 'Mix', 0.22, 0, 1)],
  limiter: [parameter('ceiling', 'Ceiling', -1, -12, 0, 'dBFS'), parameter('release', 'Release', 0.08, 0.001, 1, 's')],
  analyzer: [],
};

export function builtinDeviceDefaults(kind: BuiltinDeviceKind): BuiltinDeviceDefaults {
  const labels: Record<BuiltinDeviceKind, string> = {
    soundfont: 'SoundFont', sampler: 'Sampler', 'drum-rack': 'Drum Rack', 'subtractive-synth': 'Muse Synth', utility: 'Utility', eq: 'Three-band EQ',
    compressor: 'Compressor', gate: 'Gate', saturator: 'Saturator', chorus: 'Chorus', delay: 'Delay', reverb: 'Algorithmic Reverb', limiter: 'Sample-peak Limiter', analyzer: 'Spectrum & Loudness',
  };
  const parameters = Object.fromEntries(builtinParameters[kind].map((entry) => [entry.id, { ...entry }]));
  return { format: 'builtin', builtinKind: kind, name: labels[kind], bypassed: false, degraded: false, latencySamples: 0, parameters, ...(kind === 'soundfont' ? { soundfont: { ...DEFAULT_SOUNDFONT } } : {}) };
}

/** Normal editor instrument insertion replaces the active instrument by bypass. */
export function isBuiltinInstrumentKind(kind: string | undefined): boolean {
  return ['soundfont', 'subtractive-synth', 'sampler', 'drum-rack'].includes(kind ?? '');
}
