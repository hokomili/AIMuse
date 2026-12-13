import { builtinDeviceDefaults } from '../common/builtin-device-defaults';
import { interpolateAutomation, normalizeTrackAutomationValue, orderedAutomationPoints } from '../../packages/core/src/automation';
import { ticksToSeconds } from '../../packages/core/src/time';
import { createMeterMap } from '../../packages/core/src/meter';
import type {
  Actor,
  AIMuseProject,
  AutomationLane,
  BuiltinDeviceKind,
  Clip,
  Device,
  EntityBase,
  MidiClip,
  MidiNote,
  ProjectOperation,
  ProjectTransaction,
  Track,
  TrackKind,
} from '@aimuse/core';

/** Derived edits retain the snapshot revision captured when editing began. */
export interface UiEditOptions { preserveRevisions?: boolean }

export const HUMAN: Actor = { id: 'human-local', kind: 'human', name: 'You', color: '#a78bfa' };
export const TRACK_COLORS = ['#8b5cf6', '#18b6a4', '#ef6f91', '#f59e0b', '#4f8cff', '#c084fc', '#66c27c'];
export const SNAP_OPTIONS = [[960, '1/4'], [480, '1/8'], [320, '1/8 triplet'], [240, '1/16'], [160, '1/16 triplet'], [120, '1/32'], [80, '1/32 triplet'], [60, '1/64'], [1, 'Off (1 tick)']] as const;

export function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function entity(prefix: string): EntityBase {
  const timestamp = new Date().toISOString();
  return { id: id(prefix), revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN.id, updatedBy: HUMAN.id };
}

export function transaction(project: AIMuseProject, label: string, operations: ProjectOperation[], checkpointPolicy: ProjectTransaction['checkpointPolicy'] = 'none'): ProjectTransaction {
  return {
    id: id('tx'),
    clientOperationId: id('gesture'),
    projectId: project.id,
    actor: HUMAN,
    label,
    createdAt: new Date().toISOString(),
    operations,
    checkpointPolicy,
  };
}

export function makeTrack(project: AIMuseProject, kind: TrackKind, name?: string): Track {
  const master = Object.values(project.tracks).find((track) => track.kind === 'master');
  const names: Record<TrackKind, string> = { audio: 'Audio', instrument: 'Instrument', midi: 'External MIDI', folder: 'Group', aux: 'Return', master: 'Master' };
  return {
    ...entity('track'), kind, name: name ?? names[kind],
    color: TRACK_COLORS[project.trackOrder.length % TRACK_COLORS.length],
    clipIds: [], deviceIds: [], automationLaneIds: [], childTrackIds: [],
    gainDb: 0, pan: 0, mute: false, solo: false, armed: false, frozen: false, collapsed: false,
    routing: { outputTrackId: kind === 'master' ? undefined : master?.id, monitor: 'auto' },
  };
}

export function makeMidiClip(trackId: string, startTick: number, name = 'New idea'): MidiClip {
  const length = 4 * 4 * 960;
  return {
    ...entity('clip'), kind: 'midi', trackId, name, color: '#8b5cf6', startTick, durationTicks: length,
    muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' },
    loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [],
  };
}

/** The repeat period is authored separately from the clip's arrangement length. */
export function clipLoopChanges(clip: Clip, enabled: boolean): Pick<Clip, 'loopEnabled' | 'loopLengthTicks'> {
  return { loopEnabled: enabled, ...(enabled ? { loopLengthTicks: clip.loopLengthTicks ?? clip.durationTicks } : {}) };
}

export function makeNote(startTick: number, pitch: number, durationTicks = 480, velocity = 0.8): MidiNote {
  return {
    ...entity('note'), startTick, durationTicks, pitch: Math.max(0, Math.min(127, pitch)),
    velocity, releaseVelocity: 0.5, channel: 0, probability: 1,
  };
}

export function makeTrackVolumeAutomation(project: AIMuseProject, trackId: string): AutomationLane {
  return makeTrackAutomation(project, trackId, 'gainDb');
}

export function makeTrackAutomation(project: AIMuseProject, trackId: string, parameter: 'gainDb' | 'pan'): AutomationLane {
  const track = project.tracks[trackId];
  const value = Math.max(0, Math.min(1, normalizeTrackAutomationValue(parameter, track?.[parameter] ?? 0)));
  const point = { ...entity('automation-point'), tick: 0, value, curve: 'linear' as const };
  return {
    ...entity('automation-lane'),
    trackId,
    target: { kind: 'track', parameter },
    points: { [point.id]: point },
    pointOrder: [point.id],
    armed: false,
    visible: true,
  };
}

export function automationPolyline(lane: AutomationLane, endTick: number, width: number, height: number): string {
  const points = orderedAutomationPoints(lane);
  const plot: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]; const next = points[i + 1];
    plot.push([point.tick, point.value]);
    if (!next) plot.push([Math.max(endTick, point.tick), point.value]);
    else if (point.curve === 'hold') plot.push([next.tick, point.value]);
    else if (point.curve === 'bezier' && next.tick > point.tick) for (let step = 1; step < 24; step++) {
      const tick = point.tick + (next.tick - point.tick) * step / 24;
      plot.push([tick, interpolateAutomation(point, next, tick)]);
    }
  }
  return plot.map(([tick, value]) => `${tick / endTick * width},${(1 - value) * height}`).join(' ');
}

