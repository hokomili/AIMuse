import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_REMOVAL_ROOT;
if (!output) throw new Error('Explicit owned Variant zone point group removal producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual point-group-removal capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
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
  const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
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
    variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p), variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}) } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}

function capture(h: ReturnType<typeof fixture>, pointIds = [h.lane.pointOrder[2], h.lane.pointOrder[0]], scoped = true, r = review(h)) { return model.captureVariantAutomationPointGroupRemovalDraft(r, h.project, h.variant, h.lane.id, pointIds, scoped); }
check('explicit scoped group removal captures caller order full originals and recorded-order preview without authority', () => {
  const h = fixture(), before = structuredClone(h.project), r = review(h), c = capture(h), request = model.variantAutomationPointGroupRemovalRequest(c, h.project, h.variant), preview = common.humanVariantAutomationPointGroupRemovalPreview(c.lane, c.pointIds);
  expect(request.action).toBe('delete-automation-points'); expect(request.pointIds).toEqual([h.lane.pointOrder[2], h.lane.pointOrder[0]]);
  expect(preview.canonicalRemovedPointIds).toEqual([h.lane.pointOrder[0], h.lane.pointOrder[2]]); expect(preview.remainingPoints).toEqual([h.point]); expect(preview.remainingPointOrder).toEqual([h.point.id]); expect(preview.canonicalLaneRevisionIncrement).toBe(2); expect(preview.canonicalTouchedPointCount).toBe(0);
  expect(request.expectedAutomationPointGroupRemoval.samplerZoneDevices).toEqual([h.device]); expect(c.review.comparison.variantAutomationPointGroupRemovalContext).toEqual(r.comparison.variantAutomationPointGroupRemovalContext);
  for (const key of ['actor', 'operations', 'label', 'point']) expect(Object.hasOwn(request, key)).toBe(false);
  request.expectedAutomationPointGroupRemoval.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ c, request, preview });
});
check('default unavailable selections and full lane revision budget keep scoped group removal gated', () => {
  const h = fixture(), ids = [h.lane.pointOrder[2], h.lane.pointOrder[0]];
  expect(() => capture(h, ids, false)).toThrow(); expect(() => capture(h, ids, true, review(h, false))).toThrow();
  for (const selected of [[], [ids[0], ids[0]], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) expect(() => capture(h, selected)).toThrow();
  const context = common.buildHumanVariantAutomationPointEditContext(h.project, true)!, lane = context.lanes.find(row => row.id === h.lane.id)!;
  expect(common.isHumanVariantAutomationPointGroupRemovalEligible(context, lane, ids)).toBe(false); expect(common.isHumanVariantAutomationPointGroupRemovalEligible(context, lane, ids, true)).toBe(true);
  h.lane.revision = Number.MAX_SAFE_INTEGER - 1; expect(() => capture(h, ids)).toThrow(); h.lane.revision = 0;
  h.lane.points[ids[0]].revision = Number.MAX_SAFE_INTEGER; expect(() => capture(h, ids)).not.toThrow();
  h.device.degraded = true; expect(() => capture(h, ids)).toThrow(); observe({ context, lane, ids, project: h.project });
});
check('group removal rejects altered selected peers scope birth and replacement observations', () => {
  const h = fixture(), c = capture(h), before = structuredClone(h.project);
  for (const fault of ['selected', 'peer', 'scope', 'birth', 'order'] as const) {
    const changed = { ...c, context: structuredClone(c.context), lane: structuredClone(c.lane), points: structuredClone(c.points) };
    if (fault === 'selected') changed.points[0].value = 0.4;
    if (fault === 'peer') changed.lane.points.find(point => point.id === h.point.id)!.createdBy = 'Different original';
    if (fault === 'scope') changed.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'different_scope';
    if (fault === 'birth') changed.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'order') changed.lane.pointOrder.reverse();
    expect(() => model.variantAutomationPointGroupRemovalRequest(changed, h.project, h.variant)).toThrow(); observe({ fault, changed });
  }
  expect(() => model.variantAutomationPointGroupRemovalRequest(c, structuredClone(h.project), h.variant)).toThrow(); expect(h.project).toEqual(before);
});
check('legacy raw global group removal retains exact default context and literal originals', () => {
  const h = fixture(), c = model.captureVariantAutomationPointGroupRemovalDraft(review(h), h.project, h.variant, h.globalLane.id, [h.globalPoint.id]), request = model.variantAutomationPointGroupRemovalRequest(c, h.project, h.variant), preview = common.humanVariantAutomationPointGroupRemovalPreview(c.lane, c.pointIds);
  expect(request.expectedLane.points[0]).toEqual(h.globalPoint); expect(preview.removedPoints[0].value).toBe(-123.456789012345);
  expect(Object.hasOwn(request.expectedAutomationPointGroupRemoval, 'samplerZoneDevices')).toBe(false); expect(preview.remainingPointCount).toBe(0); observe({ c, request, preview });
});
