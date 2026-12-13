import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_MOVE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone point group move producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual point-group-move capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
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
    variantAutomationPointGroupMoveContext: common.buildHumanVariantAutomationPointGroupMoveContext(p), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p), variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}) } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}


function capture(h: ReturnType<typeof fixture>, ids = [h.point.id, h.lane.pointOrder[0]], scoped = true, r = review(h)) { return model.captureVariantAutomationPointGroupMoveDraft(r, h.project, h.variant, h.lane.id, ids, scoped); }
check('explicit scoped movement detaches full originals and preserves curves tension and exact tick-only values', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), c = capture(h), request = model.variantAutomationPointGroupMoveRequest(c, h.project, h.variant, 60, 0.1);
  const preview = common.humanVariantAutomationPointGroupMovePreview(c.context, c.lane, c.pointIds, request.deltaTicks, request.deltaValue, true);
  expect(preview.canonicalUpdatedPointIds).toEqual([h.point.id, h.lane.pointOrder[0]]); expect(request.pointIds).toEqual([h.point.id, h.lane.pointOrder[0]]);
  for (const point of preview.proposedPoints) { const original = h.lane.points[point.sourcePointId]; expect(point.tick).toBe(original.tick + 60); expect(point.value).toBe(original.value + 0.1); expect(point.curve).toBe(original.curve); expect(point.tension).toBe(original.tension); }
  const ticksOnly = common.humanVariantAutomationPointGroupMovePreview(c.context, c.lane, c.pointIds, 60, 0, true);
  for (const point of ticksOnly.proposedPoints) expect(point.value).toBe(h.lane.points[point.sourcePointId].value);
  expect(request.expectedAutomationPointGroupMove.samplerZoneDevices).toEqual([h.device]); expect(c.review.comparison.variantAutomationPointGroupMoveContext).toEqual(r.comparison.variantAutomationPointGroupMoveContext);
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap']) expect(Object.hasOwn(request, key)).toBe(false);
  request.expectedAutomationPointGroupMove.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ c, request, preview, ticksOnly });
});
check('scoped native bounds ignore valid fixed shared range while default gates collisions no-ops and budgets stay strict', () => {
  const h = fixture(), ids = [h.point.id, h.lane.pointOrder[0]];
  expect(() => capture(h, ids, false)).toThrow(); expect(() => capture(h, ids, true, review(h, false))).toThrow();
  for (const selected of [[], [h.point.id, h.point.id], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) expect(() => capture(h, selected)).toThrow();
  const c = capture(h); expect(common.isHumanVariantAutomationPointGroupMoveValueDeltaAllowed(c.context, c.lane, 0.1)).toBe(true);
  Object.assign(h.device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); const fixed = capture(h);
  expect(common.isHumanVariantAutomationPointGroupMoveValueDeltaAllowed(fixed.context, fixed.lane, 0.1)).toBe(false); expect(common.isHumanVariantAutomationPointGroupMoveValueDeltaAllowed(fixed.context, fixed.lane, 0.1, true)).toBe(true);
  expect(common.isHumanVariantAutomationPointGroupMoveEligible(fixed.context, fixed.lane, ids)).toBe(false);
  const bounded = common.humanVariantAutomationPointGroupMovePreview(fixed.context, fixed.lane, ids, -1000, 1000, true);
  expect(bounded.appliedDeltaTicks).toBe(-0); expect(bounded.appliedDeltaValue).toBe(1 - h.point.value); expect(bounded.proposedPoints.find(point => point.sourcePointId === h.point.id)!.value).toBe(1);
  expect(() => model.variantAutomationPointGroupMoveRequest(fixed, h.project, h.variant, 0, 0)).toThrow(); expect(() => model.variantAutomationPointGroupMoveRequest(fixed, h.project, h.variant, 120, 0)).toThrow();
  h.lane.revision = Number.MAX_SAFE_INTEGER; const budget = capture(h); expect(() => model.variantAutomationPointGroupMoveRequest(budget, h.project, h.variant, 60, 0)).toThrow(); h.lane.revision = 0;
  h.point.revision = Number.MAX_SAFE_INTEGER; const pointBudget = capture(h); expect(() => model.variantAutomationPointGroupMoveRequest(pointBudget, h.project, h.variant, 60, 0)).toThrow(); observe({ c, fixed, bounded, appliedTickIsNegativeZero: Object.is(bounded.appliedDeltaTicks, -0), budget, pointBudget });
});
check('movement producers refuse changed selected peers scope birth and replacement observations', () => {
  const h = fixture(), c = capture(h), before = structuredClone(h.project);
  for (const fault of ['selected', 'peer', 'scope', 'birth'] as const) {
    const changed = { ...c, context: structuredClone(c.context), lane: structuredClone(c.lane), points: structuredClone(c.points) };
    if (fault === 'selected') changed.points[0].tension = -0.5;
    if (fault === 'peer') changed.lane.points.find(point => point.id === h.lane.pointOrder[2])!.createdBy = 'Different peer';
    if (fault === 'scope') changed.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'different_scope';
    if (fault === 'birth') changed.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    expect(() => model.variantAutomationPointGroupMoveRequest(changed, h.project, h.variant, 60, 0)).toThrow(); observe({ fault, changed });
  }
  expect(() => model.variantAutomationPointGroupMoveRequest(c, structuredClone(h.project), h.variant, 60, 0)).toThrow(); expect(h.project).toEqual(before);
});
check('legacy normalized movement and prior explicit scoped property duplication and removal stay available', () => {
  const h = fixture(); h.globalPoint.value = 0.1234567890123456;
  const c = model.captureVariantAutomationPointGroupMoveDraft(review(h), h.project, h.variant, h.globalLane.id, [h.globalPoint.id]), request = model.variantAutomationPointGroupMoveRequest(c, h.project, h.variant, 60, 0);
  expect(Object.hasOwn(request.expectedAutomationPointGroupMove, 'samplerZoneDevices')).toBe(false); const preview = common.humanVariantAutomationPointGroupMovePreview(c.context, c.lane, c.pointIds, request.deltaTicks, request.deltaValue);
  expect(preview.proposedPoints).toEqual([{ sourcePointId: h.globalPoint.id, tick: h.globalPoint.tick + 60, value: h.globalPoint.value, curve: h.globalPoint.curve }]);
  const scoped = capture(h); expect(common.isHumanVariantAutomationPointGroupPropertyEligible(scoped.context, scoped.lane, scoped.pointIds, h.point.id, true)).toBe(true); expect(common.isHumanVariantAutomationPointGroupDuplicationEligible(scoped.context, scoped.lane, scoped.pointIds, true)).toBe(true); expect(common.isHumanVariantAutomationPointGroupRemovalEligible(scoped.context, scoped.lane, scoped.pointIds, true)).toBe(true);
  observe({ c, request, preview, scoped });
});
