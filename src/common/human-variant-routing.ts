import { AIMuseProjectSchema, type AIMuseProject, type Send, type SidechainRoute } from '@aimuse/core';
import { z } from 'zod';

const recordedSendFields = AIMuseProjectSchema.shape.sends.valueType.shape;
const recordedSidechainFields = AIMuseProjectSchema.shape.sidechains.valueType.shape;
export const HumanVariantRoutingChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantRoutingChangeKind = z.infer<typeof HumanVariantRoutingChangeKindSchema>;
export const HumanVariantRoutingValuesSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('send'), sourceTrackId: z.string(), destinationTrackId: z.string(), gainDb: recordedSendFields.gainDb, preFader: recordedSendFields.preFader, enabled: recordedSendFields.enabled }).strict(),
  z.object({ kind: z.literal('sidechain'), sourceTrackId: z.string(), destinationDeviceId: z.string(), busIndex: recordedSidechainFields.busIndex, enabled: recordedSidechainFields.enabled }).strict(),
]);
export type HumanVariantRoutingValues = z.infer<typeof HumanVariantRoutingValuesSchema>;
export const HumanVariantRoutingChangeSchema = z.object({
  map: z.enum(['sends', 'sidechains']), routingId: z.string(), branchChange: HumanVariantRoutingChangeKindSchema, mainChange: HumanVariantRoutingChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantRoutingValuesSchema.nullable(), main: HumanVariantRoutingValuesSchema.nullable(), variant: HumanVariantRoutingValuesSchema.nullable() }).strict(),
}).strict().refine(row => Object.values(row.values).every(value => value === null || value.kind === (row.map === 'sends' ? 'send' : 'sidechain')), { path: ['values'], message: 'Captured routing values must match their map.' });
export type HumanVariantRoutingChange = z.infer<typeof HumanVariantRoutingChangeSchema>;

type RoutingMaps = Pick<AIMuseProject, 'sends' | 'sidechains'>;
function ownRoute(routes: Record<string, Send | SidechainRoute>, id: string): Send | SidechainRoute | undefined { return Object.hasOwn(routes, id) ? routes[id] : undefined; }
function recordedValues(map: HumanVariantRoutingChange['map'], route: Send | SidechainRoute | undefined): HumanVariantRoutingValues | null {
  if (!route) return null;
  if (map === 'sends') { const send = route as Send; return { kind: 'send', sourceTrackId: send.sourceTrackId, destinationTrackId: send.destinationTrackId, gainDb: send.gainDb, preFader: send.preFader, enabled: send.enabled }; }
  const sidechain = route as SidechainRoute; return { kind: 'sidechain', sourceTrackId: sidechain.sourceTrackId, destinationDeviceId: sidechain.destinationDeviceId, busIndex: sidechain.busIndex, enabled: sidechain.enabled };
}

/** Whole-entry flags use the service comparator; captured values do not select merge rules. */
export function buildHumanVariantRoutingChanges(base: RoutingMaps, main: RoutingMaps, variant: RoutingMaps, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantRoutingChange[] {
  const change = (before: Send | SidechainRoute | undefined, after: Send | SidechainRoute | undefined): HumanVariantRoutingChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantRoutingChange[] = [];
  for (const map of ['sends', 'sidechains'] as const) for (const routingId of new Set([...Object.keys(base[map]), ...Object.keys(main[map]), ...Object.keys(variant[map])])) {
    const original = ownRoute(base[map], routingId); const current = ownRoute(main[map], routingId); const proposed = ownRoute(variant[map], routingId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    rows.push({ map, routingId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(map, original), main: recordedValues(map, current), variant: recordedValues(map, proposed) } });
  }
  return rows;
}
