import { afterAll, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { buildHumanVariantAutomationPointEditContext, buildHumanVariantSamplerZonePointEditComparison, HumanVariantAutomationPointEditContextSchema, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible, isHumanVariantAutomationLaneCreationEligible, humanVariantAutomationPointGroupScaleRange } from '../../src/common/human-variants';
import { DeviceOriginals } from '../../src/renderer/VariantRecordedDeviceOriginals';
const PREFIX = 'scope';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_ROOT;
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
    finally { if (profile) { mkdirSync(join(output!, 'profiles'), { recursive: true }); writeFileSync(profile, encoded({ title, observations, error, qualification: 'New scoped Variant context/resolver/SSR only. Synthetic metadata is never opened. SSR does not qualify browser/layout/native/AT/Main/audio/formal behavior. Non-JSON scalars/own undefined use explicit marker encoding in this observer.' }), { flag: 'wx' }); files.push(metadata(profile)); } }
  });
}
afterAll(() => { if (output) writeFileSync(join(output, PREFIX + '-case-subjects.json'), encoded({ declared, files }), { flag: 'wx' }); });

function fixture(opted = true) {
  const project = createProject('song', 'Captured zone point'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
  device.name = 'Scoped Sampler';
  device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, name: 'Low', gainDb: -6, ...(opted ? { automation: { id: 'zone_first', gain: true as const } } : {}) },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, name: 'High', gainDb: 3, ...(opted ? { automation: { id: 'zone_second', gain: true as const } } : {}) },
  ] };
  project.assets[asset.id] = asset; project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', ...(opted ? { samplerZoneId: 'zone_first' } : {}) }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id); validateProjectIntegrity(project);
  observe({ seed: project }); return { project, owner, device, lane, point };
}
const captured = (h: ReturnType<typeof fixture>) => {
  const context = buildHumanVariantAutomationPointEditContext(h.project, true); if (!context) throw new Error('Expected scoped capture.');
  return { context, lane: context.lanes.find(row => row.id === h.lane.id)! };
};

