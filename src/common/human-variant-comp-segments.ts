import { AIMuseProjectSchema, type CompSegment } from '@aimuse/core';
import { z } from 'zod';

const recordedCompSegmentFields = AIMuseProjectSchema.shape.compSegments.valueType.shape;
export const HumanVariantCompSegmentChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantCompSegmentChangeKind = z.infer<typeof HumanVariantCompSegmentChangeKindSchema>;
export const HumanVariantCompSegmentValuesSchema = z.object({
  trackId: z.string(), takeLaneId: z.string(), startTick: recordedCompSegmentFields.startTick, endTick: recordedCompSegmentFields.endTick,
}).strict();
export type HumanVariantCompSegmentValues = z.infer<typeof HumanVariantCompSegmentValuesSchema>;
export const HumanVariantCompSegmentChangeSchema = z.object({
  segmentId: z.string(), branchChange: HumanVariantCompSegmentChangeKindSchema, mainChange: HumanVariantCompSegmentChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantCompSegmentValuesSchema.nullable(), main: HumanVariantCompSegmentValuesSchema.nullable(), variant: HumanVariantCompSegmentValuesSchema.nullable() }).strict(),
}).strict();
export type HumanVariantCompSegmentChange = z.infer<typeof HumanVariantCompSegmentChangeSchema>;

function ownSegment(segments: Record<string, CompSegment>, id: string): CompSegment | undefined { return Object.prototype.hasOwnProperty.call(segments, id) ? segments[id] : undefined; }
function recordedValues(segment: CompSegment | undefined): HumanVariantCompSegmentValues | null { return segment ? { trackId: segment.trackId, takeLaneId: segment.takeLaneId, startTick: segment.startTick, endTick: segment.endTick } : null; }

/** Whole-segment flags use the service comparator; captured values do not select merge rules. */
export function buildHumanVariantCompSegmentChanges(base: Record<string, CompSegment>, main: Record<string, CompSegment>, variant: Record<string, CompSegment>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantCompSegmentChange[] {
  const change = (before: CompSegment | undefined, after: CompSegment | undefined): HumanVariantCompSegmentChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantCompSegmentChange[] = [];
  for (const segmentId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownSegment(base, segmentId); const current = ownSegment(main, segmentId); const proposed = ownSegment(variant, segmentId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    rows.push({ segmentId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) } });
  }
  return rows;
}
