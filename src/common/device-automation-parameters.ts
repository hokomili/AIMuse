import type { Device, DeviceParameter, ProjectOperation } from '@aimuse/core';
import { SOUNDFONT_GAIN_PARAMETER } from '../../packages/core/src/soundfont-parameters';
import { optionalSamplerParameter } from '../../packages/core/src/sampler-parameters';
import { DRUM_RACK_GAIN_PARAMETER } from '../../packages/core/src/drum-rack-parameters';
import { optionalSynthParameter, SYNTH_ENVELOPE_RANGES, SYNTH_SECOND_OSCILLATOR_RANGES } from '../../packages/core/src/synth-parameters';

export const DEVICE_AUTOMATION_RANGES = {
  utility: { gain: [-48, 24], width: [0, 2] },
  eq: { lowGain: [-18, 18], midGain: [-18, 18], highGain: [-18, 18] },
  saturator: { drive: [0, 36], mix: [0, 1] },
  limiter: { ceiling: [-12, 0], release: [0.001, 1] },
  gate: { threshold: [-80, 0], release: [0.001, 2] },
  compressor: { threshold: [-60, 0], ratio: [1, 20], attack: [0.0001, 1], release: [0.01, 3] },
  delay: { time: [0.001, 2], feedback: [0, 0.98], mix: [0, 1] },
  chorus: { rate: [0.01, 10], depth: [0, 1], mix: [0, 1] },
  reverb: { size: [0, 1], decay: [0.1, 20], mix: [0, 1] },
  soundfont: { gain: [-48, 12] },
  sampler: { gain: [-48, 12], attack: [0, 5], release: [0, 10] },
  'drum-rack': { gain: [-48, 12] },
  'subtractive-synth': { cutoff: [20, 20_000], resonance: [0, 1], ...SYNTH_ENVELOPE_RANGES, waveform: [0, 2], ...SYNTH_SECOND_OSCILLATOR_RANGES },
} as const;
export type AutomatedDeviceParameter = { [Kind in keyof typeof DEVICE_AUTOMATION_RANGES]: keyof typeof DEVICE_AUTOMATION_RANGES[Kind] }[keyof typeof DEVICE_AUTOMATION_RANGES];

export const DEVICE_AUTOMATION_CONTROLS: Record<AutomatedDeviceParameter, { unit: string; step: number }> = {
  gain: { unit: 'dB', step: 0.1 }, width: { unit: 'Width', step: 0.01 },
  lowGain: { unit: 'dB', step: 0.1 }, midGain: { unit: 'dB', step: 0.1 }, highGain: { unit: 'dB', step: 0.1 },
  drive: { unit: 'dB', step: 0.1 }, mix: { unit: 'Mix', step: 0.01 },
  ceiling: { unit: 'dBFS', step: 0.1 }, release: { unit: 's', step: 0.001 },
  threshold: { unit: 'dBFS', step: 0.1 },
  ratio: { unit: 'Ratio', step: 0.1 }, attack: { unit: 's', step: 0.0001 },
  time: { unit: 's', step: 0.001 }, feedback: { unit: 'Feedback', step: 0.01 },
  rate: { unit: 'Hz', step: 0.01 }, depth: { unit: 'Depth', step: 0.01 },
  size: { unit: 'Size', step: 0.01 }, decay: { unit: 's', step: 0.01 },
  cutoff: { unit: 'Hz', step: 1 }, resonance: { unit: 'Resonance', step: 0.01 },
  sustain: { unit: 'Level', step: 0.01 },
  waveform: { unit: 'Shape index', step: 0.01 },
  oscillator2Waveform: { unit: 'Shape index', step: 0.01 }, oscillator2Mix: { unit: 'Mix', step: 0.01 }, oscillator2Detune: { unit: 'st', step: 0.01 },
};

export function deviceAutomationRanges(device: Device | undefined): Readonly<Record<string, readonly [number, number]>> | undefined {
  if (!device || device.format !== 'builtin' || !device.builtinKind || !Object.hasOwn(DEVICE_AUTOMATION_RANGES, device.builtinKind)) return;
  return DEVICE_AUTOMATION_RANGES[device.builtinKind as keyof typeof DEVICE_AUTOMATION_RANGES];
}

