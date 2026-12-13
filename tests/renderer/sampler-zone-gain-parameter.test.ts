import { afterAll, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, entityBase, validateProjectIntegrity, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { automationDisplayValue, automationNativeValue, automationNormalizedValue, automationParameter, deviceAutomationTargets, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { automationClipboardFromSelection, automationPhraseFromClipboard, captureAutomationPhrase, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { captureAutomationScale, scaleAutomationPoints } from '../../src/renderer/automation-scaling';
const PREFIX = 'parameter';
const output = process.env.AIMUSE_SAMPLER_ZONE_GAIN_EDITOR_ROOT;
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
    finally { if (profile) { mkdirSync(join(output!, 'profiles'), { recursive: true }); writeFileSync(profile, encoded({ title, observations, error, qualification: 'New ordinary zone parameter/Core history/native-value transforms only. Synthetic assets are metadata and never opened. No actual Main/native/browser/audio/formal acceptance. Non-JSON scalars/own undefined use explicit marker encoding in this observer.' }), { flag: 'wx' }); files.push(metadata(profile)); } }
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

check('legacy zones stay unmaterialized and global parameter identity is unchanged', () => {
  const h = fixture(false), before = structuredClone(h.project);
  expect(deviceAutomationTargets(h.project, h.track.id).some(c => c.target.samplerZoneId !== undefined)).toBe(false);
  const target = { kind: 'device' as const, deviceId: h.device.id, parameterId: 'gain' };
  const p = automationParameter(h.project, h.track.id, target)!; const d = h.device.parameters.gain;
  expect(p.key).toBe(JSON.stringify([h.device.id, h.device.revision, 'gain', d.min, d.max, d.name]));
  expect([p.min, p.max, p.current]).toEqual([d.min, d.max, d.value]);
  expect(h.project).toEqual(before); observe({ targets: deviceAutomationTargets(h.project, h.track.id), after: h.project });
});
const scoped = (h: ReturnType<typeof fixture>, id = 'zone_first') => ({ kind: 'device' as const, deviceId: h.device.id, parameterId: 'gain', samplerZoneId: id });
check('zone native range and seed are independent of narrowed global gain', () => {
  const h = fixture(); Object.assign(h.device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  const p = automationParameter(h.project, h.track.id, scoped(h))!;
  expect([p.min, p.max, p.step, p.unit, p.current]).toEqual([-48, 12, 0.1, 'dB', -6]);
  expect([automationNativeValue(p, 0), automationNativeValue(p, 1), automationDisplayValue(p, 0.7)]).toEqual([-48, 12, -6]);
  expect(automationNormalizedValue(p, -6)).toBe(0.7);
  delete h.device.sampler!.keyZones![0].gainDb;
  expect(automationParameter(h.project, h.track.id, scoped(h))?.current).toBe(0);
  observe({ parameter: p, missingStatic: automationParameter(h.project, h.track.id, scoped(h)), global: automationParameter(h.project, h.track.id, { kind: 'device', deviceId: h.device.id, parameterId: 'gain' }) });
});
check('multiple scoped targets have unique keys and keep identity through reorder', () => {
  const h = fixture(), before = deviceAutomationTargets(h.project, h.track.id), a = before.filter(c => c.target.samplerZoneId !== undefined);
  expect(a.map(c => c.target.samplerZoneId)).toEqual(['zone_first', 'zone_second']); expect(new Set(before.map(c => c.parameter.key)).size).toBe(before.length);
  const result = applyProjectTransaction(h.project, transaction(h.project, 'Reorder', [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler: { ...h.device.sampler!, keyZones: [...h.device.sampler!.keyZones!].reverse() } }, expectedRevision: h.device.revision }]));
  const after = deviceAutomationTargets(result.project, h.track.id).filter(c => c.target.samplerZoneId !== undefined);
  expect(after.map(c => c.target.samplerZoneId)).toEqual(['zone_second', 'zone_first']);
  expect(after[1].parameter.label).toContain('Zone 2'); expect(after[1].parameter.current).toBe(-6); expect(after[1].parameter.key).not.toBe(a[0].parameter.key);
  observe({ before, after, project: result.project });
});
check('zone keys guard births revisions and full zone values while title edits are independent', () => {
  const h = fixture(), key = automationParameter(h.project, h.track.id, scoped(h))!.key;
  h.project.name = 'Independent title'; h.project.revision++;
  expect(automationParameter(h.project, h.track.id, scoped(h))!.key).toBe(key);
  const checks: string[] = [];
  for (const mutate of [
    (p: AIMuseProject) => { p.createdAt = '2026-10-20T00:00:00.000Z'; },
    (p: AIMuseProject) => { p.tracks[h.track.id].createdAt = '2026-10-20T00:00:00.000Z'; },
    (p: AIMuseProject) => { p.devices[h.device.id].createdAt = '2026-10-20T00:00:00.000Z'; },
    (p: AIMuseProject) => { p.devices[h.device.id].revision++; },
    (p: AIMuseProject) => { p.devices[h.device.id].sampler!.keyZones![0].name = '<inert name>'; },
    (p: AIMuseProject) => { p.devices[h.device.id].sampler!.keyZones![0].gainDb = -7; },
  ]) { const copy = structuredClone(h.project); mutate(copy); const next = automationParameter(copy, h.track.id, scoped(h))!.key; expect(next).not.toBe(key); checks.push(next); }
  h.device.bypassed = true; expect(automationParameter(h.project, h.track.id, scoped(h))?.deviceBypassed).toBe(true);
  observe({ key, changedKeys: checks, bypassed: automationParameter(h.project, h.track.id, scoped(h)) });
});
check('unsupported ownership identity and availability never become native-value targets', () => {
  const h = fixture(), refused: unknown[] = [];
  const mutations: Array<(p: AIMuseProject) => void> = [
    p => { delete p.devices[h.device.id]; },
    p => { p.tracks[h.track.id].deviceIds = []; },
    p => { p.tracks[h.track.id].deviceIds.push(h.device.id); },
    p => { p.devices[h.device.id].trackId = 'foreign'; },
    p => { p.devices[h.device.id].builtinKind = 'drum-rack'; },
    p => { p.devices[h.device.id].degraded = true; },
    p => { p.devices[h.device.id].latencySamples = 1; },
    p => { p.devices[h.device.id].stateAssetId = 'opaque'; },
    p => { delete p.devices[h.device.id].sampler!.keyZones![0].automation; },
    p => { p.devices[h.device.id].sampler!.keyZones![1].automation!.id = 'zone_first'; },
    p => { Object.assign(p.devices[h.device.id].sampler!.keyZones![0].automation!, { gain: false }); },
    p => { p.devices[h.device.id].sampler!.keyZones![0].gainDb = NaN; },
    p => { p.devices[h.device.id].sampler!.keyZones![0].gainDb = 13; },
  ];
  mutations.forEach((mutate, index) => { const p = structuredClone(h.project); mutate(p); expect(automationParameter(p, h.track.id, scoped(h))).toBeUndefined(); refused.push({ index, project: p }); });
  expect(automationParameter(h.project, h.track.id, { ...scoped(h), samplerZoneId: 'missing' })).toBeUndefined();
  expect(automationParameter(h.project, h.track.id, { ...scoped(h), parameterId: 'attack' })).toBeUndefined();
  observe({ refused });
});
check('ordinary scoped lane creation preserves device and restores same IDs through history', () => {
  const h = fixture(), before = structuredClone(h.project), target = scoped(h), p = automationParameter(h.project, h.track.id, target)!;
  const lane = makeDeviceAutomation(h.project, h.track.id, target), edit = guardAutomationDevice(transaction(h.project, 'Add zone level', [{ kind: 'automation.lane.add', lane }]), p);
  expect(lane.target).toEqual(target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.7);
  expect(edit.operations[0]).toMatchObject({ expectedDeviceRevision: h.device.revision });
  const result = applyProjectTransaction(h.project, edit); validateProjectIntegrity(result.project);
  expect(h.project).toEqual(before); expect(result.project.devices).toEqual(before.devices);
  const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo zone lane', 'undo', result.patches), redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo zone lane', 'redo', result.inversePatches);
  expect(undone.automationLanes[lane.id]).toBeUndefined(); const restored = redone.automationLanes[lane.id], accepted = result.project.automationLanes[lane.id];
  expect({ ...restored, revision: accepted.revision, updatedAt: accepted.updatedAt, updatedBy: accepted.updatedBy }).toEqual(accepted);
  expect(restored.revision).toBeGreaterThan(accepted.revision);
  observe({ edit, result, undone, redone });
});
check('captured device guards reject delayed creation atomically', () => {
  const h = fixture(), p = automationParameter(h.project, h.track.id, scoped(h))!, lane = makeDeviceAutomation(h.project, h.track.id, scoped(h));
  const edit = guardAutomationDevice(transaction(h.project, 'Captured zone lane', [{ kind: 'automation.lane.add', lane }]), p);
  const changed = applyProjectTransaction(h.project, transaction(h.project, 'Rename', [{ kind: 'device.update', deviceId: h.device.id, changes: { name: 'Changed' }, expectedRevision: h.device.revision }])).project;
  const before = structuredClone(changed); expect(() => applyProjectTransaction(changed, edit)).toThrow(); expect(changed).toEqual(before);
  observe({ edit, changed });
});
check('zone scaling duplication and compatible clipboard transfer retain native dB semantics', () => {
  const h = fixture(), lane = makeDeviceAutomation(h.project, h.track.id, scoped(h)), p = automationParameter(h.project, h.track.id, scoped(h))!;
  const scale = scaleAutomationPoints(captureAutomationScale(lane, lane.pointOrder, p), { startTick: '960', timeScale: '1', valueScale: '0.5', valueCenter: '-12' });
  expect(scale.points[0].tick).toBe(960); expect(automationDisplayValue(p, scale.points[0].value)).toBe(-9);
  const duplicate = duplicateAutomationPhrase(lane, captureAutomationPhrase(lane, lane.pointOrder), '480');
  expect(duplicate.points[0].id).not.toBe(lane.pointOrder[0]); expect(duplicate.points[0].value).toBe(0.7);
  const clipboard = automationClipboardFromSelection(lane, lane.pointOrder, h.project);
  const phrase = automationPhraseFromClipboard(clipboard, { deviceKind: 'sampler', parameterId: 'gain', min: -12, max: 0 });
  expect(phrase.points[0].value).toBe(0.5);
  expect(() => automationPhraseFromClipboard(clipboard, { deviceKind: 'sampler', parameterId: 'gain', min: -3, max: 3 })).toThrow(/exceed/);
  expect(() => automationPhraseFromClipboard(clipboard, 'gainDb')).toThrow();
  observe({ lane, scale, duplicate, clipboard, phrase });
});
