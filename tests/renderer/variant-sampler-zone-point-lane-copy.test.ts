import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { automationClipboardTarget } from '../../src/renderer/automation-duplication';
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_LANE_COPY_ROOT;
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual paired scope lane-copy capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
      writeFileSync(profile, b, { flag: 'wx' }); files.push({ path: profile, bytes: b.length, sha256: hash(b) });
    }
  });
}
afterAll(() => { writeFileSync(join(root, 'producer-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
function fixture() {
  const project = createProject('song', 'Captured lane transfer'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler'), utility = makeBuiltinDevice(owner.id, 'utility');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
  project.assets[asset.id] = asset; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  device.name = 'Scoped Sampler'; device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, name: 'Low', automation: { id: 'zone_first', gain: true } },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, name: 'High', automation: { id: 'zone_second', gain: true } },
  ] };
  project.devices[device.id] = device; project.devices[utility.id] = utility; owner.deviceIds.push(device.id, utility.id);
  const first = { ...entityBase('point'), revision: Number.MAX_SAFE_INTEGER, createdBy: 'Original creator', updatedBy: 'Original editor', tick: 0, value: 0.2, curve: 'hold' as const };
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point, [last.id]: last, [first.id]: first }, pointOrder: [first.id, point.id, last.id], armed: false, visible: true };
  const destinationPoint = { ...entityBase('point'), revision: Number.MAX_SAFE_INTEGER, tick: 300, value: 0.1234567890123456, curve: 'hold' as const }, destination: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_second' }, points: { [destinationPoint.id]: destinationPoint }, pointOrder: [destinationPoint.id], armed: true, visible: false, bypassed: false };
  const globalFirst = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, globalPoint = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, globalLast = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: utility.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint, [globalLast.id]: globalLast, [globalFirst.id]: globalFirst }, pointOrder: [globalFirst.id, globalPoint.id, globalLast.id], armed: false, visible: true };
  for (const row of [lane, destination, globalLane]) { project.automationLanes[row.id] = row; owner.automationLaneIds.push(row.id); }
  const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
  const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: project.revision, snapshotAssetId: snapshot.id, automatic: false };
  const variant = { ...entityBase('variant'), name: 'Lane transfer proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: project.revision };
  project.assets[snapshot.id] = snapshot; project.checkpoints[checkpoint.id] = checkpoint; project.variants[variant.id] = variant; validateProjectIntegrity(project);
  return { project, variant, owner, device, utility, lane, point, first, last, destination, destinationPoint, globalLane, globalPoint };
}
function review(h: ReturnType<typeof fixture>, full = true): model.VariantReview {
  const p = h.project, expectedProject = model.variantProjectFrame(p), expectedVariant = model.activeVariantFrame(h.variant)!;
  const comparison = { projectId: p.id, variantId: h.variant.id, comparisonCapture: { version: 1 as const, projectId: p.id, projectRevision: p.revision, variantId: h.variant.id, variantRevision: h.variant.revision, stateSha256: hash(JSON.stringify(p)) },
    variantAutomationPointLaneCopyContext: common.buildHumanVariantAutomationPointLaneCopyContext(p, lane => automationClipboardTarget(p, lane)), ...(full ? common.buildHumanVariantSamplerZonePointEditComparison(p) : {}),
  } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}

