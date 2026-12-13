import { z } from 'zod';
import { validateProjectIntegrity, type AIMuseProject, type Actor } from '@aimuse/core';

export const VARIANT_MERGE_ROOTS = ['name', 'settings', 'lyrics', 'tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
export const VARIANT_MERGE_MAPS = ['tempoEvents', 'timeSignatureEvents', 'markers', 'sections', 'tracks', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const;
export const VariantMergeSelectionSchema = z.object({
  roots: z.array(z.enum(VARIANT_MERGE_ROOTS)),
  entities: z.array(z.object({ map: z.enum(VARIANT_MERGE_MAPS), id: z.string().min(1).max(240) }).strict()),
}).strict().superRefine((value, context) => {
  if (!value.roots.length && !value.entities.length) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose at least one pending variant change.' });
  if (new Set(value.roots).size !== value.roots.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['roots'], message: 'Root choices must be unique.' });
  if (new Set(value.entities.map(row => JSON.stringify([row.map, row.id]))).size !== value.entities.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['entities'], message: 'Entity choices must be unique within each map.' });
});
export type VariantMergeSelection = z.infer<typeof VariantMergeSelectionSchema>;

function comparable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    // Dictionary keys may name metadata; EntityBase records have own scalar creation fields.
    const entityMetadata = ['id', 'createdAt', 'createdBy'].every(field => Object.hasOwn(record, field) && typeof record[field] === 'string');
    return Object.fromEntries(Object.keys(record).sort().filter(field => !entityMetadata || !['revision', 'updatedAt', 'updatedBy'].includes(field)).map(field => [field, record[field]]));
  });
}
export function sameVariantMergeContent(left: unknown, right: unknown): boolean { return comparable(left) === comparable(right); }

type SelectedMergePlan = { status: 'ready'; project: AIMuseProject } | { status: 'conflict'; conflicts: string[]; message: string };
export function planSelectedVariantMerge(base: AIMuseProject, main: AIMuseProject, proposed: AIMuseProject, selection: unknown, actor: Actor, updatedAt: string): SelectedMergePlan {
  const parsed = VariantMergeSelectionSchema.safeParse(selection);
  if (!parsed.success) return { status: 'conflict', conflicts: ['selection'], message: 'Invalid variant merge selection.' };
  const next = structuredClone(main), conflicts: string[] = [];
  const pending = (key: string, original: unknown, current: unknown, value: unknown): boolean => {
    if (sameVariantMergeContent(value, original) || sameVariantMergeContent(current, value)) {
      conflicts.push(key); return false;
    }
    if (!sameVariantMergeContent(current, original)) { conflicts.push(key); return false; }
    return true;
  };
  for (const field of parsed.data.roots) {
    if (pending(field, base[field], main[field], proposed[field])) (next as unknown as Record<string, unknown>)[field] = structuredClone(proposed[field]);
  }
  const own = (map: Record<string, unknown>, id: string): unknown => Object.hasOwn(map, id) ? map[id] : undefined;
  for (const { map, id } of parsed.data.entities) {
    const original = own(base[map], id), current = own(main[map], id), value = own(proposed[map], id);
    if (!pending(map + '.' + id, original, current, value)) continue;
    const destination = next[map] as Record<string, unknown>;
    if (value === undefined) { delete destination[id]; continue; }
    const merged = structuredClone(value) as Record<string, unknown>;
    if (original !== undefined) {
      merged.revision = Number((current as { revision?: number } | undefined)?.revision ?? (original as { revision?: number }).revision ?? 0) + 1;
      merged.updatedAt = updatedAt; merged.updatedBy = actor.id;
    }
    Object.defineProperty(destination, id, { value: merged, writable: true, enumerable: true, configurable: true });
  }
  if (conflicts.length) return { status: 'conflict', conflicts, message: 'Selected changes conflict with Main or have no pending variant change. Compare again and choose current changes.' };
  try { validateProjectIntegrity(next); }
  catch { return { status: 'conflict', conflicts: ['dependencies'], message: 'Selected changes require related records or ordering changes. Review the complete selection before merging.' }; }
  return { status: 'ready', project: next };
}
