import { afterAll, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, SamplerInstrumentSchema, validateProject, validateProjectIntegrity, validateTransaction, type AIMuseProject, type AutomationLane, type MediaAsset, type ProjectOperation } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
const PREFIX = 'core';
const output = process.env.AIMUSE_SAMPLER_ZONE_AUTOMATION_ROOT;
const declared: { title: string; profile?: string }[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
let observations: unknown[] = [];
const observe = (value: unknown) => observations.push(structuredClone(value));
const encoded = (value: unknown) => JSON.stringify(value, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n';
function metadata(path: string) { const raw = readFileSync(path); return { path, bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex') }; }
function check(title: string, body: () => void) {
  const profile = output ? join(output, 'profiles', PREFIX + '-' + createHash('sha256').update(title).digest('hex').slice(0, 24) + '.json') : undefined;
  declared.push({ title, profile });
  it(title, () => {
    observations = []; let error: string | undefined;
    try { body(); } catch (cause) { error = String(cause); throw cause; }
    finally { if (profile) { mkdirSync(join(output!, 'profiles'), { recursive: true }); writeFileSync(profile, encoded({ title, observations, error, qualification: 'New authored Core/strict boundary subjects only. Synthetic metadata assets are never opened. Inert SSR/DTO/reader checks are not actual Main/native/browser/audio/formal acceptance. Non-JSON scalars/own undefined use explicit marker encoding in this observer.' }), { flag: 'wx' }); files.push(metadata(profile)); } }
  });
}
afterAll(() => { if (output) writeFileSync(join(output, PREFIX + '-case-subjects.json'), encoded({ declared, files }), { flag: 'wx' }); });

function fixture(opted = true) {
  const project = createProject('song', 'Scoped zone automation'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/not-opened.wav' };
  project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, ...(opted ? { automation: { id: 'zone_first', gain: true as const } } : {}) },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, ...(opted ? { automation: { id: 'zone_second', gain: true as const } } : {}) },
  ] };
  validateProjectIntegrity(project); observe({ seed: project }); return { project, device, track, asset };
}
function laneFor(h: ReturnType<typeof fixture>, scope: string | null = 'zone_first'): AutomationLane {
  const point = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'linear' as const };
  return { ...entityBase('lane'), trackId: h.track.id, target: { kind: 'device', deviceId: h.device.id, parameterId: 'gain', ...(scope === null ? {} : { samplerZoneId: scope }) }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
}
function apply(project: AIMuseProject, operations: ProjectOperation[]) { const result = applyProjectTransaction(project, transaction(project, 'Controlled scoped automation edit', operations)); observe({ operations, after: result.project }); return result; }
function install(h: ReturnType<typeof fixture>, lane = laneFor(h)) { const result = apply(h.project, [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: h.device.revision }]); return { ...h, project: result.project, lane: result.project.automationLanes[lane.id] }; }

function noEffect(project: AIMuseProject, operations: ProjectOperation[], message?: RegExp) {
  const before = structuredClone(project); expect(() => applyProjectTransaction(project, transaction(project, 'Must roll back', [{ kind: 'project.rename', name: 'Must not remain' }, ...operations]))).toThrow(message);
  expect(project).toEqual(before); observe({ refused: operations, originalUnchanged: project });
}

check("legacy omission preserves static zones and the ordinary global target without materializing scope", () => {
  const h = fixture(false), lane = laneFor(h, null), before = structuredClone(h.project);
  const parsed = validateProject(h.project); expect(parsed.devices[h.device.id].sampler).toEqual(h.device.sampler);
  expect(parsed.devices[h.device.id].sampler!.keyZones!.every(zone => !Object.hasOwn(zone, 'automation'))).toBe(true);
  const out = apply(h.project, [{ kind: 'automation.lane.add', lane }]); expect(out.project.automationLanes[lane.id].target).toEqual({ kind: 'device', deviceId: h.device.id, parameterId: 'gain' });
  expect(Object.hasOwn(out.project.automationLanes[lane.id].target, 'samplerZoneId')).toBe(false); expect(h.project).toEqual(before);
});

