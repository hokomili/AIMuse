import { AIMuseProjectSchema, type SongSection } from '@aimuse/core';
import { z } from 'zod';

const recordedSectionFields = AIMuseProjectSchema.shape.sections.valueType.shape;
const HumanVariantSectionChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantSectionChangeKind = z.infer<typeof HumanVariantSectionChangeKindSchema>;
export const HumanVariantSectionValuesSchema = z.object({
  name: z.string(), color: z.string(), startTick: recordedSectionFields.startTick, endTick: recordedSectionFields.endTick,
  energy: recordedSectionFields.energy, prompt: z.string().optional(),
}).strict();
export type HumanVariantSectionValues = z.infer<typeof HumanVariantSectionValuesSchema>;
export const HumanVariantSectionChangeSchema = z.object({
  sectionId: z.string(), branchChange: HumanVariantSectionChangeKindSchema, mainChange: HumanVariantSectionChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantSectionValuesSchema.nullable(), main: HumanVariantSectionValuesSchema.nullable(), variant: HumanVariantSectionValuesSchema.nullable() }).strict(),
}).strict();
export type HumanVariantSectionChange = z.infer<typeof HumanVariantSectionChangeSchema>;

function ownSection(sections: Record<string, SongSection>, id: string): SongSection | undefined { return Object.prototype.hasOwnProperty.call(sections, id) ? sections[id] : undefined; }
function recordedValues(section: SongSection | undefined): HumanVariantSectionValues | null {
  return section ? { name: section.name, color: section.color, startTick: section.startTick, endTick: section.endTick, ...(section.energy === undefined ? {} : { energy: section.energy }), ...(section.prompt === undefined ? {} : { prompt: section.prompt }) } : null;
}

/** Whole-section flags use the service's canonical comparator; captured values do not choose merge rules. */
export function buildHumanVariantSectionChanges(base: Record<string, SongSection>, main: Record<string, SongSection>, variant: Record<string, SongSection>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantSectionChange[] {
  const change = (before: SongSection | undefined, after: SongSection | undefined): HumanVariantSectionChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantSectionChange[] = [];
  for (const sectionId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownSection(base, sectionId); const current = ownSection(main, sectionId); const proposed = ownSection(variant, sectionId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    rows.push({ sectionId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) } });
  }
  return rows;
}
