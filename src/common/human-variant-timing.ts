import { AIMuseProjectSchema, type AIMuseProject, type EntityBase } from '@aimuse/core';
import { z } from 'zod';

const tempoFields = AIMuseProjectSchema.shape.tempoEvents.valueType.shape;
const meterFields = AIMuseProjectSchema.shape.timeSignatureEvents.valueType.shape;
const HumanVariantTimingMapSchema = z.enum(['tempoEvents', 'timeSignatureEvents']);
export type HumanVariantTimingMap = z.infer<typeof HumanVariantTimingMapSchema>;
const HumanVariantTimingChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantTimingChangeKind = z.infer<typeof HumanVariantTimingChangeKindSchema>;
export const HumanVariantTimingValuesSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tempo'), tick: tempoFields.tick, bpm: tempoFields.bpm, curve: tempoFields.curve }).strict(),
  z.object({ kind: z.literal('meter'), tick: meterFields.tick, numerator: meterFields.numerator, denominator: meterFields.denominator }).strict(),
]);
export type HumanVariantTimingValues = z.infer<typeof HumanVariantTimingValuesSchema>;
export const HumanVariantTimingChangeSchema = z.object({
  map: HumanVariantTimingMapSchema, eventId: z.string(), branchChange: HumanVariantTimingChangeKindSchema, mainChange: HumanVariantTimingChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantTimingValuesSchema.nullable(), main: HumanVariantTimingValuesSchema.nullable(), variant: HumanVariantTimingValuesSchema.nullable() }).strict(),
}).strict().refine(row => [row.values.base, row.values.main, row.values.variant].every(value => value === null || value.kind === (row.map === 'tempoEvents' ? 'tempo' : 'meter')), { message: 'Captured event kind must match its timing map.', path: ['values'] });
export type HumanVariantTimingChange = z.infer<typeof HumanVariantTimingChangeSchema>;
type TimingProject = Pick<AIMuseProject, HumanVariantTimingMap>;
type SameContent = (left: unknown, right: unknown) => boolean;

function changes<T extends EntityBase>(map: HumanVariantTimingMap, base: Record<string, T>, main: Record<string, T>, variant: Record<string, T>, values: (event: T) => HumanVariantTimingValues, sameContent: SameContent): HumanVariantTimingChange[] {
  const own = (events: Record<string, T>, id: string): T | undefined => Object.prototype.hasOwnProperty.call(events, id) ? events[id] : undefined;
  const capture = (event: T | undefined): HumanVariantTimingValues | null => event === undefined ? null : values(event);
  const classify = (before: T | undefined, after: T | undefined): HumanVariantTimingChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantTimingChange[] = [];
  for (const eventId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = own(base, eventId); const current = own(main, eventId); const proposed = own(variant, eventId); const branchChange = classify(original, proposed); const mainChange = classify(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    rows.push({ map, eventId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: capture(original), main: capture(current), variant: capture(proposed) } });
  }
  return rows;
}

/** Exact stored event values; whole-event flags preserve the canonical merge comparator. */
export function buildHumanVariantTimingChanges(base: TimingProject, main: TimingProject, variant: TimingProject, sameContent: SameContent): HumanVariantTimingChange[] {
  return [
    ...changes('tempoEvents', base.tempoEvents, main.tempoEvents, variant.tempoEvents, event => ({ kind: 'tempo', tick: event.tick, bpm: event.bpm, curve: event.curve }), sameContent),
    ...changes('timeSignatureEvents', base.timeSignatureEvents, main.timeSignatureEvents, variant.timeSignatureEvents, event => ({ kind: 'meter', tick: event.tick, numerator: event.numerator, denominator: event.denominator }), sameContent),
  ];
}