check("stable IDs admit the declared 240-character boundary and remain device scoped", () => {
  const h = fixture(), second = makeBuiltinDevice(h.track.id, 'sampler'); second.sampler = structuredClone(h.device.sampler); h.project.devices[second.id] = second; h.track.deviceIds.push(second.id);
  h.device.sampler!.keyZones![0].automation!.id = 'z'.repeat(240); second.sampler!.keyZones![0].automation!.id = 'z'.repeat(240); validateProjectIntegrity(h.project);
  const lane = laneFor(h, 'z'.repeat(240)), out = apply(h.project, [{ kind: 'automation.lane.add', lane }]); expect(out.project.devices[second.id]).toEqual(second); expect(out.project.automationLanes[lane.id].target).toEqual(lane.target);
});

check("strict opt-in rejects missing identity", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { gain: true } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects empty identity", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: '', gain: true } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects oversize identity", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: 'x'.repeat(241), gain: true } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects numeric identity", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: 7, gain: true } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects missing opt-in", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: 'zone_first' } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects false opt-in", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: 'zone_first', gain: false } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects unknown field", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: { id: 'zone_first', gain: true, other: true } });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects null opt-in", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: null });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("strict opt-in rejects array opt-in", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); Object.assign(sampler.keyZones![0], { automation: [] });
  expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("duplicate automation identities in one device refuse without choosing a row", () => {
  const h = fixture(), sampler = structuredClone(h.device.sampler!); sampler.keyZones![1].automation!.id = 'zone_first'; expect(SamplerInstrumentSchema.safeParse(sampler).success).toBe(false); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]);
});

check("a valid captured scoped lane and point edit leave the source descriptor revision and bytes untouched", () => {
  const h = install(fixture()), source = structuredClone(h.project.devices[h.device.id]), point = h.lane.points[h.lane.pointOrder[0]];
  const out = apply(h.project, [{ kind: 'automation.point.upsert', laneId: h.lane.id, point: { ...point, value: 0.25 }, expectedRevision: h.lane.revision, expectedDeviceRevision: source.revision }]);
  expect(out.project.devices[h.device.id]).toEqual(source); expect(out.patches.some(patch => patch.path[0] === 'devices')).toBe(false); expect(out.project.automationLanes[h.lane.id].points[point.id].value).toBe(0.25);
});

check("two zone identities and global gain coexist without sharing a target identity", () => {
  const h = fixture(), first = laneFor(h), second = laneFor(h, 'zone_second'), global = laneFor(h, null);
  const out = apply(h.project, [first, second, global].map(lane => ({ kind: 'automation.lane.add' as const, lane, expectedDeviceRevision: 0 }))); expect(Object.values(out.project.automationLanes).map(lane => lane.target)).toEqual([first.target, second.target, global.target]); expect(out.project.devices[h.device.id]).toEqual(h.device);
});

check("a stale captured source revision refuses scoped lane creation atomically", () => {
  const h = fixture(), lane = laneFor(h), changed = apply(h.project, [{ kind: 'device.parameter.set', deviceId: h.device.id, parameterId: 'gain', value: -2 }]).project;
  noEffect(changed, [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 }], /Automation device changed/);
});

check("a stale captured source revision refuses scoped point upsert", () => {
  const h = install(fixture()), point = h.lane.points[h.lane.pointOrder[0]], changed = apply(h.project, [{ kind: 'device.parameter.set', deviceId: h.device.id, parameterId: 'gain', value: -3 }]).project;
  const operation: ProjectOperation = { kind: 'automation.point.upsert', laneId: h.lane.id, point: { ...point, value: 0.75 }, expectedDeviceRevision: 0 }; noEffect(changed, [operation], /Automation device changed/);
});

check("a stale captured source revision refuses scoped point delete", () => {
  const h = install(fixture()), point = h.lane.points[h.lane.pointOrder[0]], changed = apply(h.project, [{ kind: 'device.parameter.set', deviceId: h.device.id, parameterId: 'gain', value: -3 }]).project;
  const operation: ProjectOperation = { kind: 'automation.point.delete', laneId: h.lane.id, pointId: point.id, expectedDeviceRevision: 0 }; noEffect(changed, [operation], /Automation device changed/);
});

