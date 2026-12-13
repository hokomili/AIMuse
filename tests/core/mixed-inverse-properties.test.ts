import { applyPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import {
  applyHistoryPatches, applyProjectTransaction, createId, createProject, createTrack, entityBase,
  HUMAN_ACTOR, nowIso, validateProjectIntegrity,
  type Actor, type AIMuseProject, type AutomationLane, type Device, type MidiClip, type ProjectOperation, type Track,
} from '@aimuse/core';

const AGENT: Actor = { id: 'mixed-inverse-agent', kind: 'agent', name: 'Mixed inverse agent', color: '#22d3ee' };
const SEEDS = Array.from({ length: 16 }, (_, index) => index + 1);
const STEPS = 40;
const visited = new Set<ProjectOperation['kind']>();

function random(seed: number) {
  let state = seed;
  const int = (limit: number) => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % limit; };
  return { int, pick: <T,>(values: T[]): T | undefined => values.length ? values[int(values.length)] : undefined };
}

function apply(project: AIMuseProject, operations: ProjectOperation[], actor: Actor, label: string) {
  return applyProjectTransaction(project, {
    id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor,
    label, createdAt: nowIso(), operations,
  }, { authenticatedActor: actor });
}

// History intentionally advances these observed update fields and appends activity.
// Creation identity, order, content, routing and every nested musical value remain compared.
function content(project: AIMuseProject): unknown {
  return JSON.parse(JSON.stringify(project, (key, value) => ['revision', 'updatedAt', 'updatedBy', 'activity', 'dirty'].includes(key) ? undefined : value));
}

function utility(trackId: string): Device {
  return { ...entityBase('utility'), trackId, format: 'builtin', builtinKind: 'utility', name: 'Property Utility',
    bypassed: false, degraded: false, latencySamples: 0,
    parameters: { gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 24, unit: 'dB', automatable: true } } };
}

