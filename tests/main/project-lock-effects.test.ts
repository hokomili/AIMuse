import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createTrack, entityBase, nowIso, type Actor, type AutomationLane, type Device, type MidiClip, type ProjectOperation, type ProjectTransaction, type Track } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import type { HumanLockRequest } from '../../src/common/contracts';

const AGENT: Actor = { id: 'lock-effects-agent', kind: 'agent', name: 'Lock effects fixture', color: '#22c55e' };

describe('human locks cover actual project effects', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService;
  let projectId: string; let trackId: string; let folder: Track; let destination: Track; let clip: MidiClip; let device: Device; let lane: AutomationLane;
  const current = () => projects.getProject(projectId)!;
  const transaction = (operations: ProjectOperation[], actor = AGENT): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('client-op'), projectId, actor, label: 'Lock effects edit', createdAt: nowIso(), operations, checkpointPolicy: 'none' });
  const lock = (request: Omit<HumanLockRequest, 'projectId'>) => { const result = projects.acquireLock({ projectId, ...request }); expect(result.acquired).toBe(true); return result.lockId!; };
  const editNote = (pitch: number): ProjectOperation => ({ kind: 'midi.note.update', clipId: clip.id, noteId: clip.noteOrder[0], changes: { pitch }, expectedRevision: current().clips[clip.id].revision });
  const pitch = () => (current().clips[clip.id] as MidiClip).notes[clip.noteOrder[0]].pitch;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-lock-effects-'));
    audio = new AudioEngineController(); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await audio.start(); await projects.initialize();
    projectId = projects.getActiveProject()!.id; trackId = current().trackOrder[0];
    folder = createTrack('folder', 'Parent', '#8b5cf6'); destination = createTrack('instrument', 'Destination', '#8b5cf6'); destination.routing.outputTrackId = current().trackOrder[1];
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 480, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    clip = { ...entityBase('clip'), kind: 'midi', trackId, name: 'Protected phrase', color: '#8b5cf6', startTick: 960, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const parameter = (id: string) => ({ id, name: id, value: 0.5, defaultValue: 0.5, min: 0, max: 1, automatable: true });
    device = { ...entityBase('device'), trackId, format: 'builtin', builtinKind: 'saturator', name: 'Protected device', bypassed: false, degraded: false, latencySamples: 0, parameters: { drive: parameter('drive'), mix: parameter('mix') } };
    const point = { ...entityBase('point'), tick: 960, value: 0.5, curve: 'linear' as const };
    lane = { ...entityBase('lane'), trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'drive' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    expect(await projects.apply(transaction([{ kind: 'track.add', track: folder }, { kind: 'track.add', track: destination }, { kind: 'track.move', trackId, parentId: folder.id, index: 0 }, { kind: 'clip.add', clip }, { kind: 'device.add', device }, { kind: 'automation.lane.add', lane }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { vi.restoreAllMocks(); for (const held of projects.snapshot().locks) projects.releaseLock(held.id); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  it.each(['add', 'move'] as const)('prioritizes a destination track lock over a stale device %s chain read', async action => {
    const captured = [...current().tracks[trackId].deviceIds]; const peer = { ...device, ...entityBase('device'), name: 'Peer effect' }; const proposed = { ...device, ...entityBase('device'), trackId, name: 'Proposed effect' };
    expect(await projects.apply(transaction([{ kind: 'device.add', device: peer }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(current()); expect(current().devices[device.id].revision).toBe(0);
    const operation: ProjectOperation = action === 'add' ? { kind: 'device.add', device: proposed, expectedDestinationOrder: captured } : { kind: 'device.move', deviceId: device.id, trackId, index: 1, expectedDestinationOrder: captured };
    const held = lock({ entityIds: [trackId] }); expect(await projects.apply(transaction([operation]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); projects.releaseLock(held);
    expect(await projects.apply(transaction([operation]), AGENT)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Device destination order changed'), conflict: { retryable: true } }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ ...operation, expectedDestinationOrder: [...current().tracks[trackId].deviceIds] }]), AGENT)).toMatchObject({ status: 'committed' }); expect(current().tracks[trackId].deviceIds).toEqual(action === 'add' ? [...before.tracks[trackId].deviceIds, proposed.id] : [peer.id, device.id]); expect(current().clips).toEqual(before.clips);
  });

  it('prioritizes a destination folder lock over a stale track creation read without installing proposed content', async () => {
    const captured = [...current().tracks[folder.id].childTrackIds]; const peer = createTrack('audio', 'Peer sibling', '#abc'); const proposed = createTrack('audio', 'Proposed sibling', '#abc'); expect(await projects.apply(transaction([{ kind: 'track.add', track: peer, parentId: folder.id }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(current()); const add: ProjectOperation = { kind: 'track.add', track: proposed, parentId: folder.id, expectedDestinationOrder: captured }; const held = lock({ entityIds: [folder.id] });
    expect(await projects.apply(transaction([add]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); projects.releaseLock(held); expect(await projects.apply(transaction([add]), AGENT)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Track destination order changed') }); expect(current()).toEqual(before); expect(current().tracks[proposed.id]).toBeUndefined(); expect(await projects.apply(transaction([{ ...add, expectedDestinationOrder: [...current().tracks[folder.id].childTrackIds] }]), AGENT)).toMatchObject({ status: 'committed' }); expect(current().tracks[folder.id].childTrackIds).toEqual([...before.tracks[folder.id].childTrackIds, proposed.id]); expect(current().clips).toEqual(before.clips);
  });

  it('prioritizes a destination folder lock over a stale track order read and accepts a fresh guarded move after release', async () => {
    const captured = [...current().tracks[folder.id].childTrackIds]; const extra = createTrack('audio', 'New sibling', '#abc');
    expect(await projects.apply(transaction([{ kind: 'track.add', track: extra, parentId: folder.id, index: 0 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const move: ProjectOperation = { kind: 'track.move', trackId: destination.id, parentId: folder.id, index: 2, expectedRevision: current().tracks[destination.id].revision, expectedDestinationOrder: captured }; const before = structuredClone(current()); const held = lock({ entityIds: [folder.id] });
    expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); projects.releaseLock(held);
    expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Track destination order changed') }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ ...move, expectedDestinationOrder: [...current().tracks[folder.id].childTrackIds] }]), AGENT)).toMatchObject({ status: 'committed' }); expect(current().tracks[folder.id].childTrackIds).toEqual([extra.id, trackId, destination.id]); expect(current().tracks[destination.id].parentId).toBe(folder.id); expect(current().clips[clip.id]).toEqual(before.clips[clip.id]);
  });

  it('protects a section entity during human gestures while allowing independent section and clip edits', async () => {
    const section = { ...entityBase('section'), name: 'Verse', color: '#f59e0b', startTick: 0, endTick: 3840 };
    const other = { ...section, ...entityBase('section'), name: 'Chorus' };
    expect(await projects.apply(transaction([{ kind: 'section.add', section }, { kind: 'section.add', section: other }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const id = lock({ entityIds: [section.id] });
    const move: ProjectOperation = { kind: 'section.update', sectionId: section.id, changes: { startTick: 960, endTick: 4800 }, expectedRevision: 0 };
    const before = structuredClone(current());
    expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'locked' });
    expect(await projects.apply(transaction([{ kind: 'section.delete', sectionId: section.id, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ kind: 'section.update', sectionId: other.id, changes: { name: 'Independent' }, expectedRevision: 0 }, editNote(62)]), AGENT)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([move], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(current().sections[section.id]).toMatchObject({ startTick: 960, endTick: 4800 }); expect(current().clips[clip.id].startTick).toBe(960);
    projects.releaseLock(id); expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'conflict' });
    expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().sections[section.id]).toMatchObject({ startTick: 0, endTick: 3840 });
  });

  it.each(['device', 'parameter'] as const)('protects destination sidechain creation/edit/deletion/retargeting under a %s lock while permitting independent devices', async scope => {
    const held = lock(scope === 'device' ? { entityIds: [device.id] } : { parameter: { deviceId: device.id, parameterId: 'mix' } });
    const route = { ...entityBase('sidechain'), sourceTrackId: destination.id, destinationDeviceId: device.id, busIndex: 0, enabled: true };
    const before = structuredClone(current()); expect(await projects.apply(transaction([{ kind: 'sidechain.upsert', route }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ kind: 'sidechain.upsert', route }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const currentRoute = current().sidechains[route.id]; const installed = structuredClone(current());
    expect(await projects.apply(transaction([{ kind: 'sidechain.upsert', route: { ...currentRoute, enabled: false }, expectedRevision: currentRoute.revision }]), AGENT)).toMatchObject({ status: 'locked' });
    expect(await projects.apply(transaction([{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: currentRoute.revision }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(installed);
    const otherDevice = { ...structuredClone(device), ...entityBase('device'), trackId: destination.id }; const otherRoute = { ...route, ...entityBase('sidechain'), destinationDeviceId: otherDevice.id };
    expect(await projects.apply(transaction([{ kind: 'device.add', device: otherDevice }, { kind: 'sidechain.upsert', route: otherRoute }]), AGENT)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([{ kind: 'sidechain.upsert', route: { ...currentRoute, destinationDeviceId: otherDevice.id }, expectedRevision: currentRoute.revision }]), AGENT)).toMatchObject({ status: 'locked' });
    expect(current().sidechains[route.id]).toEqual(currentRoute); projects.releaseLock(held);
  });

  it.each(['device', 'parameter'] as const)('protects sidechain undo and redo through the same %s content lock', async scope => {
    const route = { ...entityBase('sidechain'), sourceTrackId: destination.id, destinationDeviceId: device.id, busIndex: 0, enabled: true };
    expect(await projects.apply(transaction([{ kind: 'sidechain.upsert', route }]), AGENT)).toMatchObject({ status: 'committed' }); const held = lock(scope === 'device' ? { entityIds: [device.id] } : { parameter: { deviceId: device.id, parameterId: 'mix' } }); const before = structuredClone(current());
    expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(held); expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(current().sidechains[route.id]).toBeUndefined();
    const redoLock = lock(scope === 'device' ? { entityIds: [device.id] } : { parameter: { deviceId: device.id, parameterId: 'mix' } });
    expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current().sidechains[route.id]).toBeUndefined(); projects.releaseLock(redoLock);
    expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(current().sidechains[route.id].enabled).toBe(true);
  });

  it('protects marker positioning and deletion while permitting independent section work', async () => {
    const marker = { ...entityBase('marker'), name: 'Cue', color: '#14b8a6', tick: 240, endTick: 1200, kind: 'cue' as const };
    const section = { ...entityBase('section'), name: 'Verse', color: '#f59e0b', startTick: 0, endTick: 3840 };
    expect(await projects.apply(transaction([{ kind: 'marker.add', marker }, { kind: 'section.add', section }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const id = lock({ entityIds: [marker.id] }); const before = structuredClone(current());
    const move: ProjectOperation = { kind: 'marker.update', markerId: marker.id, changes: { tick: 480, endTick: 1440 }, expectedRevision: 0 };
    expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'locked' });
    expect(await projects.apply(transaction([{ kind: 'marker.delete', markerId: marker.id, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ kind: 'section.update', sectionId: section.id, changes: { name: 'Independent' }, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([move], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().clips).toEqual(before.clips);
    projects.releaseLock(id); expect(await projects.apply(transaction([move]), AGENT)).toMatchObject({ status: 'conflict' });
    expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().markers[marker.id]).toMatchObject({ tick: 240, endTick: 1200, kind: 'cue' });
  });

  for (const target of ['clip', 'note', 'device', 'lane', 'point', 'parameter', 'range'] as const) it(`rejects a parent cascade over a protected ${target} before checkpoint or audio side effects`, async () => {
    lock(target === 'parameter' ? { parameter: { deviceId: device.id, parameterId: 'drive' } } : target === 'range' ? { range: { trackId, startTick: 1000, endTick: 1500 } } : { entityIds: [target === 'clip' ? clip.id : target === 'note' ? clip.noteOrder[0] : target === 'device' ? device.id : target === 'point' ? lane.pointOrder[0] : lane.id] });
    const before = current(); const prepare = vi.spyOn(audio, 'prepareProject');
    const tx = transaction([{ kind: 'track.delete', trackId: folder.id, cascade: true, expectedRevision: current().tracks[folder.id].revision }]); tx.checkpointPolicy = 'auto';
    expect(await projects.apply(tx, AGENT)).toMatchObject({ status: 'locked', conflict: { retryable: true } });
    expect(current()).toEqual(before); expect(prepare).not.toHaveBeenCalled();
  });

  it.each(['parameter', 'lane'] as const)('rejects deleting a device with a protected %s', async target => {
    lock(target === 'parameter' ? { parameter: { deviceId: device.id, parameterId: 'drive' } } : { entityIds: [lane.id] });
    const before = current(); expect(await projects.apply(transaction([{ kind: 'device.delete', deviceId: device.id, expectedRevision: device.revision }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
  });

  it.each(['device', 'parameter'] as const)('protects related automation contents through a %s lock, including stale revisions', async target => {
    const held = lock(target === 'device' ? { entityIds: [device.id] } : { parameter: { deviceId: device.id, parameterId: 'drive' } });
    const point = lane.points[lane.pointOrder[0]]; const added = { ...lane, ...entityBase('lane') };
    const operations: ProjectOperation[] = [
      { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: 0 },
      { kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: 0 },
      { kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: 0 },
      { kind: 'automation.lane.update', laneId: lane.id, changes: { target: { kind: 'device', deviceId: device.id, parameterId: 'mix' } }, expectedRevision: 0 },
      { kind: 'automation.lane.delete', laneId: lane.id, expectedRevision: 0 },
      { kind: 'automation.lane.add', lane: added },
    ];
    const before = structuredClone(current());
    for (const operation of operations) { expect(await projects.apply(transaction([operation]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); }
    const stale: ProjectOperation = { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: 1 };
    expect(await projects.apply(transaction([stale]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(held); expect(await projects.apply(transaction([stale]), AGENT)).toMatchObject({ status: 'conflict' });
    expect(await projects.apply(transaction([operations[0]]), AGENT)).toMatchObject({ status: 'committed' });
  });

  it('protects retargeting into a held parameter while permitting other automation and human edits', async () => {
    const point = { ...entityBase('point'), tick: 0, value: 0.25, curve: 'linear' as const }; const other: AutomationLane = { ...lane, ...entityBase('lane'), target: { kind: 'device', deviceId: device.id, parameterId: 'mix' }, points: { [point.id]: point }, pointOrder: [point.id] };
    expect(await projects.apply(transaction([{ kind: 'automation.lane.add', lane: other }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    lock({ parameter: { deviceId: device.id, parameterId: 'drive' } });
    expect(await projects.apply(transaction([{ kind: 'automation.point.upsert', laneId: other.id, point: { ...point, value: 0.75 }, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'committed' });
    const before = structuredClone(current());
    expect(await projects.apply(transaction([{ kind: 'automation.lane.update', laneId: other.id, changes: { target: { kind: 'device', deviceId: device.id, parameterId: 'drive' } }, expectedRevision: current().automationLanes[other.id].revision }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    expect(await projects.apply(transaction([{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: 0 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });

  it.each(['device', 'parameter'] as const)('keeps automation undo/redo retryable under a %s lock', async target => {
    const point = lane.points[lane.pointOrder[0]];
    expect(await projects.apply(transaction([{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'committed' });
    const request = target === 'device' ? { entityIds: [device.id] } : { parameter: { deviceId: device.id, parameterId: 'drive' } };
    let held = lock(request); let before = structuredClone(current());
    expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(held); expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(current().automationLanes[lane.id].points[point.id].value).toBe(point.value);
    held = lock(request); before = structuredClone(current()); expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(held); expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(current().automationLanes[lane.id].points[point.id].value).toBe(0.75);
  });

  it('allows isolated automation branch edits but protects merge and checkpoint restoration', async () => {
    const branch = await projects.createBranch(projectId, 'Automated variation', AGENT); const point = lane.points[lane.pointOrder[0]];
    expect(await projects.applyBranch(branch.variantId, transaction([{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: 0 }]), AGENT)).toMatchObject({ status: 'committed' });
    let held = lock({ parameter: { deviceId: device.id, parameterId: 'drive' } }); const before = structuredClone(current());
    expect(await projects.mergeBranch(branch.variantId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); projects.releaseLock(held);
    const checkpoint = await projects.createCheckpoint(projectId, 'Before automated variation', HUMAN_ACTOR); expect(await projects.mergeBranch(branch.variantId, AGENT)).toMatchObject({ status: 'committed' });
    held = lock({ entityIds: [device.id] }); const changed = structuredClone(current()); expect(await projects.restoreCheckpoint(projectId, checkpoint.checkpointId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(changed); projects.releaseLock(held);
    expect(await projects.restoreCheckpoint(projectId, checkpoint.checkpointId, AGENT)).toMatchObject({ status: 'committed' }); expect(current().automationLanes[lane.id].points[point.id].value).toBe(point.value);
  });

  it('protects a dragged track automation lane through grace while unrelated edits remain available', async () => {
    const point = { ...entityBase('point'), tick: 960, value: 0.5, curve: 'linear' as const };
    const volume: AutomationLane = { ...entityBase('lane'), trackId, target: { kind: 'track', parameter: 'gainDb' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    const otherPoint = { ...point, ...entityBase('point') };
    const pan: AutomationLane = { ...volume, ...entityBase('lane'), target: { kind: 'track', parameter: 'pan' }, points: { [otherPoint.id]: otherPoint }, pointOrder: [otherPoint.id] };
    expect(await projects.apply(transaction([{ kind: 'automation.lane.add', lane: volume }, { kind: 'automation.lane.add', lane: pan }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const id = lock({ entityIds: [volume.id] });
    for (const operation of [
      { kind: 'automation.point.upsert', laneId: volume.id, point: { ...point, value: 0.75 }, expectedRevision: 0 },
      { kind: 'automation.point.delete', laneId: volume.id, pointId: point.id, expectedRevision: 0 },
      { kind: 'automation.lane.update', laneId: volume.id, changes: { visible: false }, expectedRevision: 0 },
      { kind: 'automation.lane.delete', laneId: volume.id, expectedRevision: 0 },
      { kind: 'track.delete', trackId, cascade: true },
    ] satisfies ProjectOperation[]) {
      const before = current(); expect(await projects.apply(transaction([operation]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    }
    expect(await projects.apply(transaction([{ kind: 'automation.point.upsert', laneId: pan.id, point: { ...otherPoint, value: 0.25 }, expectedRevision: 0 }, editNote(65)]), AGENT)).toMatchObject({ status: 'committed' });
    const humanEdit: ProjectOperation = { kind: 'automation.point.upsert', laneId: volume.id, point: { ...point, tick: 1200 }, expectedRevision: 0 };
    expect(await projects.apply(transaction([humanEdit], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(projects.holdLock(id)).toMatchObject({ held: true });
    const next: ProjectOperation = { ...humanEdit, point: { ...point, tick: 1440 }, expectedRevision: current().automationLanes[volume.id].revision };
    expect(await projects.apply(transaction([next]), AGENT)).toMatchObject({ status: 'locked' });
    expect(current().automationLanes[volume.id].points[point.id].tick).toBe(1200);
    projects.releaseLock(id); expect(await projects.apply(transaction([next]), AGENT)).toMatchObject({ status: 'committed' });
    expect(current().automationLanes[volume.id].points[point.id].tick).toBe(1440);
  });

  it.each(['add', 'move-in', 'move-out', 'extend'] as const)('protects the affected range for clip %s', async action => {
    const targetTrack = action === 'move-in' ? destination.id : trackId;
    const rangeStart = action === 'extend' ? 2000 : 1000;
    lock({ range: { trackId: targetTrack, startTick: rangeStart, endTick: rangeStart + 200 } });
    let operation: ProjectOperation;
    if (action === 'add') operation = { kind: 'clip.add', clip: { ...clip, ...entityBase('clip'), startTick: 1050 } };
    else if (action === 'extend') operation = { kind: 'clip.update', clipId: clip.id, changes: { durationTicks: 1920 }, expectedRevision: clip.revision };
    else operation = { kind: 'clip.move', clipId: clip.id, trackId: destination.id, startTick: action === 'move-out' ? 4000 : 960, expectedRevision: clip.revision };
    const before = current(); expect(await projects.apply(transaction([operation]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
  });

  it('allows a cross-track move whose old and new ranges both avoid the lock', async () => {
    lock({ range: { trackId, startTick: 4000, endTick: 5000 } });
    expect(await projects.apply(transaction([{ kind: 'clip.move', clipId: clip.id, trackId: destination.id, startTick: 4000, expectedRevision: clip.revision }]), AGENT)).toMatchObject({ status: 'committed' });
    expect(current().clips[clip.id]).toMatchObject({ trackId: destination.id, startTick: 4000 });
  });
  it('protects an empty track that owns a locked time range', async () => {
    lock({ range: { trackId: destination.id, startTick: 10_000, endTick: 11_000 } }); const before = current();
    expect(await projects.apply(transaction([{ kind: 'track.delete', trackId: destination.id, cascade: true }]), AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
  });
  for (const target of ['range', 'child', 'parameter'] as const) it(`keeps ${target} lock priority over a stale revision and restores revision conflict after release`, async () => {
    let operation: ProjectOperation; let request: Omit<HumanLockRequest, 'projectId'>;
    if (target === 'range') {
      expect(await projects.apply(transaction([editNote(62)], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      operation = { kind: 'clip.move', clipId: clip.id, trackId, startTick: 1200, expectedRevision: 0 }; request = { range: { trackId, startTick: 1000, endTick: 1500 } };
    } else if (target === 'child') {
      expect(await projects.apply(transaction([{ kind: 'track.update', trackId: folder.id, changes: { name: 'Renamed parent' }, expectedRevision: 0 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      operation = { kind: 'track.delete', trackId: folder.id, cascade: true, expectedRevision: 0 }; request = { entityIds: [clip.id] };
    } else {
      expect(await projects.apply(transaction([{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'mix', value: 0.25, expectedRevision: 0 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      operation = { kind: 'device.delete', deviceId: device.id, expectedRevision: 0 }; request = { parameter: { deviceId: device.id, parameterId: 'drive' } };
    }
    const id = lock(request); const before = current(); const tx = transaction([operation]);
    expect(await projects.apply(tx, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.apply(tx, AGENT)).toMatchObject({ status: 'conflict', conflict: { expectedRevision: 0, actualRevision: 1 } }); expect(current()).toEqual(before);
  });

  it('preserves rejected undo and redo entries for retry after release', async () => {
    expect(await projects.apply(transaction([editNote(62)]), AGENT)).toMatchObject({ status: 'committed' });
    let id = lock({ entityIds: [clip.id] }); let before = current();
    expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(60);
    id = lock({ entityIds: [clip.id] }); before = current();
    expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.redo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(62);
  });

  it('protects checkpoint restoration and its later snapshot-history undo', async () => {
    const checkpoint = await projects.createCheckpoint(projectId, 'Protected baseline', HUMAN_ACTOR);
    expect(await projects.apply(transaction([editNote(62)]), AGENT)).toMatchObject({ status: 'committed' });
    let id = lock({ entityIds: [clip.id] }); let before = current();
    expect(await projects.restoreCheckpoint(projectId, checkpoint.checkpointId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.restoreCheckpoint(projectId, checkpoint.checkpointId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(60);
    id = lock({ entityIds: [clip.id] }); before = current();
    expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(62);
  });

  it('allows isolated branch edits but protects their merge into a locked clip', async () => {
    const branch = await projects.createBranch(projectId, 'Alternative notes', AGENT); const id = lock({ entityIds: [clip.id] });
    expect(await projects.applyBranch(branch.variantId, transaction([editNote(65)]), AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(60);
    const before = current(); expect(await projects.mergeBranch(branch.variantId, AGENT)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before);
    projects.releaseLock(id); expect(await projects.mergeBranch(branch.variantId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(65);
  });

  it('allows an unrelated branch merge and a different parameter while preserving the protected values', async () => {
    const branch = await projects.createBranch(projectId, 'Unrelated mixer', AGENT);
    expect(await projects.applyBranch(branch.variantId, transaction([{ kind: 'track.update', trackId: destination.id, changes: { gainDb: -3 }, expectedRevision: destination.revision }]), AGENT)).toMatchObject({ status: 'committed' });
    lock({ entityIds: [clip.id] }); lock({ parameter: { deviceId: device.id, parameterId: 'drive' } });
    expect(await projects.mergeBranch(branch.variantId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(60);
    expect(await projects.apply(transaction([{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'mix', value: 0.25, expectedRevision: current().devices[device.id].revision }]), AGENT)).toMatchObject({ status: 'committed' });
    expect(current().devices[device.id].parameters.drive.value).toBe(0.5);
  });

  it('retains human priority for an explicitly requested parent cascade', async () => {
    lock({ entityIds: [clip.id] });
    expect(await projects.apply(transaction([{ kind: 'track.delete', trackId: folder.id, cascade: true }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(current().clips[clip.id]).toBeUndefined();
  });

  it('keeps protected human clip nudges and deletion undoable with their musical contents', async () => {
    const before = structuredClone(current().clips[clip.id]); const id = lock({ entityIds: [clip.id], range: { trackId, startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks } });
    expect(await projects.apply(transaction([{ kind: 'clip.move', clipId: clip.id, trackId, startTick: 1280, expectedRevision: 0 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([{ kind: 'clip.delete', clipId: clip.id, expectedRevision: 1 }], HUMAN_ACTOR), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(current().clips[clip.id]).toBeUndefined(); expect(current().tracks[trackId].clipIds).not.toContain(clip.id);
    expect(projects.holdLock(id)).toMatchObject({ held: true });
    expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(current().clips[clip.id]).toMatchObject({ startTick: 1280, durationTicks: before.durationTicks, notes: (before as MidiClip).notes, noteOrder: (before as MidiClip).noteOrder });
    expect(current().tracks[trackId].clipIds).toContain(clip.id);
    expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().clips[clip.id].startTick).toBe(before.startTick);
    expect(await projects.redo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().clips[clip.id].startTick).toBe(1280);
    expect(await projects.redo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(current().clips[clip.id]).toBeUndefined();
  });

  for (const path of ['direct', 'undo', 'restore', 'merge'] as const) it(`honors a lock acquired while ${path} audio preparation is pending`, async () => {
    let run: () => ReturnType<ProjectService['apply']>;
    if (path === 'direct') { const tx = transaction([{ kind: 'track.delete', trackId: folder.id, cascade: true }]); run = () => projects.apply(tx, AGENT); }
    else if (path === 'undo') { expect(await projects.apply(transaction([editNote(62)]), AGENT)).toMatchObject({ status: 'committed' }); run = () => projects.undo(projectId, AGENT); }
    else if (path === 'restore') {
      const checkpoint = await projects.createCheckpoint(projectId, 'Before late lock', HUMAN_ACTOR);
      expect(await projects.apply(transaction([editNote(62)]), AGENT)).toMatchObject({ status: 'committed' }); run = () => projects.restoreCheckpoint(projectId, checkpoint.checkpointId, AGENT);
    } else {
      const branch = await projects.createBranch(projectId, 'Before late lock', AGENT);
      expect(await projects.applyBranch(branch.variantId, transaction([editNote(65)]), AGENT)).toMatchObject({ status: 'committed' }); run = () => projects.mergeBranch(branch.variantId, AGENT);
    }
    const before = current(); const prepare = audio.prepareProject.bind(audio);
    let reached!: () => void; const preparing = new Promise<void>(resolve => { reached = resolve; });
    let resume!: () => void; const paused = new Promise<void>(resolve => { resume = resolve; });
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async next => { const result = await prepare(next); reached(); await paused; return result; });
    const abort = vi.spyOn(audio, 'abortPreparedProject');
    const journalTransaction = vi.spyOn(RecoveryJournal.prototype, 'appendTransaction'); const journalSnapshot = vi.spyOn(RecoveryJournal.prototype, 'appendSnapshot');
    const pending = run(); await preparing; const id = lock({ entityIds: [clip.id] }); resume();
    expect(await pending).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); expect(abort).toHaveBeenCalledOnce();
    expect(journalTransaction).not.toHaveBeenCalled(); expect(journalSnapshot).not.toHaveBeenCalled();
    projects.releaseLock(id); expect(await run()).toMatchObject({ status: 'committed' });
  });

  it('reports an already registered safety checkpoint if a lock arrives during checkpoint preparation', async () => {
    const before = current(); const prepare = audio.prepareProject.bind(audio);
    let reached!: () => void; const preparing = new Promise<void>(resolve => { reached = resolve; });
    let resume!: () => void; const paused = new Promise<void>(resolve => { resume = resolve; });
    const prepareSpy = vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async next => { const result = await prepare(next); reached(); await paused; return result; });
    const tx = transaction([{ kind: 'track.delete', trackId: folder.id, cascade: true }]); tx.checkpointPolicy = 'required';
    const pending = projects.apply(tx, AGENT); await preparing; lock({ entityIds: [clip.id] }); resume();
    const result = await pending; expect(result).toMatchObject({ status: 'locked', checkpointId: expect.any(String) });
    expect(current().clips).toEqual(before.clips); expect(current().tracks).toEqual(before.tracks);
    expect(Object.keys(current().checkpoints)).toEqual([result.checkpointId]); expect(current().checkpoints[result.checkpointId!].automatic).toBe(true);
    expect(prepareSpy).toHaveBeenCalledOnce();
  });

  it('does not retract a transaction after its durable journal append has started', async () => {
    const append = RecoveryJournal.prototype.appendTransaction;
    let reached!: () => void; const journaling = new Promise<void>(resolve => { reached = resolve; });
    let resume!: () => void; const paused = new Promise<void>(resolve => { resume = resolve; });
    vi.spyOn(RecoveryJournal.prototype, 'appendTransaction').mockImplementationOnce(async function (this: RecoveryJournal, ...args) { reached(); await paused; return append.apply(this, args); });
    const pending = projects.apply(transaction([editNote(62)]), AGENT); await journaling; const id = lock({ entityIds: [clip.id] }); resume();
    expect(await pending).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(62);
    expect(await projects.apply(transaction([editNote(65)]), AGENT)).toMatchObject({ status: 'locked' }); expect(pitch()).toBe(62);
    projects.releaseLock(id); expect(await projects.undo(projectId, AGENT)).toMatchObject({ status: 'committed' }); expect(pitch()).toBe(60);
  });
});