check('default and unopted captures retain legacy shape without identity generation', () => {
  const h = fixture(), before = structuredClone(h.project), legacy = buildHumanVariantAutomationPointEditContext(h.project)!;
  expect(Object.hasOwn(legacy, 'samplerZoneDevices')).toBe(false); expect(isHumanVariantAutomationPointEditEligible(legacy, legacy.lanes[0])).toBe(false);
  const noOpt = fixture(false), plain = buildHumanVariantAutomationPointEditContext(noOpt.project)!;
  expect(buildHumanVariantSamplerZonePointEditComparison(noOpt.project)).toEqual({}); expect(Object.hasOwn(plain, 'samplerZoneDevices')).toBe(false);
  expect(h.project).toEqual(before); expect(noOpt.device.sampler!.keyZones!.every(zone => zone.automation === undefined)).toBe(true); observe({ legacy, plain });
});
check('explicit scope capture contains complete detached exact Sampler originals', () => {
  const h = fixture(), before = structuredClone(h.project), { context } = captured(h), comparison = buildHumanVariantSamplerZonePointEditComparison(h.project);
  expect(context.samplerZoneDevices).toEqual([h.device]); expect(comparison.variantSamplerZoneAutomationPointEditContext).toEqual(context);
  expect(HumanVariantAutomationPointEditContextSchema.parse(context)).toEqual(context);
  context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -20; context.samplerZoneDevices![0].parameters.gain.name = 'Detached';
  expect(h.project).toEqual(before); observe({ comparison, detached: context });
});
check('scoped native gain ignores narrowed nonautomatable shared bounds and permits bypassed editing', () => {
  const h = fixture(); Object.assign(h.device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); h.device.bypassed = true;
  const { context, lane } = captured(h), p = humanVariantSamplerZoneGainParameter(context, h.owner.id, lane.target);
  expect(p).toMatchObject({ min: -48, max: 12, unit: 'dB', current: -6, zoneIndex: 0 }); expect(p?.device.bypassed).toBe(true);
  expect(isHumanVariantSamplerZonePointEditEligible(context, lane)).toBe(true); expect(isHumanVariantAutomationPointEditEligible(context, lane)).toBe(false);
  delete h.device.sampler!.keyZones![0].gainDb; const missing = captured(h); expect(humanVariantSamplerZoneGainParameter(missing.context, h.owner.id, missing.lane.target)?.current).toBe(0); observe({ context, p, missing: missing.context });
});
check('missing scope and unavailable recorded descriptors never alias shared gain', () => {
  const h = fixture(), results: unknown[] = [];
  for (const mode of ['degraded', 'latency', 'opaque', 'wrong format', 'wrong kind', 'missing optin'] as const) {
    const p = structuredClone(h.project), d = p.devices[h.device.id];
    if (mode === 'degraded') d.degraded = true; if (mode === 'latency') d.latencySamples = 1; if (mode === 'opaque') d.stateAssetId = 'opaque';
    if (mode === 'wrong format') d.format = 'missing'; if (mode === 'wrong kind') d.builtinKind = 'drum-rack'; if (mode === 'missing optin') delete d.sampler!.keyZones![0].automation;
    const context = buildHumanVariantAutomationPointEditContext(p, true), lane = context?.lanes.find(row => row.id === h.lane.id);
    expect(lane && context ? isHumanVariantSamplerZonePointEditEligible(context, lane) : false).toBe(false); results.push({ mode, context });
  }
  const { context, lane } = captured(h), target = lane.target; if (target.kind !== 'device') throw new Error('Expected device.');
  expect(humanVariantSamplerZoneGainParameter(context, h.owner.id, { ...target, samplerZoneId: 'missing' })).toBeUndefined();
  expect(humanVariantSamplerZoneGainParameter(context, h.owner.id, { ...target, parameterId: 'attack' })).toBeUndefined(); observe({ descriptorOnlyUnavailableContexts: results });
});
check('strict optional originals reject duplicate devices and mismatched frames or settings', () => {
  const h = fixture(), { context } = captured(h), rejected: unknown[] = [];
  for (const mode of ['duplicate', 'revision', 'birth', 'parameter', 'metadata', 'unknown'] as const) {
    const c = structuredClone(context), d = c.samplerZoneDevices![0];
    if (mode === 'duplicate') c.samplerZoneDevices!.push(structuredClone(d)); if (mode === 'revision') d.revision++;
    if (mode === 'birth') d.createdAt = '2000-01-01T00:00:00.000Z'; if (mode === 'parameter') d.parameters.gain.value = -1;
    if (mode === 'metadata') Object.assign(d.sampler!.keyZones![0].automation!, { gain: false }); if (mode === 'unknown') Object.assign(d, { authority: true });
    expect(HumanVariantAutomationPointEditContextSchema.safeParse(c).success).toBe(false); rejected.push({ mode, c });
  } observe({ rejected });
});
check('stable zone binding follows reorder and remains separate across device identities', () => {
  const h = fixture(), second = structuredClone(h.device); second.id = entityBase('device').id; second.name = 'Independent Sampler'; second.sampler!.keyZones![0].gainDb = 3;
  h.project.devices[second.id] = second; h.owner.deviceIds.push(second.id); h.device.sampler!.keyZones!.reverse(); validateProjectIntegrity(h.project);
  const { context, lane } = captured(h), target = lane.target; if (target.kind !== 'device') throw new Error('Expected device.');
  const a = humanVariantSamplerZoneGainParameter(context, h.owner.id, target), b = humanVariantSamplerZoneGainParameter(context, h.owner.id, { ...target, deviceId: second.id });
  expect(a).toMatchObject({ current: -6, zoneIndex: 1 }); expect(b).toMatchObject({ current: 3, zoneIndex: 0 }); expect(a?.zone.automation?.id).toBe(b?.zone.automation?.id); observe({ context, a, b });
});
check('only an exact normalized existing point lane gains the new eligibility', () => {
  const h = fixture(), { context, lane } = captured(h); expect(isHumanVariantSamplerZonePointEditEligible(context, lane)).toBe(true);
  const changed = structuredClone(lane); changed.points[0].tick++; expect(isHumanVariantSamplerZonePointEditEligible(context, changed)).toBe(false);
  const invalid = structuredClone(context); invalid.lanes[0].points[0].value = 1.1; expect(isHumanVariantSamplerZonePointEditEligible(invalid, invalid.lanes[0])).toBe(false);
  expect(isHumanVariantAutomationPointEditEligible(context, lane)).toBe(false); expect(isHumanVariantAutomationLaneCreationEligible(context, h.owner.id, lane.target)).toBe(false);
  expect(() => humanVariantAutomationPointGroupScaleRange(context, lane)).toThrow(/unavailable/); observe({ context, changed, invalid, otherActionsRemainUnavailable: true });
});
check('existing saved-device disclosure renders complete zone automation as inert text', () => {
  const h = fixture(); h.device.sampler!.keyZones![0].automation!.id = '<img src=x onerror=alert(1)>'; h.lane.target = { kind: 'device', deviceId: h.device.id, parameterId: 'gain', samplerZoneId: '<img src=x onerror=alert(1)>' };
  const { context } = captured(h), markup = renderToStaticMarkup(createElement(DeviceOriginals, { device: context.samplerZoneDevices![0], position: 1 }));
  expect(markup).toContain('Saved Sampler settings'); expect(markup).toContain('Automation'); expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;'); expect(markup).not.toContain('<img ');
  observe({ context, markup, qualification: 'Existing pure recursive DeviceOriginals semantic SSR only, no layout/browser/native acceptance.' });
});
