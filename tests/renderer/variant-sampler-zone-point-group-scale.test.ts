import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_SCALE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone point group scale producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual point-group-scale capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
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
    variantAutomationPointGroupScaleContext: common.buildHumanVariantAutomationPointGroupScaleContext(p), variantAutomationPointGroupMoveContext: common.buildHumanVariantAutomationPointGroupMoveContext(p), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p), variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}) } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}


const authored = (startTick = 480, timeScale = 2, valueScale = -1, valueCenter = -18) => ({ startTick, timeScale, valueScale, valueCenter });
function capture(h: ReturnType<typeof fixture>, ids = [h.point.id, h.lane.pointOrder[0]], scoped = true, r = review(h)) { return model.captureVariantAutomationPointGroupScaleDraft(r, h.project, h.variant, h.lane.id, ids, scoped); }
check('scoped native-center scaling detaches originals and preserves exact identities curves tension and unit multiplier values', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), c = capture(h), request = model.variantAutomationPointGroupScaleRequest(c, h.project, h.variant, authored());
  const preview = common.humanVariantAutomationPointGroupScalePreview(c.context, c.lane, c.pointIds, request.settings, true);
  expect(c.range).toEqual({ min: -48, max: 12, unit: 'dB' }); expect(preview.canonicalUpdatedPointIds).toEqual([h.point.id, h.lane.pointOrder[0]]);
  expect(preview.proposedPoints.find(point => point.sourcePointId === h.point.id)).toMatchObject({ tick: 720, curve: 'bezier', tension: 0.25 }); expect(preview.proposedPoints.find(point => point.sourcePointId === h.point.id)!.value).toBeCloseTo(0.3, 14);
  expect(preview.proposedPoints.find(point => point.sourcePointId === h.lane.pointOrder[0])!.value).toBeCloseTo(0.8, 14);
  const timeOnly = common.humanVariantAutomationPointGroupScalePreview(c.context, c.lane, c.pointIds, authored(60, 0.5, 1, 12), true);
  for (const point of timeOnly.proposedPoints) { expect(point.value).toBe(h.lane.points[point.sourcePointId].value); expect(point.curve).toBe(h.lane.points[point.sourcePointId].curve); expect(point.tension).toBe(h.lane.points[point.sourcePointId].tension); }
  expect(request.expectedAutomationPointGroupScale.samplerZoneDevices).toEqual([h.device]); expect(c.review.comparison.variantAutomationPointGroupScaleContext).toEqual(r.comparison.variantAutomationPointGroupScaleContext);
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap']) expect(Object.hasOwn(request, key)).toBe(false);
  request.expectedAutomationPointGroupScale.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ c, request, preview, timeOnly });
});
check('strict independent native range keeps default gates and refuses clamping collapse collisions no-ops and budgets', () => {
  const h = fixture(), ids = [h.point.id, h.lane.pointOrder[0]];
  expect(() => capture(h, ids, false)).toThrow(); expect(() => capture(h, ids, true, review(h, false))).toThrow();
  for (const selected of [[], [h.point.id, h.point.id], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) expect(() => capture(h, selected)).toThrow();
  Object.assign(h.device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); const c = capture(h);
  expect(() => common.humanVariantAutomationPointGroupScaleRange(c.context, c.lane)).toThrow(); expect(common.isHumanVariantAutomationPointGroupScaleEligible(c.context, c.lane, ids)).toBe(false);
  expect(common.humanVariantAutomationPointGroupScaleRange(c.context, c.lane, true)).toEqual({ min: -48, max: 12, unit: 'dB' });
  const flat = common.humanVariantAutomationPointGroupScalePreview(c.context, c.lane, ids, authored(0, 1, 0, -6), true); expect(flat.changedPointIds).toEqual([h.lane.pointOrder[0]]); expect(flat.proposedPoints.every(point => point.value === h.point.value)).toBe(true);
  for (const settings of [authored(0, 1, 1, -6), authored(120, 1, 1, -6), authored(0, 0.001, 1, -6), authored(0, 1, 10, -18), authored(0, 1, 0, 13), authored(Number.MAX_SAFE_INTEGER, 2, 1, -6), authored(0, 0, 1, -6)]) expect(() => model.variantAutomationPointGroupScaleRequest(c, h.project, h.variant, settings)).toThrow();
  h.lane.revision = Number.MAX_SAFE_INTEGER; const budget = capture(h); expect(() => model.variantAutomationPointGroupScaleRequest(budget, h.project, h.variant, authored())).toThrow(); h.lane.revision = 0;
  h.point.revision = Number.MAX_SAFE_INTEGER; const pointBudget = capture(h); expect(() => model.variantAutomationPointGroupScaleRequest(pointBudget, h.project, h.variant, authored())).toThrow(); observe({ c, flat, budget, pointBudget });
});
check('scaling producers refuse changed selected peer range scope birth and replacement observations', () => {
  const h = fixture(), c = capture(h), before = structuredClone(h.project);
  for (const fault of ['selected', 'peer', 'range', 'scope', 'birth'] as const) {
    const changed = { ...c, context: structuredClone(c.context), lane: structuredClone(c.lane), points: structuredClone(c.points), range: { ...c.range } };
    if (fault === 'selected') changed.points[0].tension = -0.5;
    if (fault === 'peer') changed.lane.points.find(point => point.id === h.lane.pointOrder[2])!.createdBy = 'Different peer';
    if (fault === 'range') changed.range.min = -60;
    if (fault === 'scope') changed.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'different_scope';
    if (fault === 'birth') changed.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    expect(() => model.variantAutomationPointGroupScaleRequest(changed, h.project, h.variant, authored())).toThrow(); observe({ fault, changed });
  }
  expect(() => model.variantAutomationPointGroupScaleRequest(c, structuredClone(h.project), h.variant, authored())).toThrow(); expect(h.project).toEqual(before);
});
check('legacy native global scaling and completed scoped movement property duplication removal stay available', () => {
  const h = fixture(); h.globalPoint.value = 0.1234567890123456;
  const c = model.captureVariantAutomationPointGroupScaleDraft(review(h), h.project, h.variant, h.globalLane.id, [h.globalPoint.id]), request = model.variantAutomationPointGroupScaleRequest(c, h.project, h.variant, authored(60, 1, 1, 0));
  expect(Object.hasOwn(request.expectedAutomationPointGroupScale, 'samplerZoneDevices')).toBe(false); expect(c.range).toEqual({ min: -3, max: 3, unit: 'dB' });
  const preview = common.humanVariantAutomationPointGroupScalePreview(c.context, c.lane, c.pointIds, request.settings);
  expect(preview.proposedPoints).toEqual([{ sourcePointId: h.globalPoint.id, tick: 60, value: h.globalPoint.value, curve: h.globalPoint.curve }]);
  const scoped = capture(h); expect(common.isHumanVariantAutomationPointGroupMoveEligible(scoped.context, scoped.lane, scoped.pointIds, true)).toBe(true); expect(common.isHumanVariantAutomationPointGroupPropertyEligible(scoped.context, scoped.lane, scoped.pointIds, h.point.id, true)).toBe(true); expect(common.isHumanVariantAutomationPointGroupDuplicationEligible(scoped.context, scoped.lane, scoped.pointIds, true)).toBe(true); expect(common.isHumanVariantAutomationPointGroupRemovalEligible(scoped.context, scoped.lane, scoped.pointIds, true)).toBe(true); observe({ c, request, preview, scoped });
});
