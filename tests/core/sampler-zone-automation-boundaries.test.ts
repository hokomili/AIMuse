import { afterAll, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyProjectTransaction, createProject, entityBase, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset, type ProjectOperation } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { renderAutomation } from '../../src/main/render-automation';
import { automationParameter, deviceAutomationTargets, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { buildHumanVariantAutomationPointEditContext, buildHumanVariantAutomationPointGroupScaleContext, humanVariantAutomationPointGroupScaleRange, isHumanVariantAutomationPointEditEligible, isHumanVariantAutomationLaneCreationEligible } from '../../src/common/human-variants';
import { buildHumanVariantAutomationChanges, HumanVariantAutomationChangeSchema } from '../../src/common/human-variant-automation';
import { VariantAutomationDetail } from '../../src/renderer/VariantAutomationDetail';
import { dawProjectXml } from '../../src/main/dawproject-xml';
const PREFIX = 'boundaries';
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

check("active populated scoped gain installs an independent zone reader without shared gain", () => {
  const h = install(fixture()), before = structuredClone(h.project), c = renderAutomation(h.project, h.project.tracks[h.track.id]).devices.get(h.device.id);
  if (!c) throw new Error('Expected scoped zone context.'); const reader = c.zoneGains?.get('zone_first'); expect(reader).toBeDefined(); expect(reader!(0, c.tickAt(0))).toBe(-18); expect(c.readers.gain).toBeUndefined(); expect(h.project).toEqual(before); observe({ independentZoneGain: reader!(0, c.tickAt(0)), sharedGainAbsent: true });
});

check("bypassed scoped lanes preserve an independent global gain reader", () => {
  const h = install(fixture()), global = laneFor(h, null); global.points[global.pointOrder[0]].value = 0.75;
  const p = apply(h.project, [{ kind: 'automation.lane.update', laneId: h.lane.id, changes: { bypassed: true } }, { kind: 'automation.lane.add', lane: global }]).project;
  const out = renderAutomation(p, p.tracks[h.track.id]); expect(out.devices.get(h.device.id)?.readers.gain?.(0, 0)).toBe(-3); observe({ globalGain: out.devices.get(h.device.id)?.readers.gain?.(0, 0), deviceContexts: out.devices.size });
});

check("empty scoped lanes retain the existing no-reader behavior", () => {
  const h = fixture(), lane = laneFor(h); lane.points = {}; lane.pointOrder = []; const p = install(h, lane).project, out = renderAutomation(p, p.tracks[h.track.id]); expect(out.devices.size).toBe(0); observe({ readers: out.devices.size });
});

check("a bypassed Sampler keeps its scoped automation inactive", () => {
  const h = install(fixture()), p = apply(h.project, [{ kind: 'device.update', deviceId: h.device.id, changes: { bypassed: true } }]).project;
  const out = renderAutomation(p, p.tracks[h.track.id]); expect(out.devices.size).toBe(0); observe({ readers: out.devices.size });
});

check("adding opt-in metadata alone preserves exact legacy global reader values", () => {
  const h = fixture(false), global = laneFor(h, null), p = install(h, global).project, sampler = structuredClone(p.devices[h.device.id].sampler!); sampler.keyZones![0].automation = { id: 'zone_first', gain: true };
  const next = apply(p, [{ kind: 'device.update', deviceId: h.device.id, changes: { sampler } }]).project;
  const before = renderAutomation(p, p.tracks[h.track.id]).devices.get(h.device.id)!, after = renderAutomation(next, next.tracks[h.track.id]).devices.get(h.device.id)!;
  const samples = [0, 1, 100, 1000].map(frame => [before.readers.gain!(frame, before.tickAt(frame)), after.readers.gain!(frame, after.tickAt(frame))]); expect(samples.every(([a, b]) => a === b)).toBe(true); observe({ readerSamples: samples, qualification: 'Scalar automation readers only, no PCM/media/acoustic comparison.' });
});

check("ordinary editor helpers use fixed scoped gain independently of the global descriptor", () => {
  const h = fixture(), lane = laneFor(h); Object.assign(h.device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  const before = structuredClone(h.project), parameter = automationParameter(h.project, h.track.id, lane.target);
  expect(parameter).toMatchObject({ min: -48, max: 12, current: -6, unit: 'dB', step: 0.1, deviceRevision: h.device.revision });
  const target = lane.target; if (target.kind !== 'device') throw new Error('Expected device target.'); const created = makeDeviceAutomation(h.project, h.track.id, target);
  expect(created.target).toEqual(target); expect(created.points[created.pointOrder[0]].value).toBe(0.7);
  const global = laneFor(h, null), globalParameter = automationParameter(h.project, h.track.id, global.target);
  expect(globalParameter).toMatchObject({ min: -3, max: 3, current: 0 }); expect(parameter?.key).not.toBe(globalParameter?.key);
  expect(h.project).toEqual(before); observe({ scopedParameter: parameter, created, globalParameter });
});

check("ordinary target enumeration exposes distinct opt-ins and keeps legacy zones unmaterialized", () => {
  const h = fixture(), before = structuredClone(h.project), targets = deviceAutomationTargets(h.project, h.track.id), scoped = targets.filter(row => row.target.samplerZoneId !== undefined);
  expect(scoped.map(row => row.target.samplerZoneId)).toEqual(['zone_first', 'zone_second']); expect(new Set(targets.map(row => row.parameter.key)).size).toBe(targets.length);
  expect(targets.some(row => row.target.samplerZoneId === undefined && row.target.parameterId === 'gain')).toBe(true); expect(h.project).toEqual(before);
  const legacy = fixture(false), legacyBefore = structuredClone(legacy.project), legacyTargets = deviceAutomationTargets(legacy.project, legacy.track.id);
  expect(legacyTargets.length).toBeGreaterThan(0); expect(legacyTargets.every(row => row.target.samplerZoneId === undefined)).toBe(true); expect(legacy.project).toEqual(legacyBefore);
  observe({ targets, legacyTargets, legacyZones: legacy.device.sampler!.keyZones });
});

check("complete Variant originals retain scope and refuse scoped authoring while global creation stays distinct", () => {
  const h = install(fixture()), context = buildHumanVariantAutomationPointEditContext(h.project); expect(context).toBeDefined(); const captured = context!.lanes.find(row => row.id === h.lane.id)!; expect(captured.target).toEqual(h.lane.target);
  expect(isHumanVariantAutomationPointEditEligible(context!, captured)).toBe(false); expect(isHumanVariantAutomationLaneCreationEligible(context!, h.track.id, h.lane.target)).toBe(false);
  expect(isHumanVariantAutomationLaneCreationEligible(context!, h.track.id, { kind: 'device', deviceId: h.device.id, parameterId: 'gain' })).toBe(true); observe({ context, scopedEligible: false, globalCreationEligible: true });
});

check("Variant native-value range lookup cannot fall back to shared gain bounds for a scoped lane", () => {
  const h = install(fixture()), context = buildHumanVariantAutomationPointGroupScaleContext(h.project); expect(context).toBeDefined(); const captured = context!.lanes.find(row => row.id === h.lane.id)!;
  expect(() => humanVariantAutomationPointGroupScaleRange(context!, captured)).toThrow(/Sampler zone automation native-value editing is unavailable/); observe({ scopedRangeRefused: true, captured });
});

check("read-only Variant changes preserve different zone identities as meaningful target content", () => {
  const h = install(fixture()), proposed = structuredClone(h.project); Object.assign(proposed.automationLanes[h.lane.id].target, { samplerZoneId: 'zone_second' }); validateProjectIntegrity(proposed);
  const rows = buildHumanVariantAutomationChanges(h.project.automationLanes, h.project.automationLanes, proposed.automationLanes, isDeepStrictEqual); expect(rows).toHaveLength(1); expect(rows[0].branchChange).toBe('changed'); expect(rows[0].values.base!.target).toEqual(h.lane.target); expect(rows[0].values.variant!.target).toEqual(proposed.automationLanes[h.lane.id].target); expect(HumanVariantAutomationChangeSchema.parse(rows[0])).toEqual(rows[0]); observe({ controlledValidReadOnlySubstitution: proposed.automationLanes[h.lane.id].target, rows });
});

check("read-only SSR discloses an exact inert zone identity without interpreting markup", () => {
  const h = fixture(), id = '<img src=x onerror=alert(1)>'; h.device.sampler!.keyZones![0].automation!.id = id; const owned = install(h, laneFor(h, id));
  const rows = buildHumanVariantAutomationChanges({}, {}, owned.project.automationLanes, isDeepStrictEqual), markup = renderToStaticMarkup(createElement(VariantAutomationDetail, { rows })); expect(markup).toContain('Sampler zone ID'); expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;'); expect(markup).not.toContain('<img '); observe({ rows, markup, qualification: 'Server-rendered semantic text only; no browser, CSS/layout/native/AT claim.' });
});

check("legacy recorded targets retain omitted scope and show an honest unset disclosure", () => {
  const h = fixture(false), owned = install(h, laneFor(h, null)), rows = buildHumanVariantAutomationChanges({}, {}, owned.project.automationLanes, isDeepStrictEqual);
  expect(Object.hasOwn(rows[0].values.variant!.target, 'samplerZoneId')).toBe(false); const markup = renderToStaticMarkup(createElement(VariantAutomationDetail, { rows })); expect(markup).toContain('Sampler zone ID'); expect(markup).toContain('Not set'); observe({ rows, markup });
});

check("existing DAWproject omission retains the complete scoped lane without mapping it as shared automation", () => {
  const h = install(fixture()), before = structuredClone(h.project), out = dawProjectXml(h.project), omission = out.omissions.find(row => row.kind === 'automation' && row.sourceId === h.lane.id);
  expect(omission).toBeDefined(); expect(omission!.data).toEqual(h.lane); expect(omission!.description).toContain('device automation is not mapped'); expect(h.project).toEqual(before); observe({ omission, xml: out.xml, fallbacks: out.fallbacks, qualification: 'Pure XML/omission mapping only; no archive/file/media/receiving-tool action.' });
});
