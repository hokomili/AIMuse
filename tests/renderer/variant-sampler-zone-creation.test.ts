import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_CREATION_ROOT;
if (!output) throw new Error('Explicit owned Variant zone creation producer root required.');
const root: string = output;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const declared: { title: string; profile: string }[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
let observations: unknown[] = [];
const observe = (value: unknown) => observations.push(structuredClone(value));
function check(title: string, body: () => void) {
  const profile = join(root, 'profiles', 'producer-' + hash(title).slice(0, 24) + '.json'); declared.push({ title, profile });
  it(title, () => {
    observations = []; let error: string | undefined;
    try { body(); } catch (cause) { error = String(cause); throw cause; }
    finally {
      mkdirSync(join(root, 'profiles'), { recursive: true });
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual creation capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
      writeFileSync(profile, b, { flag: 'wx' }); files.push({ path: profile, bytes: b.length, sha256: hash(b) });
    }
  });
}
afterAll(() => { writeFileSync(join(root, 'producer-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
function fixture() {
  const project = createProject('song', 'Captured zone creation'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
  project.assets[asset.id] = asset; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, name: 'Low', automation: { id: 'zone_first', gain: true } }, { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, name: 'High', automation: { id: 'zone_second', gain: true } }] };
  project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  const globalPoint = { ...entityBase('point'), tick: 0, value: -123.456789012345, curve: 'linear' as const }, globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint }, pointOrder: [globalPoint.id], armed: false, visible: true };
  project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id);
  const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
  const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: project.revision, snapshotAssetId: snapshot.id, automatic: false };
  const variant = { ...entityBase('variant'), name: 'Removal proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: project.revision };
  project.assets[snapshot.id] = snapshot; project.checkpoints[checkpoint.id] = checkpoint; project.variants[variant.id] = variant; validateProjectIntegrity(project);
  observe({ seed: project }); return { project, variant, lane, point, device, globalLane, globalPoint };
}
function review(h: ReturnType<typeof fixture>, full = true): model.VariantReview {
  const p = h.project, expectedProject = model.variantProjectFrame(p), expectedVariant = model.activeVariantFrame(h.variant)!;
  const comparison = { projectId: p.id, variantId: h.variant.id, comparisonCapture: { version: 1 as const, projectId: p.id, projectRevision: p.revision, variantId: h.variant.id, variantRevision: h.variant.revision, stateSha256: hash(JSON.stringify(p)) },
    variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}) } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}
