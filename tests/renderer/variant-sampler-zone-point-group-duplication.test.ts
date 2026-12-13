import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_DUPLICATION_ROOT;
if (!output) throw new Error('Explicit owned Variant zone point group duplication producer root required.');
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual point-group-duplication capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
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
    variantAutomationPointGroupDuplicationContext: common.buildHumanVariantAutomationPointGroupDuplicationContext(p), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p), variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}) } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}


function capture(h: ReturnType<typeof fixture>, ids = [h.point.id, h.lane.pointOrder[0]], scoped = true, r = review(h)) { return model.captureVariantAutomationPointGroupDuplicationDraft(r, h.project, h.variant, h.lane.id, ids, scoped); }
check('scoped duplication captures detached full originals and previews exact spacing levels curves and tension without identity authority', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), c = capture(h), request = model.variantAutomationPointGroupDuplicationRequest(c, h.project, h.variant, 480);
  const preview = common.humanVariantAutomationPointGroupDuplicationPreview(c.context, c.lane, c.pointIds, request.destinationTick, true);
  expect(request.pointIds).toEqual([h.point.id, h.lane.pointOrder[0]]); expect(preview.canonicalSourcePointIds).toEqual([h.lane.pointOrder[0], h.point.id]);
  expect(preview.proposedPoints).toEqual([{ sourcePointId: h.point.id, tick: 600, value: h.point.value, curve: h.point.curve, tension: h.point.tension }, { sourcePointId: h.lane.pointOrder[0], tick: 480, value: h.lane.points[h.lane.pointOrder[0]].value, curve: 'hold' }]);
  expect(preview.canonicalNewPointCount).toBe(2); expect(preview.canonicalNewPointRevision).toBe(0); expect(preview.canonicalTouchedPointCount).toBe(0); expect(preview.canonicalLaneRevisionIncrement).toBe(2);
  expect(request.expectedAutomationPointGroupDuplication.samplerZoneDevices).toEqual([h.device]); expect(c.review.comparison.variantAutomationPointGroupDuplicationContext).toEqual(r.comparison.variantAutomationPointGroupDuplicationContext);
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap', 'target']) expect(Object.hasOwn(request, key)).toBe(false);
  request.expectedAutomationPointGroupDuplication.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); observe({ c, request, preview });
});
check('default scope selection collisions span bounds and full lane budget remain strict while source revisions stay untouched', () => {
  const h = fixture(), ids = [h.point.id, h.lane.pointOrder[0]]; expect(() => capture(h, ids, false)).toThrow(); expect(() => capture(h, ids, true, review(h, false))).toThrow();
  for (const selected of [[], [h.point.id, h.point.id], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) expect(() => capture(h, selected)).toThrow();
  const c = capture(h); for (const destination of [-1, 0.5, Infinity, NaN, 0, 120, Number.MAX_SAFE_INTEGER]) expect(() => model.variantAutomationPointGroupDuplicationRequest(c, h.project, h.variant, destination)).toThrow();
  const maximum = Number.MAX_SAFE_INTEGER - 120; expect(() => model.variantAutomationPointGroupDuplicationRequest(c, h.project, h.variant, maximum)).not.toThrow();
  h.lane.points[h.point.id].revision = Number.MAX_SAFE_INTEGER; expect(() => capture(h)).not.toThrow(); h.lane.revision = Number.MAX_SAFE_INTEGER - 1; expect(() => capture(h)).toThrow(); h.lane.revision = 0;
  h.lane.points[h.lane.pointOrder[0]].tick = h.point.tick; expect(() => capture(h)).toThrow(); observe({ c, maximum, project: h.project });
});
check('duplication producers reject changed selected peer scope birth and replacement observations', () => {
  const h = fixture(), c = capture(h), before = structuredClone(h.project);
  for (const fault of ['selected', 'peer', 'scope', 'birth'] as const) {
    const changed = { ...c, context: structuredClone(c.context), lane: structuredClone(c.lane), points: structuredClone(c.points) };
    if (fault === 'selected') changed.points[0].tension = -0.5;
    if (fault === 'peer') changed.lane.points.find(point => point.id === h.lane.pointOrder[2])!.createdBy = 'Different peer';
    if (fault === 'scope') changed.context.samplerZoneDevices![0].sampler!.keyZones![0].automation!.id = 'different_scope';
    if (fault === 'birth') changed.context.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    expect(() => model.variantAutomationPointGroupDuplicationRequest(changed, h.project, h.variant, 480)).toThrow(); observe({ fault, changed });
  }
  expect(() => model.variantAutomationPointGroupDuplicationRequest(c, structuredClone(h.project), h.variant, 480)).toThrow(); expect(h.project).toEqual(before);
});
check('legacy normalized global duplication and default context keep exact preview while generic scoped gates stay off', () => {
  const h = fixture(); h.globalPoint.value = 0.1234567890123456;
  const c = model.captureVariantAutomationPointGroupDuplicationDraft(review(h), h.project, h.variant, h.globalLane.id, [h.globalPoint.id]), request = model.variantAutomationPointGroupDuplicationRequest(c, h.project, h.variant, 480);
  const preview = common.humanVariantAutomationPointGroupDuplicationPreview(c.context, c.lane, c.pointIds, request.destinationTick);
  expect(preview.proposedPoints).toEqual([{ sourcePointId: h.globalPoint.id, tick: 480, value: h.globalPoint.value, curve: h.globalPoint.curve }]); expect(Object.hasOwn(request.expectedAutomationPointGroupDuplication, 'samplerZoneDevices')).toBe(false);
  const scoped = capture(h); expect(common.isHumanVariantAutomationPointGroupDuplicationEligible(scoped.context, scoped.lane, scoped.pointIds)).toBe(false); expect(common.isHumanVariantAutomationPointGroupMoveEligible(scoped.context, scoped.lane, scoped.pointIds)).toBe(false); observe({ c, request, preview, scoped });
});
