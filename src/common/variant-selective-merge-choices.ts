import { z } from 'zod';
import type { AIMuseProject } from '@aimuse/core';
import { VariantComparisonCaptureSchema, type VariantComparisonCapture } from './variant-comparison';
import { VARIANT_MERGE_ROOTS, VARIANT_MERGE_MAPS, sameVariantMergeContent } from './variant-selective-merge';

export const SelectiveVariantMergeChoicesSchema = z.object({
  version: z.literal(1),
  comparisonCapture: VariantComparisonCaptureSchema,
  roots: z.array(z.enum(VARIANT_MERGE_ROOTS)),
  entities: z.array(z.object({ map: z.enum(VARIANT_MERGE_MAPS), id: z.string().min(1).max(240), change: z.enum(['added', 'removed', 'changed']), label: z.string().min(1).max(500) }).strict()),
}).strict().superRefine((value, context) => {
  if (new Set(value.roots).size !== value.roots.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['roots'], message: 'Root choices must be unique.' });
  if (new Set(value.entities.map(row => JSON.stringify([row.map, row.id]))).size !== value.entities.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['entities'], message: 'Entity choices must be unique within each map.' });
});
export type SelectiveVariantMergeChoices = z.infer<typeof SelectiveVariantMergeChoicesSchema>;

export function buildSelectiveVariantMergeChoices(base: AIMuseProject, main: AIMuseProject, proposed: AIMuseProject, capture: VariantComparisonCapture): SelectiveVariantMergeChoices {
  const frame = VariantComparisonCaptureSchema.parse(capture);
  const variant = Object.hasOwn(main.variants, frame.variantId) ? main.variants[frame.variantId] : undefined;
  if (frame.projectId !== main.id || frame.projectRevision !== main.revision || !variant || variant.status !== 'active' || frame.variantRevision !== variant.revision) throw new Error('Variant comparison changed. Compare the current variant again.');
  const pending = (original: unknown, current: unknown, value: unknown) => !sameVariantMergeContent(value, original) && sameVariantMergeContent(current, original) && !sameVariantMergeContent(current, value);
  const roots = VARIANT_MERGE_ROOTS.filter(field => pending(base[field], main[field], proposed[field]));
  const entities: SelectiveVariantMergeChoices['entities'] = [];
  const own = (map: Record<string, unknown>, id: string): unknown => Object.hasOwn(map, id) ? map[id] : undefined;
  for (const map of VARIANT_MERGE_MAPS) for (const id of [...new Set([...Object.keys(base[map]), ...Object.keys(proposed[map])])].sort()) {
    const original = own(base[map], id), current = own(main[map], id), value = own(proposed[map], id);
    if (!pending(original, current, value)) continue;
    const record = (value ?? original) as Record<string, unknown> | undefined;
    const label = record && Object.hasOwn(record, 'name') && typeof record.name === 'string' ? record.name : id;
    entities.push({ map, id, change: original === undefined ? 'added' : value === undefined ? 'removed' : 'changed', label });
  }
  return SelectiveVariantMergeChoicesSchema.parse({ version: 1, comparisonCapture: frame, roots, entities });
}