const unusedTarget = (h: ReturnType<typeof fixture>): common.HumanVariantAutomationLaneOriginal['target'] => ({ kind: 'device', deviceId: h.device.id, parameterId: 'gain', samplerZoneId: 'zone_second' });
const laneCapture = (h: ReturnType<typeof fixture>, scoped = true, r = review(h)) => model.captureVariantAutomationLaneCreationDraft(r, h.project, h.variant, h.lane.trackId, unusedTarget(h), scoped);
const pointCapture = (h: ReturnType<typeof fixture>, scoped = true, r = review(h)) => model.captureVariantAutomationPointCreationDraft(r, h.project, h.variant, h.lane.id, scoped);
check('unused scoped target is distinct from shared gain and other zones without opening generic gates', () => {
  const h = fixture(), context = common.buildHumanVariantAutomationPointEditContext(h.project, true)!, target = unusedTarget(h);
  expect(common.isHumanVariantSamplerZoneLaneCreationEligible(context, h.lane.trackId, target)).toBe(true);
  expect(common.isHumanVariantSamplerZoneLaneCreationEligible(context, h.lane.trackId, h.lane.target)).toBe(false);
  expect(common.isHumanVariantSamplerZoneLaneCreationEligible(context, h.lane.trackId, h.globalLane.target)).toBe(false);
  expect(common.isHumanVariantAutomationLaneCreationEligible(context, h.lane.trackId, target)).toBe(false);
  expect(common.isHumanVariantAutomationPointEditEligible(context, context.lanes.find(row => row.id === h.lane.id)!)).toBe(false);
  const native = common.humanVariantSamplerZoneGainParameter(context, h.lane.trackId, target)!;
  expect(native).toMatchObject({ min: -48, max: 12, current: 3 }); expect(native.zone.automation!.id).toBe('zone_second');
  const duplicate = { ...structuredClone(context.lanes[0]), id: 'duplicate_lane', target };
  expect(common.isHumanVariantSamplerZoneLaneCreationEligible({ ...context, lanes: [...context.lanes, duplicate] }, h.lane.trackId, target)).toBe(false);
  observe({ context, native, duplicate });
});
check('explicit creation captures detach complete originals and normalize only scoped point values', () => {
  const h = fixture(), before = structuredClone(h.project), r = review(h), lane = laneCapture(h, true, r), point = pointCapture(h, true, r);
  const lr = model.variantAutomationLaneCreationRequest(lane, h.project, h.variant);
  expect(lr.target).toEqual(unusedTarget(h)); expect(lr.expectedAutomationLaneCreation.samplerZoneDevices).toEqual([h.device]);
  for (const value of [0, 0.6, 1]) {
    const pr = model.variantAutomationPointCreationRequest(point, h.project, h.variant, { tick: 180, value, curve: 'bezier', tension: -0.25 });
    expect(pr.point).toEqual({ tick: 180, value, curve: 'bezier', tension: -0.25 }); expect(Object.hasOwn(pr.point, 'id')).toBe(false);
    expect(pr.expectedAutomationPointCreation.samplerZoneDevices).toEqual([h.device]); observe({ pr });
  }
  for (const value of [-0.0001, 1.0001, Infinity, NaN]) expect(() => model.variantAutomationPointCreationRequest(point, h.project, h.variant, { tick: 0, value, curve: 'linear' })).toThrow();
  expect(lane.review.comparison.variantAutomationPointEditContext).toEqual(r.comparison.variantAutomationPointEditContext);
  expect(point.review.comparison.variantAutomationPointEditContext).toEqual(r.comparison.variantAutomationPointEditContext);
  for (const key of ['actor', 'operations', 'label', 'lane']) expect(Object.hasOwn(lr, key)).toBe(false);
  lr.expectedAutomationLaneCreation.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9;
  expect(h.project).toEqual(before); expect(lane.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ lane, point, lr });
});
check('default missing and unavailable scoped creation refuses without alias or backfill', () => {
  const h = fixture(); expect(() => laneCapture(h, false)).toThrow(); expect(() => pointCapture(h, false)).toThrow();
  expect(() => laneCapture(h, true, review(h, false))).toThrow(); expect(() => pointCapture(h, true, review(h, false))).toThrow();
  const original = structuredClone(h.device);
  for (const fault of ['degraded', 'latency', 'opaque', 'owner', 'missing-zone'] as const) {
    Object.assign(h.device, structuredClone(original));
    if (fault === 'degraded') h.device.degraded = true;
    if (fault === 'latency') h.device.latencySamples = 1;
    if (fault === 'opaque') h.device.stateAssetId = Object.keys(h.project.assets)[0];
    if (fault === 'owner') h.device.trackId = h.project.trackOrder.find(id => id !== h.lane.trackId)!;
    if (fault === 'missing-zone') h.device.sampler!.keyZones!.forEach(zone => { delete zone.automation; });
    expect(() => laneCapture(h)).toThrow(); expect(() => pointCapture(h)).toThrow(); observe({ fault, device: h.device });
  }
});
check('creation producers refuse altered frames originals stable scope birth and replacement observations', () => {
  const h = fixture(), l = laneCapture(h), p = pointCapture(h), before = structuredClone(h.project);
  for (const fault of ['metadata', 'birth', 'scope', 'order'] as const) {
    const lane = { ...l, context: structuredClone(l.context) }, point = { ...p, context: structuredClone(p.context) };
    for (const context of [lane.context, point.context]) {
      if (fault === 'metadata') context.samplerZoneDevices![0].sampler!.keyZones![0].name = 'Altered';
      if (fault === 'birth') context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
      if (fault === 'scope') context.samplerZoneDevices![0].sampler!.keyZones![1].automation!.id = 'replaced_zone';
      if (fault === 'order') context.tracks.find(row => row.id === h.lane.trackId)!.automationLaneIds.reverse();
    }
    expect(() => model.variantAutomationLaneCreationRequest(lane, h.project, h.variant)).toThrow();
    expect(() => model.variantAutomationPointCreationRequest(point, h.project, h.variant, { tick: 180, value: 0.6, curve: 'linear' })).toThrow(); observe({ fault, lane, point });
  }
  expect(() => model.variantAutomationLaneCreationRequest(l, structuredClone(h.project), h.variant)).toThrow();
  expect(() => model.variantAutomationPointCreationRequest(p, structuredClone(h.project), h.variant, { tick: 180, value: 0.6, curve: 'linear' })).toThrow();
  const wrong = { ...p, lane: { ...p.lane, revision: p.lane.revision + 1 } };
  expect(() => model.variantAutomationPointCreationRequest(wrong, h.project, h.variant, { tick: 180, value: 0.6, curve: 'linear' })).toThrow();
  expect(h.project).toEqual(before);
});
check('legacy track and global creation preserve raw finite values and default context shape', () => {
  const h = fixture(), r = review(h), l = model.captureVariantAutomationLaneCreationDraft(r, h.project, h.variant, h.lane.trackId, { kind: 'track', parameter: 'pan' });
  const lr = model.variantAutomationLaneCreationRequest(l, h.project, h.variant), p = model.captureVariantAutomationPointCreationDraft(r, h.project, h.variant, h.globalLane.id);
  const pr = model.variantAutomationPointCreationRequest(p, h.project, h.variant, { tick: 180, value: -123.456789012345, curve: 'hold' });
  expect(pr.point.value).toBe(-123.456789012345); expect(Object.hasOwn(pr.expectedAutomationPointCreation, 'samplerZoneDevices')).toBe(false);
  expect(Object.hasOwn(lr.expectedAutomationLaneCreation, 'samplerZoneDevices')).toBe(false); expect(lr.target).toEqual({ kind: 'track', parameter: 'pan' }); observe({ lr, pr });
});
check('stable zone identities survive reordering while the selected source and unavailable groups stay exact', () => {
  const h = fixture(); h.device.parameters.gain.automatable = false; h.device.bypassed = true; h.device.sampler!.keyZones!.reverse();
  const l = laneCapture(h), p = pointCapture(h), lr = model.variantAutomationLaneCreationRequest(l, h.project, h.variant);
  expect(lr.target).toEqual(unusedTarget(h)); expect(common.humanVariantSamplerZoneGainParameter(l.context, h.lane.trackId, lr.target)!.current).toBe(3);
  expect(p.lane.target).toEqual(h.lane.target); expect(common.isHumanVariantAutomationPointEditEligible(p.context, p.lane)).toBe(false);
  expect(p.context.samplerZoneDevices![0].sampler!.keyZones!.map(zone => zone.automation!.id)).toEqual(['zone_second', 'zone_first']); observe({ l, p, lr });
});
