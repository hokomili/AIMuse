import { z } from 'zod';
import { AIMuseProjectSchema, type AIMuseProject } from '@aimuse/core';
import { HumanInactiveVariantOriginalSchema, HumanVariantComparisonSummarySchema } from './human-variants';
import { buildHumanVariantOrder, HUMAN_VARIANT_ORDER_FIELDS } from './human-variant-orders';
import { buildHumanVariantTrackChanges } from './human-variant-tracks';
import { buildHumanVariantClipChanges } from './human-variant-clips';
import { buildHumanVariantTakeLaneChanges } from './human-variant-take-lanes';
import { buildHumanVariantCompSegmentChanges } from './human-variant-comp-segments';
import { buildHumanVariantDeviceChanges } from './human-variant-devices';
import { buildHumanVariantRoutingChanges } from './human-variant-routing';
import { buildHumanVariantAutomationChanges } from './human-variant-automation';
import { buildHumanVariantSfxChanges } from './human-variant-sfx';
import { buildHumanVariantMarkerChanges } from './human-variant-markers';
import { buildHumanVariantSectionChanges } from './human-variant-sections';
import { buildHumanVariantTimingChanges } from './human-variant-timing';

const ProjectFrame = z.object({ projectId: AIMuseProjectSchema.shape.id, createdAt: AIMuseProjectSchema.shape.createdAt, revision: AIMuseProjectSchema.shape.revision }).strict();
export const RetainedVariantInspectionRequestSchema = z.object({
  expectedProject: ProjectFrame, expectedMainSha256: z.string().regex(/^[a-f0-9]{64}$/), expectedVariant: HumanInactiveVariantOriginalSchema,
}).strict();
export type RetainedVariantInspectionRequest = z.infer<typeof RetainedVariantInspectionRequestSchema>;

/** A read-currentness fingerprint of the already observed Main, never action authority. */
export async function captureRetainedVariantInspectionRequest(project: AIMuseProject, variantId: string): Promise<RetainedVariantInspectionRequest> {
  const record = Object.hasOwn(project.variants, variantId) ? project.variants[variantId] : undefined;
  if (!record || record.id !== variantId) throw new Error('That retained variant is unavailable.');
  const expectedVariant = HumanInactiveVariantOriginalSchema.parse(structuredClone(record));
  const expectedProject = { projectId: project.id, createdAt: project.createdAt, revision: project.revision };
  const bytes = new TextEncoder().encode(JSON.stringify(project));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const expectedMainSha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  return RetainedVariantInspectionRequestSchema.parse({ expectedProject, expectedMainSha256, expectedVariant });
}

export const RetainedVariantComparisonSchema = HumanVariantComparisonSummarySchema.pick({
  changes: true, rootChanges: true, conflicts: true, textChanges: true, settingsChanges: true, orderChanges: true,
  trackChanges: true, clipChanges: true, takeLaneChanges: true, compSegmentChanges: true, deviceChanges: true, routingChanges: true,
  automationChanges: true, markerChanges: true, sectionChanges: true, timingChanges: true, sfxChanges: true,
}).extend({ mainChanges: HumanVariantComparisonSummarySchema.shape.changes }).strict();
export type RetainedVariantComparison = z.infer<typeof RetainedVariantComparisonSchema>;

const SnapshotDescription = z.object({
  assetId: AIMuseProjectSchema.shape.id, projectId: AIMuseProjectSchema.shape.id, name: AIMuseProjectSchema.shape.name,
  createdAt: AIMuseProjectSchema.shape.createdAt, updatedAt: AIMuseProjectSchema.shape.updatedAt, revision: AIMuseProjectSchema.shape.revision,
}).strict();
export const RetainedVariantInspectionSchema = z.object({
  kind: z.literal('retained-inactive-variant'),
  main: ProjectFrame.extend({ name: AIMuseProjectSchema.shape.name, updatedAt: AIMuseProjectSchema.shape.updatedAt, capturedAt: z.string().datetime({ offset: true }) }).strict(),
  record: HumanInactiveVariantOriginalSchema,
  base: SnapshotDescription.extend({ checkpointId: AIMuseProjectSchema.shape.id }).strict(),
  variant: SnapshotDescription.extend({ source: z.enum(['recorded-snapshot', 'base-fallback']) }).strict(),
  comparison: RetainedVariantComparisonSchema,
  coverage: z.object({ represented: z.array(z.string()), unrepresented: z.array(z.string()) }).strict(),
}).strict();
export type RetainedVariantInspection = z.infer<typeof RetainedVariantInspectionSchema>;
export const RetainedVariantInspectionResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), inspection: RetainedVariantInspectionSchema }).strict(),
  z.object({ ok: z.literal(false), code: z.enum(['invalid', 'conflict', 'unavailable']), message: z.string().max(1000) }).strict(),
]);
export type RetainedVariantInspectionResponse = z.infer<typeof RetainedVariantInspectionResponseSchema>;

const ENTITY_MAPS = ['tempoEvents', 'timeSignatureEvents', 'markers', 'sections', 'tracks', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const;
const ROOT_FIELDS = ['name', 'settings', 'lyrics', ...HUMAN_VARIANT_ORDER_FIELDS] as const;
// The active comparison's canonical equality, without any active branch or mutation capture.
function comparable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    const entityMetadata = ['id', 'createdAt', 'createdBy'].every(field => Object.hasOwn(record, field) && typeof record[field] === 'string');
    return Object.fromEntries(Object.keys(record).sort().filter(field => !entityMetadata || !['revision', 'updatedAt', 'updatedBy'].includes(field)).map(field => [field, record[field]]));
  });
}
const sameContent = (left: unknown, right: unknown) => comparable(left) === comparable(right);