function phrase(trackId: string): MidiClip {
  const note = { ...entityBase('note'), startTick: 120, durationTicks: 360, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  return { ...entityBase('clip'), kind: 'midi', trackId, name: 'Property phrase', color: '#8b5cf6', startTick: 0, durationTicks: 3840,
    muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false,
    notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
}

function lane(device: Device): AutomationLane {
  const point = { ...entityBase('point'), tick: 480, value: 0.5, curve: 'linear' as const };
  return { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' },
    points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
}

function fixture() {
  let project = createProject('song', 'Mixed inverse properties');
  const folder = createTrack('folder', 'Folder', '#8b5cf6'); const nested = createTrack('folder', 'Nested', '#8b5cf6');
  const child = createTrack('instrument', 'Child', '#8b5cf6'); const peer = createTrack('instrument', 'Peer', '#22d3ee');
  const aux = createTrack('aux', 'Return', '#22d3ee'); const master = project.trackOrder[1];
  child.routing.outputTrackId = master; peer.routing.outputTrackId = master; aux.routing.outputTrackId = master;
  project = apply(project, [{ kind: 'track.add', track: folder }, { kind: 'track.add', track: nested, parentId: folder.id },
    { kind: 'track.add', track: child, parentId: nested.id }, { kind: 'track.add', track: peer }, { kind: 'track.add', track: aux }], HUMAN_ACTOR, 'Seed relationships').project;
  for (const track of Object.values(project.tracks).filter(track => track.kind === 'instrument')) {
    const device = utility(track.id);
    project = apply(project, [{ kind: 'device.add', device }, { kind: 'clip.add', clip: phrase(track.id) },
      { kind: 'automation.lane.add', lane: lane(device) },
      { kind: 'send.upsert', send: { ...entityBase('send'), sourceTrackId: track.id, destinationTrackId: aux.id, gainDb: -6, preFader: false, enabled: true } }], AGENT, 'Seed musical relationships').project;
  }
  return project;
}

function operations(project: AIMuseProject, rng: ReturnType<typeof random>, step: number): ProjectOperation[] {
  const tracks = Object.values(project.tracks); const editable = tracks.filter(track => track.kind !== 'master');
  const playable = tracks.filter(track => !['folder', 'midi'].includes(track.kind));
  const instruments = tracks.filter(track => track.kind === 'instrument'); const folders = tracks.filter(track => track.kind === 'folder');
  const clips = Object.values(project.clips).filter((clip): clip is MidiClip => clip.kind === 'midi');
  const devices = Object.values(project.devices); const lanes = Object.values(project.automationLanes);
  const addTrack = (): ProjectOperation[] => {
    const kind = rng.pick(['instrument', 'audio', 'aux', 'folder'] as Array<'instrument' | 'audio' | 'aux' | 'folder'>)!;
    const track = createTrack(kind, 'Generated track ' + step, '#8b5cf6');
    if (kind !== 'folder') track.routing.outputTrackId = tracks.find(track => track.kind === 'master')!.id;
    const parent = rng.int(2) ? rng.pick(folders) : undefined; const order = parent?.childTrackIds ?? project.trackOrder;
    return [{ kind: 'track.add', track, parentId: parent?.id, index: rng.int(order.length + 1), expectedDestinationOrder: [...order] }];
  };
  const track = rng.pick(editable); const device = rng.pick(devices); const clip = rng.pick(clips); const automation = rng.pick(lanes);
  switch (rng.int(18)) {
    case 0: return addTrack();
    case 1: if (track) return [{ kind: 'track.update', trackId: track.id, expectedRevision: track.revision, changes: { gainDb: rng.int(31) - 24, pan: (rng.int(201) - 100) / 100, mute: !!rng.int(2), name: 'Edited track ' + step } }]; break;
    case 2: if (track) {
      const legal = folders.filter(parent => {
        let ancestor: Track | undefined = parent;
        while (ancestor) { if (ancestor.id === track.id) return false; ancestor = ancestor.parentId ? project.tracks[ancestor.parentId] : undefined; }
        return true;
      });
      const parent = rng.int(2) ? rng.pick(legal) : undefined; const order = parent?.childTrackIds ?? project.trackOrder;
      return [{ kind: 'track.move', trackId: track.id, parentId: parent?.id, index: rng.int(order.length + 1), expectedRevision: track.revision, expectedDestinationOrder: [...order] }];
    } break;
    case 3: if (track) return [{ kind: 'track.delete', trackId: track.id, cascade: true, expectedRevision: track.revision }]; break;
    case 4: { const target = rng.pick(instruments); if (target) return [{ kind: 'clip.add', clip: phrase(target.id), index: rng.int(target.clipIds.length + 1) }]; break; }
    case 5: if (clip) return [{ kind: 'midi.note.add', clipId: clip.id, expectedRevision: clip.revision, note: { ...entityBase('note'), startTick: rng.int(24) * 120, durationTicks: (rng.int(4) + 1) * 120, pitch: rng.int(48) + 36, velocity: (rng.int(100) + 1) / 100, releaseVelocity: 0.5, channel: rng.int(16), probability: 1 } }]; break;
    case 6: if (clip && clip.noteOrder.length) { const id = rng.pick(clip.noteOrder)!; return [{ kind: 'midi.note.update', clipId: clip.id, noteId: id, expectedRevision: clip.revision, changes: { pitch: rng.int(48) + 36, velocity: (rng.int(100) + 1) / 100 } }]; } break;
    case 7: if (clip) { const target = rng.pick(instruments); if (target) return [{ kind: 'clip.move', clipId: clip.id, trackId: target.id, startTick: rng.int(32) * 120, index: rng.int(target.clipIds.length + 1), expectedRevision: clip.revision }]; } break;
    case 8: { const target = rng.pick(playable); if (target) return [{ kind: 'device.add', device: utility(target.id), index: rng.int(target.deviceIds.length + 1), expectedDestinationOrder: [...target.deviceIds] }]; break; }
    case 9: if (device) {
      const target = rng.pick(playable)!; const related = lanes.filter(lane => lane.target.kind === 'device' && lane.target.deviceId === device.id);
      return [...related.map(lane => ({ kind: 'automation.lane.delete' as const, laneId: lane.id, expectedRevision: lane.revision })),
        { kind: 'device.move', deviceId: device.id, trackId: target.id, index: rng.int(target.deviceIds.length + 1), expectedRevision: device.revision, expectedDestinationOrder: [...target.deviceIds] },
        ...related.map(lane => ({ kind: 'automation.lane.add' as const, lane: { ...structuredClone(lane), trackId: target.id } }))];
    } break;
    case 10: if (device) return [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: rng.int(49) - 36, expectedRevision: device.revision }]; break;
    case 11: if (device) return [{ kind: 'automation.lane.add', lane: lane(device), expectedDeviceRevision: device.revision }]; break;
    case 12: if (automation) return [{ kind: 'automation.point.upsert', laneId: automation.id, expectedRevision: automation.revision, point: { ...entityBase('point'), tick: rng.int(32) * 120, value: rng.int(101) / 100, curve: rng.pick(['hold', 'linear', 'bezier'] as Array<'hold' | 'linear' | 'bezier'>)! } }]; break;
    case 13: { const source = rng.pick(instruments); if (source) return [{ kind: 'send.upsert', send: { ...entityBase('send'), sourceTrackId: source.id, destinationTrackId: tracks.find(track => track.kind === 'master')!.id, gainDb: rng.int(31) - 30, preFader: !!rng.int(2), enabled: !!rng.int(2) } }]; break; }
    case 14: if (device) { const source = rng.pick(instruments.filter(track => track.id !== device.trackId)); if (source) return [{ kind: 'sidechain.upsert', route: { ...entityBase('sidechain'), sourceTrackId: source.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }, expectedDeviceRevision: device.revision, expectedSourceTrackRevision: source.revision }]; } break;
    case 15: if (device) return [{ kind: 'device.delete', deviceId: device.id, expectedRevision: device.revision }]; break;
    case 16: if (automation) return [{ kind: 'automation.lane.delete', laneId: automation.id, expectedRevision: automation.revision }]; break;
    case 17: if (clip) return [{ kind: 'clip.delete', clipId: clip.id, expectedRevision: clip.revision }]; break;
  }
  return addTrack();
}

describe('fixed-seed mixed relationship inverse properties', () => {
  it.each(SEEDS)('preserves input and exact content through raw patches and guarded history (seed %i)', seed => {
    const rng = random(seed); let project = fixture();
    for (let step = 0; step < STEPS; step++) {
      const before = structuredClone(project); const actor = rng.int(2) ? AGENT : HUMAN_ACTOR;
      const generated = operations(project, rng, step);
      generated.forEach(operation => visited.add(operation.kind));
      const result = apply(project, generated, actor, `Seed ${seed}, step ${step}`);
      expect(project, `input, seed ${seed} step ${step}`).toEqual(before);
      expect(applyPatches(before, result.patches), `forward, seed ${seed} step ${step}`).toEqual(result.project);
      expect(applyPatches(result.project, result.inversePatches), `inverse, seed ${seed} step ${step}`).toEqual(before);
      let current = result.project;
      for (let cycle = 0; cycle < 2; cycle++) {
        const undo = applyHistoryPatches(current, result.inversePatches, actor, 'Property undo', 'undo', result.patches);
        expect(content(undo), `undo, seed ${seed} step ${step} cycle ${cycle}`).toEqual(content(before));
        current = applyHistoryPatches(undo, result.patches, actor, 'Property redo', 'redo', result.inversePatches);
        expect(content(current), `redo, seed ${seed} step ${step} cycle ${cycle}`).toEqual(content(result.project));
        validateProjectIntegrity(current);
      }
      project = current;
    }
  }, 10_000);

  it('actually visits the selected relationship operation families in the fixed corpus', () => {
    expect([...visited].sort()).toEqual([
      'track.add', 'track.update', 'track.move', 'track.delete', 'clip.add', 'clip.move', 'clip.delete',
      'midi.note.add', 'midi.note.update', 'device.add', 'device.move', 'device.parameter.set', 'device.delete',
      'automation.lane.add', 'automation.lane.delete', 'automation.point.upsert', 'send.upsert', 'sidechain.upsert',
    ].sort());
  });
});

const PEER: Actor = { id: 'peer-history-agent', kind: 'agent', name: 'Peer history agent', color: '#f59e0b' };
const DOMAINS = ['track', 'note', 'device', 'automation'] as const;
type Domain = typeof DOMAINS[number];
type Subject = {
  edit(project: AIMuseProject): ProjectOperation[];
  peer(project: AIMuseProject, level: number): ProjectOperation[];
  drift(project: AIMuseProject): ProjectOperation[];
};

function subject(project: AIMuseProject, rng: ReturnType<typeof random>, domain: Domain): Subject {
  if (domain === 'track') {
    const id = rng.pick(Object.values(project.tracks).filter(track => track.kind === 'instrument'))!.id;
    const gain = -1 - rng.int(30);
    return {
      edit: current => [{ kind: 'track.update', trackId: id, expectedRevision: current.tracks[id].revision, changes: { gainDb: gain } }],
      peer: (current, level) => [{ kind: 'track.update', trackId: id, expectedRevision: current.tracks[id].revision, changes: { pan: (level % 201 - 100) / 100 } }],
      drift: current => [{ kind: 'track.update', trackId: id, expectedRevision: current.tracks[id].revision, changes: { gainDb: gain + 0.125 } }],
    };
  }
  if (domain === 'note') {
    const clip = rng.pick(Object.values(project.clips).filter((clip): clip is MidiClip => clip.kind === 'midi'))!;
    const id = clip.noteOrder[0]; const pitch = clip.notes[id].pitch + 1 + rng.int(12);
    const edit = (current: AIMuseProject, changes: { pitch?: number; velocity?: number }): ProjectOperation[] => [{
      kind: 'midi.note.update', clipId: clip.id, noteId: id, expectedRevision: current.clips[clip.id].revision, changes,
    }];
    return { edit: current => edit(current, { pitch }), peer: (current, level) => edit(current, { velocity: 0.1 + level % 50 / 100 }), drift: current => edit(current, { pitch: pitch + 1 }) };
  }
  if (domain === 'device') {
    const id = rng.pick(Object.values(project.devices))!.id; const gain = -1 - rng.int(30);
    const parameter = (current: AIMuseProject, value: number): ProjectOperation[] => [{ kind: 'device.parameter.set', deviceId: id, parameterId: 'gain', value, expectedRevision: current.devices[id].revision }];
    return {
      edit: current => parameter(current, gain),
      peer: (current, level) => [{ kind: 'device.update', deviceId: id, expectedRevision: current.devices[id].revision, changes: { bypassed: !!(level % 2) } }],
      drift: current => parameter(current, gain + 0.125),
    };
  }
  const automation = rng.pick(Object.values(project.automationLanes))!; const id = automation.pointOrder[0]; const value = 0.1 + rng.int(30) / 100;
  const point = (current: AIMuseProject, next: number): ProjectOperation[] => [{
    kind: 'automation.point.upsert', laneId: automation.id, expectedRevision: current.automationLanes[automation.id].revision,
    point: { ...current.automationLanes[automation.id].points[id], value: next },
  }];
  return {
    edit: current => point(current, value),
    peer: (current, level) => [{ kind: 'automation.lane.update', laneId: automation.id, expectedRevision: current.automationLanes[automation.id].revision, changes: { visible: !(level % 2) } }],
    drift: current => point(current, value + 0.001),
  };
}

describe('fixed-seed peer-interleaved selective history', () => {
  it.each(SEEDS.slice(0, 8).flatMap(seed => DOMAINS.map(domain => ({ seed, domain }))))('preserves independent peers and rejects changed targets ($domain, seed $seed)', ({ seed, domain }) => {
    const rng = random(seed); const before = fixture(); const selected = subject(before, rng, domain);
    const original = apply(before, selected.edit(before), AGENT, 'Original selected edit');
    let level = rng.int(45) * 2 + 1;
    let current = apply(original.project, selected.peer(original.project, level), PEER, 'Independent peer edit').project;
    for (let cycle = 0; cycle < 3; cycle++) {
      const prior = structuredClone(current);
      const expectedUndo = apply(before, selected.peer(before, level), PEER, 'Peer-only reference').project;
      const undo = applyHistoryPatches(current, original.inversePatches, AGENT, 'Selected undo', 'undo', original.patches);
      expect(content(undo), `${domain} seed ${seed} undo ${cycle}`).toEqual(content(expectedUndo));
      expect(current).toEqual(prior); expect(undo.revision).toBe(current.revision + 1);
      level += 11;
      const intervening = apply(undo, selected.peer(undo, level), PEER, 'Peer edit between undo and redo').project;
      const expectedRedo = apply(original.project, selected.peer(original.project, level), PEER, 'Edited-plus-peer reference').project;
      const redo = applyHistoryPatches(intervening, original.patches, AGENT, 'Selected redo', 'redo', original.inversePatches);
      expect(content(redo), `${domain} seed ${seed} redo ${cycle}`).toEqual(content(expectedRedo));
      expect(redo.revision).toBe(intervening.revision + 1);
      expect(redo.activity.at(-1)?.actor.id).toBe(AGENT.id); current = redo;
    }
    const drifted = apply(current, selected.drift(current), PEER, 'Newer overlapping edit').project;
    const retained = structuredClone(drifted);
    expect(() => applyHistoryPatches(drifted, original.inversePatches, AGENT, 'Rejected stale undo', 'undo', original.patches)).toThrow('overlaps newer edits');
    expect(drifted).toEqual(retained);
  });
});
