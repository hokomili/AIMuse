import type { TakeLane } from '@aimuse/core';
import { z } from 'zod';

export const HumanVariantTakeLaneChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantTakeLaneChangeKind = z.infer<typeof HumanVariantTakeLaneChangeKindSchema>;
export const HumanVariantTakeLaneValuesSchema = z.object({ name: z.string(), trackId: z.string(), active: z.boolean() }).strict();
export type HumanVariantTakeLaneValues = z.infer<typeof HumanVariantTakeLaneValuesSchema>;
export const HumanVariantTakeLaneClipFramesSchema = z.object({
  base: z.array(z.string()).nullable(), main: z.array(z.string()).nullable(), variant: z.array(z.string()).nullable(),
}).strict();
export type HumanVariantTakeLaneClipFrames = z.infer<typeof HumanVariantTakeLaneClipFramesSchema>;
export const HumanVariantTakeLaneChangeSchema = z.object({
  laneId: z.string(), branchChange: HumanVariantTakeLaneChangeKindSchema, mainChange: HumanVariantTakeLaneChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantTakeLaneValuesSchema.nullable(), main: HumanVariantTakeLaneValuesSchema.nullable(), variant: HumanVariantTakeLaneValuesSchema.nullable() }).strict(),
  clipIds: HumanVariantTakeLaneClipFramesSchema.optional(),
}).strict();
export type HumanVariantTakeLaneChange = z.infer<typeof HumanVariantTakeLaneChangeSchema>;

function ownLane(lanes: Record<string, TakeLane>, id: string): TakeLane | undefined { return Object.prototype.hasOwnProperty.call(lanes, id) ? lanes[id] : undefined; }
function recordedClipIds(lane: TakeLane | undefined): string[] | null { return lane ? [...lane.clipIds] : null; }
function recordedValues(lane: TakeLane | undefined): HumanVariantTakeLaneValues | null { return lane ? { name: lane.name, trackId: lane.trackId, active: lane.active } : null; }

/** Whole-lane flags use the service comparator; safe values do not select merge rules. */
export function buildHumanVariantTakeLaneChanges(base: Record<string, TakeLane>, main: Record<string, TakeLane>, variant: Record<string, TakeLane>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantTakeLaneChange[] {
  const change = (before: TakeLane | undefined, after: TakeLane | undefined): HumanVariantTakeLaneChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantTakeLaneChange[] = [];
  for (const laneId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownLane(base, laneId); const current = ownLane(main, laneId); const proposed = ownLane(variant, laneId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const clipIds = { base: recordedClipIds(original), main: recordedClipIds(current), variant: recordedClipIds(proposed) };
    const clipsChanged = !sameContent(clipIds.base, clipIds.main) || !sameContent(clipIds.base, clipIds.variant);
    rows.push({ laneId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) }, ...(clipsChanged ? { clipIds } : {}) });
  }
  return rows;
}
