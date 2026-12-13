import type { AIMuseProject } from '@aimuse/core';
import { z } from 'zod';

export const HUMAN_VARIANT_ORDER_FIELDS = ['tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
export type HumanVariantOrderField = typeof HUMAN_VARIANT_ORDER_FIELDS[number];
export const HumanVariantOrderEntrySchema = z.object({ id: z.string(), label: z.string() }).strict();
export type HumanVariantOrderEntry = z.infer<typeof HumanVariantOrderEntrySchema>;
export const HumanVariantOrderChangeSchema = z.object({ base: z.array(HumanVariantOrderEntrySchema), main: z.array(HumanVariantOrderEntrySchema), variant: z.array(HumanVariantOrderEntrySchema) }).strict();
export type HumanVariantOrderChange = z.infer<typeof HumanVariantOrderChangeSchema>;
export const HumanVariantOrderChangesSchema = z.object({
  tempoOrder: HumanVariantOrderChangeSchema.optional(), timeSignatureOrder: HumanVariantOrderChangeSchema.optional(), markerOrder: HumanVariantOrderChangeSchema.optional(),
  sectionOrder: HumanVariantOrderChangeSchema.optional(), trackOrder: HumanVariantOrderChangeSchema.optional(),
}).strict();

function ownEntry<T>(values: Record<string, T>, id: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(values, id) ? values[id] : undefined;
}

/** Capture labels from the same project as each original position; never sort or repair its order. */
export function buildHumanVariantOrder(project: AIMuseProject, field: HumanVariantOrderField): HumanVariantOrderEntry[] {
  return project[field].map(id => {
    let label = 'Unavailable item';
    switch (field) {
      case 'tempoOrder': { const value = ownEntry(project.tempoEvents, id); if (value) label = `${value.bpm} BPM at ${value.tick} ticks`; break; }
      case 'timeSignatureOrder': { const value = ownEntry(project.timeSignatureEvents, id); if (value) label = `${value.numerator}/${value.denominator} at ${value.tick} ticks`; break; }
      case 'markerOrder': { const value = ownEntry(project.markers, id); if (value) label = `${value.name} at ${value.tick} ticks`; break; }
      case 'sectionOrder': { const value = ownEntry(project.sections, id); if (value) label = `${value.name} (${value.startTick}–${value.endTick} ticks)`; break; }
      case 'trackOrder': { const value = ownEntry(project.tracks, id); if (value) label = value.name; break; }
    }
    return { id, label };
  });
}
