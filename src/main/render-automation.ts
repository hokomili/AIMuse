import { SAMPLER_ZONE_GAIN_RANGE, samplerZoneAutomationIssue, automatedSynthWaveform, createTempoMap, interpolateAutomation, orderedAutomationPoints, ticksToSamples, trackAutomationValue, type AIMuseProject, type AutomationLane, type Track } from '@aimuse/core';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { deviceAutomationDescriptor, deviceAutomationRanges, type AutomatedDeviceParameter } from '../common/device-automation-parameters';

type TrackParameter = 'gainDb' | 'pan';
type Reader = (frame: number, tick: number) => number | undefined;
export type TrackAutomationReaders = Partial<Record<TrackParameter, Reader>>;
export interface DeviceAutomationContext {
  readers: Partial<Record<AutomatedDeviceParameter, Reader>>;
  /** Independent zone-level gain; absence preserves the static zone contribution. */
  zoneGains?: Map<string, Reader>;
  tickAt(frame: number): number;
  startSample?: number;
}

/** Retain fractional musical ticks through stepped and linear tempo segments. */
export function sampleTickReader(project: AIMuseProject): (frame: number) => number {
  const map = createTempoMap(project);
  return frame => map.tickAtSeconds(frame / project.settings.sampleRate);
}

function laneReader(project: AIMuseProject, lane: AutomationLane, fail: (reason: string) => never, mapValue: (value: number) => number): Reader {
  if (lane.pointOrder.length !== Object.keys(lane.points).length || new Set(lane.pointOrder).size !== lane.pointOrder.length || lane.pointOrder.some(id => !lane.points[id])) fail('invalid point order');
  const points = orderedAutomationPoints(lane);
  for (const point of points) {
    if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1) fail('points require nonnegative integer ticks and normalized values from 0 to 1');
    if (!['hold', 'linear', 'bezier'].includes(point.curve) || (point.tension !== undefined && (!Number.isFinite(point.tension) || Math.abs(point.tension) > 1))) fail('invalid curve or tension');
  }
  const frames = points.map(point => ticksToSamples(project, point.tick));
  let index = -1;
  return (frame, tick) => {
    if (index >= 0 && frame < frames[index]) index = -1;
    while (index + 1 < points.length && frames[index + 1] <= frame) index++;
    const point = points[index];
    if (!point) return undefined;
    const next = points[index + 1];
    return mapValue(next ? interpolateAutomation(point, next, tick) : point.value);
  };
}

/** Validate every audible lane once, before processing its track's inserts/fader. */
export function renderAutomation(project: AIMuseProject, track: Track): { track: TrackAutomationReaders; devices: Map<string, DeviceAutomationContext> } {
  const readers: TrackAutomationReaders = {}; const devices = new Map<string, DeviceAutomationContext>();
  let tickAt: DeviceAutomationContext['tickAt'] | undefined;
  for (const lane of Object.values(project.automationLanes)) {
    if (lane.trackId !== track.id || lane.bypassed === true || !Object.keys(lane.points).length) continue;
    const fail = (reason: string): never => { throw new UnsupportedAudioRenderError(`${track.name}: automation lane ${lane.id}: ${reason}. See aimuse_help topic rendering.`); };
    if (lane.target.kind === 'track') {
      const parameter = lane.target.parameter;
      if (readers[parameter]) fail(`multiple populated lanes target ${parameter}; keep one active lane per parameter`);
      readers[parameter] = laneReader(project, lane, fail, value => trackAutomationValue(parameter, value));
      continue;
    }
    const { deviceId, parameterId } = lane.target; const device = project.devices[deviceId];
    if (!device || device.trackId !== track.id || !track.deviceIds.includes(deviceId)) fail('device automation is not supported for a missing or differently owned insert');
    if (device.bypassed) continue;
    if (lane.target.samplerZoneId !== undefined) {
      const issue = samplerZoneAutomationIssue(project, lane);
      if (issue) fail(issue);
      if (device.degraded || device.latencySamples !== 0 || device.stateAssetId !== undefined) fail('Sampler zone gain requires an available builtin Sampler without opaque state or reported latency');
      let context = devices.get(deviceId);
      if (!context) { tickAt ??= sampleTickReader(project); context = { readers: {}, tickAt }; devices.set(deviceId, context); }
      const gains = context.zoneGains ??= new Map<string, Reader>(), zoneId = lane.target.samplerZoneId;
      if (gains.has(zoneId)) fail(`multiple populated lanes target ${device.name} zone ${zoneId} gain; keep one active lane per zone`);
      gains.set(zoneId, laneReader(project, lane, fail, value => SAMPLER_ZONE_GAIN_RANGE.min + value * (SAMPLER_ZONE_GAIN_RANGE.max - SAMPLER_ZONE_GAIN_RANGE.min)));
      continue;
    }
    const ranges = deviceAutomationRanges(device);
    if (!ranges || !Object.hasOwn(ranges, parameterId)) fail('device automation is supported only for Utility gain/width, three-band EQ gains, Saturator drive/mix, Limiter ceiling/release, Gate threshold/release, Compressor threshold/ratio/attack/release, Delay time/feedback/mix, Chorus rate/depth/mix, Reverb size/decay/mix, SoundFont gain, Sampler gain/attack/release, Drum Rack gain and Muse Synth cutoff/resonance/ADSR/waveform/oscillator 2; bypass/remove the lane or render externally');
    const parameter = parameterId as AutomatedDeviceParameter;
    const [minimum, maximum] = ranges![parameter];
    const descriptor = deviceAutomationDescriptor(device, parameter) ?? fail(`device automation: ${device.name} ${parameter} requires an automatable descriptor with finite bounds inside ${minimum}..${maximum} and a current value within those bounds`);
    let context = devices.get(deviceId);
    if (!context) { tickAt ??= sampleTickReader(project); context = { readers: {}, tickAt }; devices.set(deviceId, context); }
    if (context.readers[parameter]) fail(`multiple populated lanes target ${device.name} ${parameter}; keep one active lane per parameter`);
    const min = descriptor.min; const span = descriptor.max - min;
    context.readers[parameter] = laneReader(project, lane, fail, value => ['waveform', 'oscillator2Waveform'].includes(parameter) ? automatedSynthWaveform(min + value * span, min, descriptor.max) : min + value * span);
  }
  return { track: readers, devices };
}
