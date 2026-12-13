import { z } from 'zod';
import { AIMuseProjectSchema, type SfxDeliverable } from '@aimuse/core';

const capturedDeliverable = AIMuseProjectSchema.shape.sfxDeliverables.valueType;
const HumanVariantSfxChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
const HumanVariantSfxValuesSchema = z.object({
  name: z.string(), startTick: capturedDeliverable.shape.startTick, endTick: capturedDeliverable.shape.endTick,
  variantCount: capturedDeliverable.shape.variantCount, namingTemplate: z.string(), exportFormat: capturedDeliverable.shape.exportFormat,
}).strict();
const HumanVariantSfxStateValuesSchema = capturedDeliverable.pick({ seamlessLoop: true, loopStartSample: true, loopEndSample: true, tailMilliseconds: true, targetLufs: true }).strict();
const HumanVariantSfxVariationValuesSchema = capturedDeliverable.shape.variation;
const HumanVariantSfxStateFramesSchema = z.object({ base: HumanVariantSfxStateValuesSchema.nullable(), main: HumanVariantSfxStateValuesSchema.nullable(), variant: HumanVariantSfxStateValuesSchema.nullable() }).strict();
const HumanVariantSfxVariationFramesSchema = z.object({ base: HumanVariantSfxVariationValuesSchema.nullable(), main: HumanVariantSfxVariationValuesSchema.nullable(), variant: HumanVariantSfxVariationValuesSchema.nullable() }).strict();
const HumanVariantSfxTagsFramesSchema = z.object({ base: z.array(z.string()).nullable(), main: z.array(z.string()).nullable(), variant: z.array(z.string()).nullable() }).strict();
/** Captured text and tags are literal; these shapes select no render, export, range-pair or captured-state authentication rule. */
export const HumanVariantSfxChangeSchema = z.object({
  deliverableId: z.string(), branchChange: HumanVariantSfxChangeKindSchema, mainChange: HumanVariantSfxChangeKindSchema, conflict: z.boolean(),
  values: z.object({ base: HumanVariantSfxValuesSchema.nullable(), main: HumanVariantSfxValuesSchema.nullable(), variant: HumanVariantSfxValuesSchema.nullable() }).strict(),
  state: HumanVariantSfxStateFramesSchema.optional(), variation: HumanVariantSfxVariationFramesSchema.optional(), tags: HumanVariantSfxTagsFramesSchema.optional(),
}).strict();
export type HumanVariantSfxChangeKind = z.infer<typeof HumanVariantSfxChangeKindSchema>;
export type HumanVariantSfxValues = z.infer<typeof HumanVariantSfxValuesSchema>;
export type HumanVariantSfxStateValues = z.infer<typeof HumanVariantSfxStateValuesSchema>;
export type HumanVariantSfxStateFrames = z.infer<typeof HumanVariantSfxStateFramesSchema>;
export type HumanVariantSfxVariationValues = z.infer<typeof HumanVariantSfxVariationValuesSchema>;
export type HumanVariantSfxVariationFrames = z.infer<typeof HumanVariantSfxVariationFramesSchema>;
export type HumanVariantSfxTagsFrames = z.infer<typeof HumanVariantSfxTagsFramesSchema>;
export type HumanVariantSfxChange = z.infer<typeof HumanVariantSfxChangeSchema>;
function ownDeliverable(values: Record<string, SfxDeliverable>, id: string): SfxDeliverable | undefined { return Object.hasOwn(values, id) ? values[id] : undefined; }
function recordedValues(value: SfxDeliverable | undefined): HumanVariantSfxValues | null { return value ? { name: value.name, startTick: value.startTick, endTick: value.endTick, variantCount: value.variantCount, namingTemplate: value.namingTemplate, exportFormat: value.exportFormat } : null; }
function recordedState(value: SfxDeliverable | undefined): HumanVariantSfxStateValues | null { return value ? { seamlessLoop: value.seamlessLoop, ...(value.loopStartSample !== undefined ? { loopStartSample: value.loopStartSample } : {}), ...(value.loopEndSample !== undefined ? { loopEndSample: value.loopEndSample } : {}), tailMilliseconds: value.tailMilliseconds, targetLufs: value.targetLufs } : null; }
function recordedVariation(value: SfxDeliverable | undefined): HumanVariantSfxVariationValues | null { return value ? { ...value.variation } : null; }
function recordedTags(value: SfxDeliverable | undefined): string[] | null { return value ? [...value.tags] : null; }

/** Captured preferences are literal; flags describe the whole deliverable and select no export rules. */
export function buildHumanVariantSfxChanges(base: Record<string, SfxDeliverable>, main: Record<string, SfxDeliverable>, variant: Record<string, SfxDeliverable>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantSfxChange[] {
  const change = (before: SfxDeliverable | undefined, after: SfxDeliverable | undefined): HumanVariantSfxChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantSfxChange[] = [];
  for (const deliverableId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownDeliverable(base, deliverableId); const current = ownDeliverable(main, deliverableId); const proposed = ownDeliverable(variant, deliverableId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const state = { base: recordedState(original), main: recordedState(current), variant: recordedState(proposed) };
    const stateChanged = !sameContent(state.base, state.main) || !sameContent(state.base, state.variant);
    const variation = { base: recordedVariation(original), main: recordedVariation(current), variant: recordedVariation(proposed) };
    const variationChanged = !sameContent(variation.base, variation.main) || !sameContent(variation.base, variation.variant);
    const tags = { base: recordedTags(original), main: recordedTags(current), variant: recordedTags(proposed) };
    const tagsChanged = !sameContent(tags.base, tags.main) || !sameContent(tags.base, tags.variant);
    rows.push({ deliverableId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) }, ...(stateChanged ? { state } : {}), ...(variationChanged ? { variation } : {}), ...(tagsChanged ? { tags } : {}) });
  }
  return rows;
}
