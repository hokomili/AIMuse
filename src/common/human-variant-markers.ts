import { AIMuseProjectSchema, type Marker } from '@aimuse/core';
import { z } from 'zod';

const recordedMarkerFields = AIMuseProjectSchema.shape.markers.valueType.shape;
const HumanVariantMarkerChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantMarkerChangeKind = z.infer<typeof HumanVariantMarkerChangeKindSchema>;
export const HumanVariantMarkerValuesSchema = z.object({
  name: z.string(), kind: recordedMarkerFields.kind, color: z.string(),
  tick: recordedMarkerFields.tick, endTick: recordedMarkerFields.endTick,
}).strict();
export type HumanVariantMarkerValues = z.infer<typeof HumanVariantMarkerValuesSchema>;
export const HumanVariantMarkerChangeSchema = z.object({
  markerId: z.string(), branchChange: HumanVariantMarkerChangeKindSchema, mainChange: HumanVariantMarkerChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantMarkerValuesSchema.nullable(), main: HumanVariantMarkerValuesSchema.nullable(), variant: HumanVariantMarkerValuesSchema.nullable() }).strict(),
}).strict();
export type HumanVariantMarkerChange = z.infer<typeof HumanVariantMarkerChangeSchema>;

function ownMarker(markers: Record<string, Marker>, id: string): Marker | undefined { return Object.prototype.hasOwnProperty.call(markers, id) ? markers[id] : undefined; }
function recordedValues(marker: Marker | undefined): HumanVariantMarkerValues | null {
  return marker ? { name: marker.name, kind: marker.kind, color: marker.color, tick: marker.tick, ...(marker.endTick === undefined ? {} : { endTick: marker.endTick }) } : null;
}

/** Whole-marker flags use the service's canonical comparator; captured values do not choose merge rules. */
export function buildHumanVariantMarkerChanges(base: Record<string, Marker>, main: Record<string, Marker>, variant: Record<string, Marker>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantMarkerChange[] {
  const change = (before: Marker | undefined, after: Marker | undefined): HumanVariantMarkerChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantMarkerChange[] = [];
  for (const markerId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownMarker(base, markerId); const current = ownMarker(main, markerId); const proposed = ownMarker(variant, markerId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    rows.push({ markerId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) } });
  }
  return rows;
}
