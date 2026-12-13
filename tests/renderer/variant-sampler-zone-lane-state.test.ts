import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_LANE_STATE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone lane state producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual lane-state capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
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
function contextOf(request: Extract<common.HumanVariantRequest, { action: 'edit-automation-lane' | 'edit-automation-lane-bypass' }>) {
  return request.action === 'edit-automation-lane' ? request.expectedAutomationLaneEdit : request.expectedAutomationLaneBypassEdit;
}
function capture(h: ReturnType<typeof fixture>, kind: 'flags' | 'bypass', scoped = true, r = review(h)) {
  return kind === 'flags' ? model.captureVariantAutomationLaneEditDraft(r, h.project, h.variant, h.lane.id, scoped) : model.captureVariantAutomationLaneBypassEditDraft(r, h.project, h.variant, h.lane.id, scoped);
}
function packet(h: ReturnType<typeof fixture>, kind: 'flags' | 'bypass', c = capture(h, kind)) {
  return kind === 'flags' ? model.variantAutomationLaneEditRequest(c, h.project, h.variant, { armed: true, visible: false }) : model.variantAutomationLaneBypassEditRequest(c, h.project, h.variant, true);
}
check('both explicit state captures keep separate complete Sampler originals and emit only declared lane settings', () => {
  const h = fixture(), before = structuredClone(h.project), legacy = review(h).comparison.variantAutomationPointEditContext;
  for (const kind of ['flags', 'bypass'] as const) {
    const c = capture(h, kind), request = packet(h, kind, c), context = contextOf(request);
    expect(context.samplerZoneDevices).toEqual([h.device]); expect(c.review.comparison.variantAutomationPointEditContext).toEqual(legacy); expect(c.review.comparison.variantSamplerZoneAutomationPointEditContext).toEqual(context);
    expect(request.expectedLane).toMatchObject({ id: h.lane.id, target: h.lane.target, points: [h.point], armed: false, visible: true });
    if (request.action === 'edit-automation-lane') expect(request.flags).toEqual({ armed: true, visible: false }); else expect(request.bypassed).toBe(true);
    expect(Object.hasOwn(request, 'actor')).toBe(false); expect(Object.hasOwn(request, 'operations')).toBe(false);
    context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ kind, c, request });
  }
});
check('default missing and unavailable scope stay refused and lane removal remains gated', () => {
  const h = fixture();
  for (const kind of ['flags', 'bypass'] as const) {
    expect(() => capture(h, kind, false)).toThrow(); expect(() => capture(h, kind, true, review(h, false))).toThrow();
  }
  expect(() => model.captureVariantAutomationLaneRemovalDraft(review(h), h.project, h.variant, h.lane.id)).toThrow();
  h.device.degraded = true;
  for (const kind of ['flags', 'bypass'] as const) expect(() => capture(h, kind)).toThrow();
  observe({ project: h.project });
});
check('state producers reject tampered scope lane birth and replacement observations without changing data', () => {
  const h = fixture(), before = structuredClone(h.project);
  for (const kind of ['flags', 'bypass'] as const) {
    const c = capture(h, kind);
    for (const fault of ['scope', 'lane', 'birth'] as const) {
      const changed = { ...c, context: structuredClone(c.context), lane: structuredClone(c.lane) };
      if (fault === 'scope') changed.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'other_zone';
      if (fault === 'lane') changed.lane.points[0].value = 0.6;
      if (fault === 'birth') changed.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
      expect(() => packet(h, kind, changed)).toThrow(); observe({ kind, fault, changed });
    }
    if (kind === 'flags') expect(() => model.variantAutomationLaneEditRequest(c, structuredClone(h.project), h.variant, { armed: true, visible: false })).toThrow();
    else expect(() => model.variantAutomationLaneBypassEditRequest(c, structuredClone(h.project), h.variant, true)).toThrow();
  }
  expect(h.project).toEqual(before);
});
check('unchanged flags and unset effective Off remain no-ops while legacy raw global lanes stay supported', () => {
  const h = fixture(), flags = capture(h, 'flags'), bypass = capture(h, 'bypass');
  expect(Object.hasOwn(h.lane, 'bypassed')).toBe(false);
  expect(() => model.variantAutomationLaneEditRequest(flags, h.project, h.variant, { armed: false, visible: true })).toThrow(/Change/);
  expect(() => model.variantAutomationLaneBypassEditRequest(bypass, h.project, h.variant, false)).toThrow(/Change/);
  expect(Object.hasOwn(h.lane, 'bypassed')).toBe(false);
  const r = review(h), c = model.captureVariantAutomationLaneEditDraft(r, h.project, h.variant, h.globalLane.id), request = model.variantAutomationLaneEditRequest(c, h.project, h.variant, { armed: true, visible: false });
  expect(request.expectedLane.points[0].value).toBe(h.globalPoint.value); expect(Object.hasOwn(request.expectedAutomationLaneEdit, 'samplerZoneDevices')).toBe(false);
  observe({ flags, bypass, request });
});