function expectedRevision(project: AIMuseProject, operation: ProjectOperation): number | undefined {
  switch (operation.kind) {
    case 'tempo.upsert': return project.tempoEvents[operation.event.id]?.revision;
    case 'tempo.delete': return project.tempoEvents[operation.eventId]?.revision;
    case 'meter.upsert': return project.timeSignatureEvents[operation.event.id]?.revision;
    case 'meter.delete': return project.timeSignatureEvents[operation.eventId]?.revision;
    case 'marker.update': case 'marker.delete': return project.markers[operation.markerId]?.revision;
    case 'section.update': case 'section.delete': return project.sections[operation.sectionId]?.revision;
    case 'track.update': case 'track.move': case 'track.delete': return project.tracks[operation.trackId]?.revision;
    case 'clip.update': case 'clip.move': case 'clip.trim': case 'clip.split': case 'clip.delete': return project.clips[operation.clipId]?.revision;
    case 'take-lane.update': case 'take-lane.delete': return project.takeLanes[operation.laneId]?.revision;
    case 'comp-segment.upsert': return project.compSegments[operation.segment.id]?.revision;
    case 'comp-segment.delete': return project.compSegments[operation.segmentId]?.revision;
    case 'midi.note.add': case 'midi.note.update': case 'midi.note.delete':
    case 'midi.control.add': case 'midi.control.update': case 'midi.control.delete':
    case 'midi.pitch-bend.add': case 'midi.pitch-bend.update': case 'midi.pitch-bend.delete':
    case 'midi.semantic': return project.clips[operation.clipId]?.revision;
    case 'automation.lane.update': case 'automation.lane.delete':
    case 'automation.point.upsert': case 'automation.point.delete': return project.automationLanes[operation.laneId]?.revision;
    case 'device.update': case 'device.move': case 'device.parameter.set': case 'device.delete': return project.devices[operation.deviceId]?.revision;
    case 'send.upsert': return project.sends[operation.send.id]?.revision;
    case 'send.delete': return project.sends[operation.sendId]?.revision;
    case 'sidechain.upsert': return project.sidechains[operation.route.id]?.revision;
    case 'sidechain.delete': return project.sidechains[operation.routeId]?.revision;
    case 'asset.cue.update': case 'asset.delete': return project.assets[operation.assetId]?.revision;
    case 'sfx-deliverable.update': case 'sfx-deliverable.delete': return project.sfxDeliverables[operation.deliverableId]?.revision;
    case 'checkpoint.delete': return project.checkpoints[operation.checkpointId]?.revision;
    case 'variant.update': return project.variants[operation.variantId]?.revision;
    default: return undefined;
  }
}

/**
 * UI gestures are created from the last rendered snapshot, but multiple local
 * gestures can be waiting behind one another while agents also commit. Rebase
 * only the optimistic entity revision guards onto a freshly observed project;
 * the actual operation payload and idempotency identity remain unchanged.
 */
export function rebaseUiTransaction(edit: ProjectTransaction, project: AIMuseProject): ProjectTransaction {
  if (edit.projectId !== project.id) return edit;
  return {
    ...edit,
    operations: edit.operations.map((operation) => {
      if (!('expectedRevision' in operation) || operation.expectedRevision === undefined) return operation;
      const revision = expectedRevision(project, operation);
      return revision === undefined ? operation : { ...operation, expectedRevision: revision } as ProjectOperation;
    }),
  };
}

export function makeBuiltinDevice(trackId: string, kind: BuiltinDeviceKind): Device {
  return { ...entity('device'), trackId, ...builtinDeviceDefaults(kind) };
}

export function barBeat(tick: number, projectOrPpq?: AIMuseProject | number): string {
  if (projectOrPpq && typeof projectOrPpq === 'object') {
    const position = createMeterMap(projectOrPpq).positionAtTick(tick);
    return `${position.bar}.${position.beat}.${position.tickInBeat}`;
  }
  const ppq = projectOrPpq ?? 960; const beat = Math.max(0, tick) / ppq;
  return `${Math.floor(beat / 4) + 1}.${Math.floor(beat % 4) + 1}.${Math.floor((beat % 1) * ppq)}`;
}

export function formatTime(tick: number, project?: AIMuseProject): string {
  const hundredths = Math.round((project ? ticksToSeconds(project, tick) : 0) * 100);
  const minutes = Math.floor(hundredths / 6000);
  const rest = hundredths % 6000 / 100;
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
}

export function timelineTickFromPointer(clientX: number, rulerLeft: number, ticksPerPixel: number): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(rulerLeft) || !Number.isFinite(ticksPerPixel) || ticksPerPixel <= 0) return 0;
  return Math.max(0, Math.round((clientX - rulerLeft) * ticksPerPixel));
}

export function db(value: number): string {
  return value === -Infinity ? '-∞' : `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
}
