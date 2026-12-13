import { SAMPLER_ZONE_GAIN_RANGE, samplerZoneAutomationIssue, type AIMuseProject, type AutomationLane, type ProjectTransaction } from '@aimuse/core';
import { DEVICE_AUTOMATION_CONTROLS, deviceAutomationRanges, deviceAutomationDescriptor, type AutomatedDeviceParameter } from '../common/device-automation-parameters';
import { entity } from './editor-helpers';

export interface AutomationValueRange { min: number; max: number; unit: string }
export interface AutomationParameter extends AutomationValueRange {
  label: string; key: string; current: number; step: number;
  deviceId?: string; deviceRevision?: number; deviceBypassed?: boolean; hint?: string;
}

export function automationParameter(project: AIMuseProject, trackId: string, target: AutomationLane['target']): AutomationParameter | undefined {
  const track = project.tracks[trackId]; if (!track) return;
  if (target.kind === 'track') return target.parameter === 'gainDb'
    ? { label: 'Volume', key: 'track:gainDb', min: -60, max: 12, unit: 'dB', current: track.gainDb, step: 0.1 }
    : { label: 'Pan', key: 'track:pan', min: -1, max: 1, unit: 'Pan', current: track.pan, step: 0.01 };
  if (target.samplerZoneId !== undefined) {
    if (samplerZoneAutomationIssue(project, { trackId, target, points: {} })) return;
    const device = project.devices[target.deviceId];
    if (device.degraded || device.latencySamples !== 0 || device.stateAssetId) return;
    const zones = device.sampler!.keyZones!, index = zones.findIndex(zone => zone.automation?.id === target.samplerZoneId), zone = zones[index];
    const current = zone.gainDb ?? 0;
    if (!Number.isFinite(current) || current < SAMPLER_ZONE_GAIN_RANGE.min || current > SAMPLER_ZONE_GAIN_RANGE.max) return;
    return {
      label: device.name + ' ' + (track.deviceIds.indexOf(device.id) + 1) + ' · Zone ' + (index + 1) + (zone.name === undefined ? '' : ' · ' + zone.name) + ' · Level',
      key: JSON.stringify(['sampler-zone-gain', project.id, project.createdAt, track.id, track.createdAt, device.id, device.createdAt, device.revision, target.samplerZoneId, zone]),
      ...SAMPLER_ZONE_GAIN_RANGE, unit: 'dB', step: 0.1, current, deviceId: device.id, deviceRevision: device.revision, deviceBypassed: device.bypassed,
      hint: 'Zone level replaces its stored Level dB after the first point; shared Sampler gain still adds. Before the first point or with the lane bypassed, the stored level applies. This lane follows the zone when moved. Abrupt changes may click.',
    };
  }
  const device = project.devices[target.deviceId]; if (!device || device.trackId !== trackId || !track.deviceIds.includes(device.id)) return;
  const descriptor = deviceAutomationDescriptor(device, target.parameterId); if (!descriptor) return;
  const label = `${device.name} ${track.deviceIds.indexOf(device.id) + 1} · ${descriptor.name}`;
  return { label, key: JSON.stringify([device.id, device.revision, target.parameterId, descriptor.min, descriptor.max, descriptor.name]), min: descriptor.min, max: descriptor.max, ...DEVICE_AUTOMATION_CONTROLS[target.parameterId as AutomatedDeviceParameter], ...(device.builtinKind === 'subtractive-synth' && target.parameterId === 'decay' ? { step: 0.0001 } : {}), ...(['waveform', 'oscillator2Waveform'].includes(target.parameterId) ? { hint: 'Shape index: 0 Sine · 1 Saw · 2 Square. Playback selects the nearest legal shape within these bounds; ties choose the higher shape. Curves switch shapes without morphing or smoothing and may click.' } : target.parameterId === 'oscillator2Mix' ? { hint: 'Mix: 0 oscillator 1 · 1 oscillator 2. A linear crossfade before the shared envelope/filter. Abrupt changes may click.' } : target.parameterId === 'oscillator2Detune' ? { hint: 'Semitones relative to oscillator 1. Tuning changes retain oscillator phase, including while mix is zero. Abrupt changes may click.' } : {}), current: descriptor.value, deviceId: device.id, deviceRevision: device.revision, deviceBypassed: device.bypassed };
}

export function automationNativeValue(range: AutomationValueRange, value: number): number { return range.min + value * (range.max - range.min); }
export function automationDisplayValue(range: AutomationValueRange & { step: number }, value: number): number {
  const decimals = Math.max(3, Math.ceil(-Math.log10(range.step)));
  return Math.max(range.min, Math.min(range.max, Number(automationNativeValue(range, value).toFixed(decimals))));
}
export function automationNormalizedValue(range: AutomationValueRange, value: number): number { return range.max === range.min ? 0 : (value - range.min) / (range.max - range.min); }

export function deviceAutomationTargets(project: AIMuseProject, trackId: string) {
  return (project.tracks[trackId]?.deviceIds ?? []).flatMap(deviceId => {
    const global: Array<Extract<AutomationLane['target'], { kind: 'device' }>> = Object.keys(deviceAutomationRanges(project.devices[deviceId]) ?? {}).map(parameterId => ({ kind: 'device' as const, deviceId, parameterId }));
    const zones: Array<Extract<AutomationLane['target'], { kind: 'device' }>> = (project.devices[deviceId]?.sampler?.keyZones ?? []).flatMap(zone => zone.automation === undefined ? [] : [{ kind: 'device' as const, deviceId, parameterId: 'gain', samplerZoneId: zone.automation.id }]);
    return [...global, ...zones].flatMap(target => {
      const parameter = automationParameter(project, trackId, target);
      return parameter ? [{ target, parameter }] : [];
    });
  });
}

export function makeDeviceAutomation(project: AIMuseProject, trackId: string, target: Extract<AutomationLane['target'], { kind: 'device' }>): AutomationLane {
  const parameter = automationParameter(project, trackId, target); if (!parameter) throw new Error('This device parameter is unavailable for automation.');
  const point = { ...entity('automation-point'), tick: 0, value: automationNormalizedValue(parameter, parameter.current), curve: ['waveform', 'oscillator2Waveform'].includes(target.parameterId) ? 'hold' as const : 'linear' as const };
  return { ...entity('automation-lane'), trackId, target: { ...target }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
}

/** Capture a read precondition; successful point edits do not mutate the device. */
export function guardAutomationDevice(edit: ProjectTransaction, parameter: AutomationParameter): ProjectTransaction {
  if (parameter.deviceRevision === undefined) return edit;
  return { ...edit, operations: edit.operations.map(operation => operation.kind === 'automation.lane.add' || operation.kind === 'automation.point.upsert' || operation.kind === 'automation.point.delete' ? { ...operation, expectedDeviceRevision: parameter.deviceRevision } : operation) };
}