/** Pure descriptive projection. No branch caches, edit contexts or comparison/merge tokens. */
export function buildRetainedVariantComparison(base: AIMuseProject, main: AIMuseProject, variant: AIMuseProject): RetainedVariantComparison {
  const rootChanges = {} as RetainedVariantComparison['rootChanges'], conflicts: string[] = [];
  for (const field of ROOT_FIELDS) {
    const branchChanged = !sameContent(variant[field], base[field]), mainChanged = !sameContent(main[field], base[field]);
    const conflict = branchChanged && mainChanged && !sameContent(main[field], variant[field]);
    rootChanges[field] = { branchChanged, mainChanged, conflict }; if (conflict) conflicts.push(field);
  }
  const changes: RetainedVariantComparison['changes'] = {}, mainChanges: RetainedVariantComparison['mainChanges'] = {};
  for (const field of ENTITY_MAPS) {
    const original = base[field] as Record<string, unknown>, now = main[field] as Record<string, unknown>, proposed = variant[field] as Record<string, unknown>;
    const value = (map: Record<string, unknown>, id: string) => Object.hasOwn(map, id) ? map[id] : undefined;
    const count = (next: Record<string, unknown>) => {
      const result = { added: 0, removed: 0, changed: 0 };
      for (const id of new Set([...Object.keys(original), ...Object.keys(next)])) {
        if (!Object.hasOwn(original, id)) result.added++;
        else if (!Object.hasOwn(next, id)) result.removed++;
        else if (!sameContent(original[id], next[id])) result.changed++;
      }
      return result;
    };
    changes[field] = count(proposed); mainChanges[field] = count(now);
    for (const id of new Set([...Object.keys(original), ...Object.keys(now), ...Object.keys(proposed)])) {
      if (!sameContent(value(now, id), value(original, id)) && !sameContent(value(proposed, id), value(original, id)) && !sameContent(value(now, id), value(proposed, id))) conflicts.push(field + '.' + id);
    }
  }
  const textChanges: NonNullable<RetainedVariantComparison['textChanges']> = {};
  for (const field of ['name', 'lyrics'] as const) if (rootChanges[field].branchChanged || rootChanges[field].mainChanged || rootChanges[field].conflict) textChanges[field] = { base: base[field], main: main[field], variant: variant[field] };
  const orderChanges: NonNullable<RetainedVariantComparison['orderChanges']> = {};
  for (const field of HUMAN_VARIANT_ORDER_FIELDS) if (rootChanges[field].branchChanged || rootChanges[field].mainChanged || rootChanges[field].conflict) orderChanges[field] = { base: buildHumanVariantOrder(base, field), main: buildHumanVariantOrder(main, field), variant: buildHumanVariantOrder(variant, field) };
  return RetainedVariantComparisonSchema.parse({
    changes, mainChanges, rootChanges, conflicts, textChanges, orderChanges,
    ...(rootChanges.settings.branchChanged || rootChanges.settings.mainChanged || rootChanges.settings.conflict ? { settingsChanges: { base: base.settings, main: main.settings, variant: variant.settings } } : {}),
    trackChanges: buildHumanVariantTrackChanges(base.tracks, main.tracks, variant.tracks, sameContent),
    clipChanges: buildHumanVariantClipChanges(base.clips, main.clips, variant.clips, sameContent),
    takeLaneChanges: buildHumanVariantTakeLaneChanges(base.takeLanes, main.takeLanes, variant.takeLanes, sameContent),
    compSegmentChanges: buildHumanVariantCompSegmentChanges(base.compSegments, main.compSegments, variant.compSegments, sameContent),
    deviceChanges: buildHumanVariantDeviceChanges(base.devices, main.devices, variant.devices, sameContent),
    routingChanges: buildHumanVariantRoutingChanges(base, main, variant, sameContent),
    automationChanges: buildHumanVariantAutomationChanges(base.automationLanes, main.automationLanes, variant.automationLanes, sameContent),
    sfxChanges: buildHumanVariantSfxChanges(base.sfxDeliverables, main.sfxDeliverables, variant.sfxDeliverables, sameContent),
    markerChanges: buildHumanVariantMarkerChanges(base.markers, main.markers, variant.markers, sameContent),
    sectionChanges: buildHumanVariantSectionChanges(base.sections, main.sections, variant.sections, sameContent),
    timingChanges: buildHumanVariantTimingChanges(base, main, variant, sameContent),
  });
}

export const RETAINED_VARIANT_INSPECTION_COVERAGE = {
  represented: ['Project name and lyrics', 'Project settings', 'Tempo, meter and explicit root orders', 'Tracks and clips', 'Take lanes and comp segments', 'Devices and recorded state', 'Sends and sidechains', 'Automation lanes and points', 'SFX deliverables', 'Markers and sections'],
  unrepresented: ['Asset records and current file availability', 'Provenance', 'Other checkpoints and variant records', 'Activity and undo/redo history', 'Transport, presentation and runtime/device state', 'Entity revision/update metadata-only differences'],
};
