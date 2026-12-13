import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
const output = process.env.AIMUSE_VARIANT_GENERIC_AUTOMATION_GROUP_FALLBACK_ROOT;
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
      const b = Buffer.from(JSON.stringify({ title, observations, error, qualification: 'Actual five generic group fallback capture/producer over Core-valid metadata-only fixture and synthetic comparison frames, not server opaque admission or readable media/snapshot. No Main/browser/native/audio/formal.' }, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n');
      writeFileSync(profile, b, { flag: 'wx' }); files.push({ path: profile, bytes: b.length, sha256: hash(b) });
    }
  });
}
afterAll(() => { writeFileSync(join(root, 'producer-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
const kinds = ['move', 'scale', 'duplicate', 'property', 'remove'] as const;
type Kind = typeof kinds[number];
type GenericSource = { project: ReturnType<typeof createProject>; variant: ReturnType<typeof createProject>['variants'][string]; lane: AutomationLane; point: AutomationLane['points'][string] };
const contextFields = { move: 'expectedAutomationPointGroupMove', scale: 'expectedAutomationPointGroupScale', duplicate: 'expectedAutomationPointGroupDuplication', property: 'expectedAutomationPointGroupProperty', remove: 'expectedAutomationPointGroupRemoval' } as const;
function contextOf(kind: Kind, request: common.HumanVariantRequest) { return (request as unknown as Record<string, unknown>)[contextFields[kind]] as NonNullable<ReturnType<typeof common.buildHumanVariantAutomationPointEditContext>>; }
function captureRequest(kind: Kind, h: GenericSource, r: model.VariantReview, scoped = true, mutate?: (captured: { review: model.VariantReview }) => void) {
  const ids = [h.point.id, h.lane.pointOrder[0]], { project, variant } = h;
  const finish = <T extends { review: model.VariantReview }>(captured: T, make: (value: T) => common.HumanVariantRequest) => { mutate?.(captured); return { captured, request: make(captured) }; };
  if (kind === 'move') return finish(model.captureVariantAutomationPointGroupMoveDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupMoveRequest(c, project, variant, 60, 0));
  if (kind === 'scale') return finish(model.captureVariantAutomationPointGroupScaleDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupScaleRequest(c, project, variant, { startTick: 480, timeScale: 1, valueScale: 1, valueCenter: 0 }));
  if (kind === 'duplicate') return finish(model.captureVariantAutomationPointGroupDuplicationDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupDuplicationRequest(c, project, variant, 480));
  if (kind === 'property') return finish(model.captureVariantAutomationPointGroupPropertyDraft(r, project, variant, h.lane.id, ids, h.point.id, scoped), c => model.variantAutomationPointGroupPropertyRequest(c, project, variant, { kind: 'curve', value: 'hold' }));
  return finish(model.captureVariantAutomationPointGroupRemovalDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupRemovalRequest(c, project, variant));
}

function fixture() {
  const project = createProject('song', 'Generic groups without Sampler'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'utility');
  project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
  const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [first.id]: first, [point.id]: point, [last.id]: last }, pointOrder: [first.id, point.id, last.id], armed: false, visible: true };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
  const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: project.revision, snapshotAssetId: snapshot.id, automatic: false };
  const variant = { ...entityBase('variant'), name: 'Generic proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: project.revision };
  project.assets[snapshot.id] = snapshot; project.checkpoints[checkpoint.id] = checkpoint; project.variants[variant.id] = variant; validateProjectIntegrity(project);
  return { project, variant, lane, point, device };
}
function review(h: GenericSource, full = false): model.VariantReview {
  const p = h.project, expectedProject = model.variantProjectFrame(p), expectedVariant = model.activeVariantFrame(h.variant)!;
  const comparison = { projectId: p.id, variantId: h.variant.id, comparisonCapture: { version: 1 as const, projectId: p.id, projectRevision: p.revision, variantId: h.variant.id, variantRevision: h.variant.revision, stateSha256: hash(JSON.stringify(p)) },
    variantAutomationPointGroupMoveContext: common.buildHumanVariantAutomationPointGroupMoveContext(p), variantAutomationPointGroupScaleContext: common.buildHumanVariantAutomationPointGroupScaleContext(p), variantAutomationPointGroupDuplicationContext: common.buildHumanVariantAutomationPointGroupDuplicationContext(p), variantAutomationPointGroupPropertyContext: common.buildHumanVariantAutomationPointGroupPropertyContext(p), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p),
    ...(full ? { variantSamplerZoneAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p, true) } : common.buildHumanVariantSamplerZonePointEditComparison(p)),
  } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}

check('all five generic group captures use legacy originals when the actual optional Sampler builder omits full data', () => {
  const h = fixture(), r = review(h), before = structuredClone(h.project), results: { kind: Kind; success: boolean; error?: string }[] = [];
  expect(common.buildHumanVariantSamplerZonePointEditComparison(h.project)).toEqual({}); expect(Object.hasOwn(r.comparison, 'variantSamplerZoneAutomationPointEditContext')).toBe(false);
  for (const kind of kinds) {
    try {
      const value = captureRequest(kind, h, r), legacy = captureRequest(kind, h, r, false);
      expect(value.request).toEqual(legacy.request); expect(Object.hasOwn(contextOf(kind, value.request), 'samplerZoneDevices')).toBe(false);
      contextOf(kind, value.request).lanes[0].points[0].value = 0.4; expect(h.project).toEqual(before); expect(value.captured.context.lanes[0].points[0].value).toBe(0.2);
      results.push({ kind, success: true }); observe({ kind, value, legacy });
    } catch (cause) { results.push({ kind, success: false, error: String(cause) }); }
  }
  observe({ before, results }); expect(results.map(row => ({ kind: row.kind, success: row.success }))).toEqual(kinds.map(kind => ({ kind, success: true }))); expect(h.project).toEqual(before);
});
check('present malformed full data never silently falls back while default mode and invalid legacy refusals stay exact', () => {
  const h = fixture(), r = review(h);
  for (const kind of kinds) {
    for (const full of [null, {}, { samplerZoneDevices: [] }]) {
      const broken = { ...r, comparison: { ...r.comparison, variantSamplerZoneAutomationPointEditContext: full } } as unknown as model.VariantReview;
      expect(() => captureRequest(kind, h, broken)).toThrow(); expect(() => captureRequest(kind, h, broken, false)).not.toThrow(); observe({ kind, full });
    }
    const broken = { ...r, comparison: { ...r.comparison, ['variant' + contextFields[kind].slice('expected'.length) + 'Context']: {} } } as model.VariantReview;
    expect(() => captureRequest(kind, h, broken)).toThrow();
  }
});
check('a full-mode captured group cannot downgrade to legacy after full originals disappear', () => {
  const h = fixture(), r = review(h, true);
  for (const kind of kinds) {
    expect(() => captureRequest(kind, h, r, true, captured => { captured.review = { ...captured.review, comparison: { ...captured.review.comparison } }; delete captured.review.comparison.variantSamplerZoneAutomationPointEditContext; })).toThrow();
    const value = captureRequest(kind, h, r); expect(Object.hasOwn(contextOf(kind, value.request), 'samplerZoneDevices')).toBe(true); observe({ kind, value });
  }
});