/** Shared audible bounds for renderer validation and human automation authoring. */
export function deviceAutomationDescriptor(device: Device, parameterId: string): DeviceParameter | undefined {
  const ranges = deviceAutomationRanges(device); if (!ranges || !Object.hasOwn(ranges, parameterId)) return;
  const descriptor = device.parameters[parameterId] ?? (device.builtinKind === 'soundfont' && parameterId === 'gain' ? { ...SOUNDFONT_GAIN_PARAMETER } : device.builtinKind === 'subtractive-synth' ? optionalSynthParameter(parameterId) : device.builtinKind === 'sampler' ? optionalSamplerParameter(parameterId) : device.builtinKind === 'drum-rack' && parameterId === 'gain' ? { ...DRUM_RACK_GAIN_PARAMETER } : undefined); const [min, max] = ranges[parameterId];
  if (!descriptor || descriptor.id !== parameterId || descriptor.automatable !== true || !Number.isFinite(descriptor.min) || !Number.isFinite(descriptor.max) || descriptor.min > descriptor.max || descriptor.min < min || descriptor.max > max || !Number.isFinite(descriptor.value) || descriptor.value < descriptor.min || descriptor.value > descriptor.max) return;
  if (device.builtinKind === 'subtractive-synth' && ['waveform', 'oscillator2Waveform'].includes(parameterId) && !Number.isInteger(descriptor.value)) return;
  return descriptor;
}

/** Explicit user action only: retain every descriptor field except ADSR opt-in. */
export function synthEnvelopeAutomationUpgrade(device: Device): ProjectOperation[] | undefined {
  if (device.format !== 'builtin' || device.builtinKind !== 'subtractive-synth') return;
  const operations: ProjectOperation[] = [];
  for (const id of Object.keys(SYNTH_ENVELOPE_RANGES)) {
    const descriptor = device.parameters[id]; if (!descriptor || descriptor.automatable) continue;
    const enabled = { ...descriptor, automatable: true };
    if (deviceAutomationDescriptor({ ...device, parameters: { ...device.parameters, [id]: enabled } }, id)) operations.push({ kind: 'device.parameter.set', deviceId: device.id, parameterId: id, value: descriptor.value, enableAutomation: true, expectedRevision: device.revision + operations.length });
  }
  return operations.length ? operations : undefined;
}

/** Saved false flags change only through a guarded, explicit user action. */
export function synthWaveformAutomationUpgrade(device: Device): ProjectOperation[] | undefined {
  if (device.format !== 'builtin' || device.builtinKind !== 'subtractive-synth') return;
  const descriptor = device.parameters.waveform; if (!descriptor || descriptor.automatable) return;
  if (!deviceAutomationDescriptor({ ...device, parameters: { ...device.parameters, waveform: { ...descriptor, automatable: true } } }, 'waveform')) return;
  return [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: descriptor.value, enableAutomation: true, expectedRevision: device.revision }];
}

/** Defaults stay static; this explicit action alone materializes/enables the three controls. */
export function synthSecondOscillatorAutomationUpgrade(device: Device): ProjectOperation[] | undefined {
  if (device.format !== 'builtin' || device.builtinKind !== 'subtractive-synth') return;
  const operations: ProjectOperation[] = [];
  for (const id of Object.keys(SYNTH_SECOND_OSCILLATOR_RANGES)) {
    const descriptor = device.parameters[id] ?? optionalSynthParameter(id)!;
    if (!deviceAutomationDescriptor({ ...device, parameters: { ...device.parameters, [id]: { ...descriptor, automatable: true } } }, id)) return;
    if (descriptor.automatable) continue;
    operations.push({ kind: 'device.parameter.set', deviceId: device.id, parameterId: id, value: descriptor.value, enableAutomation: true, expectedRevision: device.revision + operations.length });
  }
  return operations.length ? operations : undefined;
}
