import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_REMOVAL_ROOT;
if (!output) throw new Error('Explicit owned Variant zone removal producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual removal capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
      writeFileSync(profile, b, { flag: 'wx' }); files.push({ path: profile, bytes: b.length, sha256: hash(b) });
    }
  });
}
afterAll(() => { writeFileSync(join(root, 'producer-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
function fixture() {
  const project = createProject('song', 'Captured point removal'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
  project.assets[asset.id] = asset; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, name: 'Low', automation: { id: 'zone_first', gain: true } }] };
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
check('explicit removal capture emits only the original point with detached complete Sampler originals', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), capture = model.captureVariantAutomationPointRemovalDraft(r, h.project, h.variant, h.lane.id, h.point.id, true);
  const request = model.variantAutomationPointRemovalRequest(capture, h.project, h.variant); observe({ capture, request });
  expect(request.action).toBe('delete-automation-point'); expect(request.expectedPoint).toEqual(h.point); expect(request.expectedLane.target).toEqual(h.lane.target);
  expect(request.expectedAutomationPointRemoval.samplerZoneDevices).toEqual([h.device]);
  expect(Object.hasOwn(request, 'point')).toBe(false); expect(Object.hasOwn(request, 'operations')).toBe(false); expect(Object.hasOwn(request, 'actor')).toBe(false);
  request.expectedAutomationPointRemoval.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(capture.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6);
});
check('default and incomplete removal capture paths keep scoped points unavailable', () => {
  const h = fixture(), full = review(h), legacy = review(h, false);
  expect(() => model.captureVariantAutomationPointRemovalDraft(full, h.project, h.variant, h.lane.id, h.point.id)).toThrow();
  expect(() => model.captureVariantAutomationPointRemovalDraft(legacy, h.project, h.variant, h.lane.id, h.point.id, true)).toThrow();
  h.device.degraded = true; const unavailable = review(h);
  expect(() => model.captureVariantAutomationPointRemovalDraft(unavailable, h.project, h.variant, h.lane.id, h.point.id, true)).toThrow();
  observe({ full, legacy, unavailable });
});
check('tampered point scope birth and replacement observed project cannot produce a removal', () => {
  const h = fixture(), capture = model.captureVariantAutomationPointRemovalDraft(review(h), h.project, h.variant, h.lane.id, h.point.id, true), before = structuredClone(h.project);
  for (const kind of ['scope', 'point', 'identity', 'birth'] as const) {
    const next = { ...capture, context: structuredClone(capture.context), lane: structuredClone(capture.lane), point: structuredClone(capture.point) };
    if (kind === 'scope') next.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'other_zone';
    if (kind === 'point') next.point.value = 0.6;
    if (kind === 'identity') next.pointId = 'other_point';
    if (kind === 'birth') next.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    expect(() => model.variantAutomationPointRemovalRequest(next, h.project, h.variant)).toThrow(); observe({ kind, next });
  }
  expect(() => model.variantAutomationPointRemovalRequest(capture, structuredClone(h.project), h.variant)).toThrow(); expect(h.project).toEqual(before);
});
check('legacy global removal keeps raw stored originals and other scoped gates remain closed', () => {
  const h = fixture(), r = review(h), capture = model.captureVariantAutomationPointRemovalDraft(r, h.project, h.variant, h.globalLane.id, h.globalPoint.id);
  const request = model.variantAutomationPointRemovalRequest(capture, h.project, h.variant);
  expect(request.expectedPoint.value).toBe(h.globalPoint.value); expect(Object.hasOwn(request.expectedAutomationPointRemoval, 'samplerZoneDevices')).toBe(false);
  const context = common.buildHumanVariantAutomationPointEditContext(h.project, true)!, lane = context.lanes.find(row => row.id === h.lane.id)!;
  expect(common.isHumanVariantAutomationPointEditEligible(context, lane)).toBe(false); expect(common.isHumanVariantAutomationLaneCreationEligible(context, lane.trackId, lane.target)).toBe(false);
  observe({ capture, request, context });
});