check("scoped gain points reject below zero without partial effects", () => {
  const h = fixture(), lane = laneFor(h); lane.points[lane.pointOrder[0]].value = -0.001; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
  const owned = install(fixture()), point = owned.lane.points[owned.lane.pointOrder[0]]; noEffect(owned.project, [{ kind: 'automation.point.upsert', laneId: owned.lane.id, point: { ...point, value: -0.001 } }]);
});

check("scoped gain points reject above one without partial effects", () => {
  const h = fixture(), lane = laneFor(h); lane.points[lane.pointOrder[0]].value = 1.001; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
  const owned = install(fixture()), point = owned.lane.points[owned.lane.pointOrder[0]]; noEffect(owned.project, [{ kind: 'automation.point.upsert', laneId: owned.lane.id, point: { ...point, value: 1.001 } }]);
});

check("scoped gain points reject NaN without partial effects", () => {
  const h = fixture(), lane = laneFor(h); lane.points[lane.pointOrder[0]].value = NaN; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
  const owned = install(fixture()), point = owned.lane.points[owned.lane.pointOrder[0]]; noEffect(owned.project, [{ kind: 'automation.point.upsert', laneId: owned.lane.id, point: { ...point, value: NaN } }]);
});

check("scoped gain points reject infinity without partial effects", () => {
  const h = fixture(), lane = laneFor(h); lane.points[lane.pointOrder[0]].value = Infinity; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
  const owned = install(fixture()), point = owned.lane.points[owned.lane.pointOrder[0]]; noEffect(owned.project, [{ kind: 'automation.point.upsert', laneId: owned.lane.id, point: { ...point, value: Infinity } }]);
});

check("malformed scoped identity empty refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: '' }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("malformed scoped identity oversize refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: 'x'.repeat(241) }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("malformed scoped identity numeric refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: 7 }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("malformed scoped identity null refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: null }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("malformed scoped identity boolean refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: true }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("malformed scoped identity array refuses schema and direct Core", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: [] }); expect(() => validateTransaction(transaction(h.project, 'Invalid scope', [{ kind: 'automation.lane.add', lane }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses non-Sampler insert", () => {
  const h = fixture(), lane = laneFor(h); h.device.builtinKind = 'utility'; delete h.device.sampler; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses wrong parameter", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { parameterId: 'attack' }); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses missing identity", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(lane.target, { samplerZoneId: 'zone_absent' }); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses omitted opt-in", () => {
  const h = fixture(), lane = laneFor(h); delete h.device.sampler!.keyZones![0].automation; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses foreign track", () => {
  const h = fixture(), lane = laneFor(h); lane.trackId = h.project.trackOrder[1]; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses unlisted device", () => {
  const h = fixture(), lane = laneFor(h); h.track.deviceIds = []; noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("scoped target refuses duplicate chain membership", () => {
  const h = fixture(), lane = laneFor(h); h.track.deviceIds.push(h.device.id); noEffect(h.project, [{ kind: 'automation.lane.add', lane }]);
});

check("referenced zone cannot silently remove row", () => {
  const h = install(fixture()), sampler = structuredClone(h.project.devices[h.device.id].sampler!); sampler.keyZones!.splice(0, 1); noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }], /Sampler zone automation/);
});

check("referenced zone cannot silently disable opt-in", () => {
  const h = install(fixture()), sampler = structuredClone(h.project.devices[h.device.id].sampler!); delete sampler.keyZones![0].automation; noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }], /Sampler zone automation/);
});

check("referenced zone cannot silently replace identity", () => {
  const h = install(fixture()), sampler = structuredClone(h.project.devices[h.device.id].sampler!); sampler.keyZones![0].automation!.id = 'zone_replaced'; noEffect(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }], /Sampler zone automation/);
});

check("reordering and renaming keep the captured identity independent of row position and label", () => {
  const h = install(fixture()), sampler = structuredClone(h.project.devices[h.device.id].sampler!); sampler.keyZones!.reverse(); sampler.keyZones![1].name = 'Different inert label';
  const out = apply(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]); expect(out.project.automationLanes[h.lane.id].target).toEqual(h.lane.target); expect(out.project.devices[h.device.id].sampler!.keyZones![1].automation!.id).toBe('zone_first');
});