function capture(h: ReturnType<typeof fixture>, source = h.lane, destination = h.destination, ids = [h.point.id, h.first.id], full = true, r = review(h)) { return model.captureVariantAutomationPointLaneCopyDraft(r, h.project, h.variant, source.id, destination.id, ids, full); }
check('paired scope copy captures detached full originals and exact canonical musical values without identity authority', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), c = capture(h), request = model.variantAutomationPointLaneCopyRequest(c, h.project, h.variant, 480);
  const preview = common.humanVariantAutomationPointLaneCopyPreview(c.context, c.sourceLane, c.destinationLane, c.pointIds, 480, true);
  expect(c.review.comparison.variantAutomationPointLaneCopyContext).toEqual(r.comparison.variantAutomationPointLaneCopyContext); expect(c.context.automation.samplerZoneDevices).toEqual([h.device]);
  expect(preview.sourceRange).toEqual({ min: -48, max: 12, unit: 'dB' }); expect(preview.destinationRange).toEqual(preview.sourceRange); expect(preview.canonicalSourcePointIds).toEqual([h.first.id, h.point.id]); expect(preview.sourcePointIds).toEqual([h.point.id, h.first.id]);
  for (const point of preview.proposedPoints) { const source = h.lane.points[point.sourcePointId]; expect(point).toMatchObject({ sourcePointId: source.id, tick: 480 + source.tick, value: source.value, curve: source.curve }); expect(point.tension).toBe(source.tension); }
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap']) expect(Object.hasOwn(request, key)).toBe(false);
  request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; expect(h.project).toEqual(before); expect(c.context.automation.samplerZoneDevices![0].sampler!.keyZones![0].gainDb).toBe(-6); expect(c.sourceLane.points.find(point => point.id === h.first.id)!.revision).toBe(Number.MAX_SAFE_INTEGER);
  observe({ before, c, request, preview });
});
check('strict scope defaults full projections capabilities selections budgets and safe destination spans remain guarded', () => {
  const h = fixture(); expect(() => capture(h, h.lane, h.destination, [h.point.id], false)).toThrow(); expect(() => capture(h, h.lane, h.destination, [h.point.id], true, review(h, false))).toThrow();
  const r = review(h), c = capture(h); expect(common.isHumanVariantAutomationPointLaneCopyEligible(c.context, c.sourceLane, c.destinationLane, c.pointIds)).toBe(false);
  for (const selected of [[], [h.point.id, h.point.id], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) expect(() => capture(h, h.lane, h.destination, selected)).toThrow(); expect(() => capture(h, h.lane, h.lane)).toThrow();
  for (const value of [null, {}, { samplerZoneDevices: [] }]) { const broken = { ...r, comparison: { ...r.comparison, variantSamplerZoneAutomationPointEditContext: value } } as unknown as model.VariantReview; expect(() => capture(h, h.lane, h.destination, [h.point.id], true, broken)).toThrow(); }
  const mismatch = { ...r, comparison: { ...r.comparison, variantSamplerZoneAutomationPointEditContext: structuredClone(r.comparison.variantSamplerZoneAutomationPointEditContext!) } }; mismatch.comparison.variantSamplerZoneAutomationPointEditContext.tracks[0].name = 'Other frame'; expect(() => capture(h, h.lane, h.destination, [h.point.id], true, mismatch)).toThrow();
  const forged = { ...r, comparison: { ...r.comparison, variantAutomationPointLaneCopyContext: structuredClone(r.comparison.variantAutomationPointLaneCopyContext!) } }, parameter = forged.comparison.variantAutomationPointLaneCopyContext.transferTargets.find(row => row.laneId === h.lane.id)!.parameter;
  if (!parameter || typeof parameter === 'string') throw new Error('Expected device transfer parameter.'); parameter.min = -24; expect(() => capture(h, h.lane, h.destination, [h.point.id], true, forged)).toThrow();
  expect(() => model.variantAutomationPointLaneCopyRequest(c, h.project, h.variant, 300)).toThrow(); expect(() => model.variantAutomationPointLaneCopyRequest(c, h.project, h.variant, Number.MAX_SAFE_INTEGER)).toThrow();
  const endpoint = common.humanVariantAutomationPointLaneCopyPreview(c.context, c.sourceLane, c.destinationLane, c.pointIds, Number.MAX_SAFE_INTEGER - 120, true); expect(endpoint.proposedEndTick).toBe(Number.MAX_SAFE_INTEGER);
  h.destination.revision = Number.MAX_SAFE_INTEGER - 1; expect(() => capture(h)).toThrow(); observe({ c, mismatch, forged, endpoint });
});
check('existing native conversion supports both scoped directions without clamping and equal ranges retain exact normalized values', () => {
  const h = fixture(), c = capture(h, h.lane, h.globalLane), p = common.humanVariantAutomationPointLaneCopyPreview(c.context, c.sourceLane, c.destinationLane, c.pointIds, 480, true);
  expect(p.sourceRange).toEqual({ min: -48, max: 12, unit: 'dB' }); expect(p.destinationRange).toEqual({ min: -48, max: 24, unit: 'dB' });
  for (const row of p.linkedValues) expect(row.destinationNativeValue).toBeCloseTo(row.sourceNativeValue, 12);
  expect(p.proposedPoints.find(point => point.sourcePointId === h.first.id)!.value).toBe(1 / 6);
  const ids = [h.globalPoint.id, h.globalLane.pointOrder[0]], reverse = capture(h, h.globalLane, h.destination, ids), rp = common.humanVariantAutomationPointLaneCopyPreview(reverse.context, reverse.sourceLane, reverse.destinationLane, reverse.pointIds, 480, true);
  for (const row of rp.linkedValues) expect(row.destinationNativeValue).toBeCloseTo(row.sourceNativeValue, 12);
  expect(() => capture(h, h.globalLane, h.destination, [...h.globalLane.pointOrder])).toThrow();
  Object.assign(h.device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); h.device.bypassed = true; const independent = capture(h), equal = common.humanVariantAutomationPointLaneCopyPreview(independent.context, independent.sourceLane, independent.destinationLane, independent.pointIds, 0, true);
  expect(equal.proposedPoints.map(point => point.value)).toEqual(independent.pointIds.map(id => h.lane.points[id].value)); observe({ c, p, reverse, rp, independent, equal });
});
check('paired selected peer device capability birth and missing full observations refuse captured transfer', () => {
  const h = fixture(), c = capture(h), before = structuredClone(h.project);
  for (const fault of ['selected', 'sourcePeer', 'destinationPeer', 'device', 'birth', 'capability'] as const) {
    const changed = { ...c, context: structuredClone(c.context), sourceLane: structuredClone(c.sourceLane), destinationLane: structuredClone(c.destinationLane), points: structuredClone(c.points) };
    if (fault === 'selected') changed.points[0].tension = -0.5;
    if (fault === 'sourcePeer') changed.sourceLane.points.find(point => point.id === h.last.id)!.createdBy = 'Other source';
    if (fault === 'destinationPeer') changed.destinationLane.points[0].createdBy = 'Other destination';
    if (fault === 'device') changed.context.automation.samplerZoneDevices![0].sampler!.keyZones![1].name = 'Changed destination zone';
    if (fault === 'birth') changed.context.automation.samplerZoneDevices![0].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'capability') changed.context.transferTargets.find(row => row.laneId === h.destination.id)!.parameter = null;
    expect(() => model.variantAutomationPointLaneCopyRequest(changed, h.project, h.variant, 480)).toThrow(); observe({ fault, changed });
  }
  const missing = { ...c, review: { ...c.review, comparison: { ...c.review.comparison } } }; delete missing.review.comparison.variantSamplerZoneAutomationPointEditContext; expect(() => model.variantAutomationPointLaneCopyRequest(missing, h.project, h.variant, 480)).toThrow(); expect(h.project).toEqual(before);
});
check('ordinary no-Sampler lane copy keeps explicit generic fallback legacy context and default native contract', () => {
  const h = fixture(); delete h.project.devices[h.device.id]; h.owner.deviceIds = h.owner.deviceIds.filter(id => id !== h.device.id);
  for (const lane of [h.lane, h.destination]) { delete h.project.automationLanes[lane.id]; h.owner.automationLaneIds = h.owner.automationLaneIds.filter(id => id !== lane.id); }
  const utility = makeBuiltinDevice(h.owner.id, 'utility'); h.project.devices[utility.id] = utility; h.owner.deviceIds.push(utility.id); const destination = { ...structuredClone(h.destination), target: { kind: 'device' as const, deviceId: utility.id, parameterId: 'gain' } }; h.project.automationLanes[destination.id] = destination; h.owner.automationLaneIds.push(destination.id); validateProjectIntegrity(h.project);
  const ids = [h.globalPoint.id, h.globalLane.pointOrder[0]], r = review(h), c = capture(h, h.globalLane, destination, ids, true, r), legacy = capture(h, h.globalLane, destination, ids, false, r);
  expect(common.buildHumanVariantSamplerZonePointEditComparison(h.project)).toEqual({}); expect(c.context).toEqual(legacy.context); expect(Object.hasOwn(c.context.automation, 'samplerZoneDevices')).toBe(false); expect(model.variantAutomationPointLaneCopyRequest(c, h.project, h.variant, 480)).toEqual(model.variantAutomationPointLaneCopyRequest(legacy, h.project, h.variant, 480)); observe({ c, legacy });
});
