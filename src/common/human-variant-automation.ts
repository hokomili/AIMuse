import { AIMuseProjectSchema, type AutomationLane, type AutomationPoint } from '@aimuse/core';
import { z } from 'zod';

const recordedLaneFields = AIMuseProjectSchema.shape.automationLanes.valueType.shape;
const recordedPointFields = recordedLaneFields.points.valueType.shape;
const HumanVariantAutomationChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantAutomationChangeKind = z.infer<typeof HumanVariantAutomationChangeKindSchema>;
const HumanVariantAutomationTargetValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('track'), parameter: recordedLaneFields.target.options[0].shape.parameter }).strict(),
  z.object({ kind: z.literal('device'), deviceId: z.string(), parameterId: z.string(), samplerZoneId: z.string().optional() }).strict(),
]);
export const HumanVariantAutomationValuesSchema = z.object({
  trackId: z.string(), target: HumanVariantAutomationTargetValueSchema,
  armed: recordedLaneFields.armed, visible: recordedLaneFields.visible, bypassed: recordedLaneFields.bypassed,
}).strict();
export type HumanVariantAutomationValues = z.infer<typeof HumanVariantAutomationValuesSchema>;
export const HumanVariantAutomationPointValuesSchema = z.object({
  id: z.string(), tick: recordedPointFields.tick, value: recordedPointFields.value,
  curve: recordedPointFields.curve, tension: recordedPointFields.tension,
}).strict();
export type HumanVariantAutomationPointValues = z.infer<typeof HumanVariantAutomationPointValuesSchema>;
export const HumanVariantAutomationPointsSchema = z.object({
  presence: z.object({ base: z.boolean(), main: z.boolean(), variant: z.boolean() }).strict(),
  order: z.object({ base: z.array(z.string()).nullable(), main: z.array(z.string()).nullable(), variant: z.array(z.string()).nullable() }).strict(),
  rows: z.array(z.object({ pointId: z.string(), values: z.object({
    base: HumanVariantAutomationPointValuesSchema.nullable(), main: HumanVariantAutomationPointValuesSchema.nullable(), variant: HumanVariantAutomationPointValuesSchema.nullable(),
  }).strict() }).strict()),
}).strict();
export type HumanVariantAutomationPoints = z.infer<typeof HumanVariantAutomationPointsSchema>;
export const HumanVariantAutomationChangeSchema = z.object({
  laneId: z.string(), branchChange: HumanVariantAutomationChangeKindSchema, mainChange: HumanVariantAutomationChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantAutomationValuesSchema.nullable(), main: HumanVariantAutomationValuesSchema.nullable(), variant: HumanVariantAutomationValuesSchema.nullable() }).strict(),
  points: HumanVariantAutomationPointsSchema.optional(),
}).strict();
export type HumanVariantAutomationChange = z.infer<typeof HumanVariantAutomationChangeSchema>;

function ownLane(lanes: Record<string, AutomationLane>, id: string): AutomationLane | undefined { return Object.hasOwn(lanes, id) ? lanes[id] : undefined; }
function recordedValues(lane: AutomationLane | undefined): HumanVariantAutomationValues | null {
  return lane ? { trackId: lane.trackId, target: { ...lane.target }, armed: lane.armed, visible: lane.visible, ...(lane.bypassed !== undefined ? { bypassed: lane.bypassed } : {}) } : null;
}

function pointValues(point: AutomationPoint | undefined): HumanVariantAutomationPointValues | null { return point ? { id: point.id, tick: point.tick, value: point.value, curve: point.curve, ...(point.tension !== undefined ? { tension: point.tension } : {}) } : null; }
function recordedPoints(base: AutomationLane | undefined, main: AutomationLane | undefined, variant: AutomationLane | undefined): HumanVariantAutomationPoints {
  const ownPoint = (lane: AutomationLane | undefined, id: string): AutomationPoint | undefined => lane && Object.hasOwn(lane.points, id) ? lane.points[id] : undefined;
  return { presence: { base: base !== undefined, main: main !== undefined, variant: variant !== undefined }, order: { base: base ? [...base.pointOrder] : null, main: main ? [...main.pointOrder] : null, variant: variant ? [...variant.pointOrder] : null }, rows: [...new Set([...Object.keys(base?.points ?? {}), ...Object.keys(main?.points ?? {}), ...Object.keys(variant?.points ?? {})])].map(pointId => ({ pointId, values: { base: pointValues(ownPoint(base, pointId)), main: pointValues(ownPoint(main, pointId)), variant: pointValues(ownPoint(variant, pointId)) } })) };
}

/** Flags describe whole lanes, including point content; target/state values remain literal. */
export function buildHumanVariantAutomationChanges(base: Record<string, AutomationLane>, main: Record<string, AutomationLane>, variant: Record<string, AutomationLane>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantAutomationChange[] {
  const change = (before: AutomationLane | undefined, after: AutomationLane | undefined): HumanVariantAutomationChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantAutomationChange[] = [];
  for (const laneId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownLane(base, laneId); const current = ownLane(main, laneId); const proposed = ownLane(variant, laneId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const pointsChanged = !sameContent(original?.points, current?.points) || !sameContent(original?.points, proposed?.points) || !sameContent(original?.pointOrder, current?.pointOrder) || !sameContent(original?.pointOrder, proposed?.pointOrder);
    const points = pointsChanged ? recordedPoints(original, current, proposed) : undefined;
    rows.push({ laneId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) }, ...(points ? { points } : {}) });
  }
  return rows;
}