check("authored static zone level changes preserve the identity and complete sibling settings", () => {
  const h = install(fixture()), sampler = structuredClone(h.project.devices[h.device.id].sampler!), sibling = structuredClone(sampler.keyZones![1]); sampler.keyZones![0].gainDb = -12.5;
  const out = apply(h.project, [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: 0, changes: { sampler } }]); expect(out.project.devices[h.device.id].sampler!.keyZones![1]).toEqual(sibling); expect(out.project.automationLanes[h.lane.id]).toEqual(h.lane);
});

check("explicit lane removal and zone removal share one reversible atomic history entry", () => {
  const h = install(fixture()), before = structuredClone(h.project), sampler = structuredClone(h.project.devices[h.device.id].sampler!); sampler.keyZones!.splice(0, 1);
  const out = apply(h.project, [{ kind: 'automation.lane.delete', laneId: h.lane.id, expectedRevision: h.lane.revision }, { kind: 'device.update', deviceId: h.device.id, expectedRevision: 0, changes: { sampler } }]);
  expect(out.project.automationLanes[h.lane.id]).toBeUndefined(); const undo = applyHistoryPatches(out.project, out.inversePatches, out.transaction.actor, 'Undo scoped removal', 'undo', out.patches); expect(undo.devices[h.device.id].sampler).toEqual(before.devices[h.device.id].sampler); expect(undo.automationLanes[h.lane.id].target).toEqual(h.lane.target);
  const redo = applyHistoryPatches(undo, out.patches, out.transaction.actor, 'Redo scoped removal', 'redo', out.inversePatches); expect(redo.devices[h.device.id].sampler).toEqual(sampler); expect(redo.automationLanes[h.lane.id]).toBeUndefined(); observe({ undo, redo });
});

check("ordinary whole-device deletion cascades scoped lanes and accepted history restores their exact identities", () => {
  const h = install(fixture()), out = apply(h.project, [{ kind: 'device.delete', deviceId: h.device.id, expectedRevision: 0 }]); expect(out.project.automationLanes[h.lane.id]).toBeUndefined();
  const undo = applyHistoryPatches(out.project, out.inversePatches, out.transaction.actor, 'Undo device', 'undo', out.patches); expect(undo.devices[h.device.id].sampler).toEqual(h.device.sampler); expect(undo.automationLanes[h.lane.id].target).toEqual(h.lane.target);
  const redo = applyHistoryPatches(undo, out.patches, out.transaction.actor, 'Redo device', 'redo', out.inversePatches); expect(redo.devices[h.device.id]).toBeUndefined(); expect(redo.automationLanes[h.lane.id]).toBeUndefined(); observe({ undo, redo });
});

check("opt-in must exist at lane admission and can be explicitly established earlier in the same transaction", () => {
  const h = fixture(false), lane = laneFor(h), sampler = structuredClone(h.device.sampler!); sampler.keyZones![0].automation = { id: 'zone_first', gain: true };
  const opt: ProjectOperation = { kind: 'device.update', deviceId: h.device.id, expectedRevision: 0, changes: { sampler } }; noEffect(h.project, [{ kind: 'automation.lane.add', lane }, opt], /Sampler zone automation/);
  const out = apply(h.project, [opt, { kind: 'automation.lane.add', lane, expectedDeviceRevision: 1 }]); expect(out.project.devices[h.device.id].sampler).toEqual(sampler); expect(out.project.automationLanes[lane.id].target).toEqual(lane.target);
});

check("new scoped targets are strict while an explicitly undefined scope retains legacy semantics", () => {
  const h = fixture(), malformed = laneFor(h); Object.assign(malformed.target, { extra: true }); expect(() => validateTransaction(transaction(h.project, 'Extra target', [{ kind: 'automation.lane.add', lane: malformed }]))).toThrow(); noEffect(h.project, [{ kind: 'automation.lane.add', lane: malformed }]);
  const legacy = laneFor(h, null); Object.assign(legacy.target, { samplerZoneId: undefined }); const out = apply(h.project, [{ kind: 'automation.lane.add', lane: legacy }]); expect(out.project.automationLanes[legacy.id].target).toEqual(legacy.target);
});

check("scoped ownership cannot silently follow a device moved to another track", () => {
  const h = install(fixture()); noEffect(h.project, [{ kind: 'device.move', deviceId: h.device.id, trackId: h.project.trackOrder[1], index: 0 }], /Sampler zone automation/);
});
