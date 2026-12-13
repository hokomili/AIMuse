// Draft model for the single-property edits of one recorded variant SFX deliverable.
//
// Each entry of SFX_DELIVERABLE_DRAFTS was a hand-written request builder in variant-dialog-model.ts that differed only
// in these values, and all of them used the name edit's context and capture, which now live here too.
// sfxDeliverableEditRequest holds the shared steps, so the checks, their order and their messages are unchanged. The
// Custom loop range edit reads another context and stays hand-written.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import { HumanVariantRequestSchema, HumanVariantSfxDeliverableEditContextSchema, HumanVariantSfxDeliverableOriginalSchema, HumanVariantSfxDeliverableEndTickSchema, HumanVariantSfxDeliverableExportFormatSchema, HumanVariantSfxDeliverableGainRangeSchema, HumanVariantSfxDeliverableLoopEndSampleSchema, HumanVariantSfxDeliverableLoopStartSampleSchema, HumanVariantSfxDeliverableNameSchema, HumanVariantSfxDeliverableNamingTemplateSchema, HumanVariantSfxDeliverablePitchRangeSchema, HumanVariantSfxDeliverableSeamlessLoopSchema, HumanVariantSfxDeliverableSeedSchema, HumanVariantSfxDeliverableStartTickSchema, HumanVariantSfxDeliverableTagsInputSchema, HumanVariantSfxDeliverableTailSchema, HumanVariantSfxDeliverableTargetLufsSchema, HumanVariantSfxDeliverableTimingRangeSchema, HumanVariantSfxDeliverableVariantCountSchema, type HumanVariantRequest, type HumanVariantSfxDeliverableEditContext, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { VariantComparisonCaptureSchema as SfxDeliverableComparisonCaptureSchema } from '../common/variant-comparison';
import { currentVariantReview, validVariantName, type VariantReview } from './variant-review';

type NameRequest = Extract<HumanVariantRequest, { action: 'edit-sfx-deliverable-name' }>;
export interface SfxDeliverableDraftCapture {
  review: VariantReview;
  context: HumanVariantSfxDeliverableEditContext;
  deliverable: HumanVariantSfxDeliverableOriginal;
  projectName: string;
  variantName: string;
}
export function sfxDeliverableDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSfxDeliverableEditContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing an SFX deliverable.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  SfxDeliverableComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantSfxDeliverableEditContextSchema.safeParse(review.comparison.variantSfxDeliverableEditContext);
  if (!parsed.success) throw new Error('Compare again to capture complete recorded SFX deliverable originals.');
  return structuredClone(parsed.data);
}
export function captureSfxDeliverableDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deliverableId: string): SfxDeliverableDraftCapture {
  const context = sfxDeliverableDraftContext(review, project, variant), deliverable = context.deliverables.find(original => original.id === deliverableId);
  if (!deliverable || !review || !variant) throw new Error('Choose one original recorded SFX deliverable.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sfx-deliverable-name', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: deliverable, name: 'Proposal' }) as NameRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSfxDeliverableEditContext: structuredClone(context) } },
    context: structuredClone(context), deliverable: structuredClone(deliverable), projectName: project.name, variantName: variant.name };
}

type Deliverable = HumanVariantSfxDeliverableOriginal;
interface Spec<S extends z.ZodTypeAny> {
  /** The request key carrying the value. */
  valueKey: string;
  schema: S;
  /** Thrown when the captured originals no longer match the comparison. */
  stale: string;
  /** Thrown when the value does not parse. */
  invalid: string;
  /** Checked in order before the value is parsed: the draft is refused with the message when a check holds. */
  before: readonly (readonly [refuses: (deliverable: Deliverable) => boolean, message: string])[];
  /** Checked in order after the value is parsed, ending with the unchanged check. */
  after: readonly (readonly [refuses: (value: z.infer<S>, deliverable: Deliverable) => boolean, message: string])[];
}
const spec = <S extends z.ZodTypeAny>(value: Spec<S>) => value;

export const SFX_DELIVERABLE_DRAFTS = {
  'edit-sfx-deliverable-name': spec({ valueKey: 'name', schema: HumanVariantSfxDeliverableNameSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before renaming it.',
    invalid: 'Use a nonempty SFX deliverable name of at most 500 characters.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.name, 'Change the recorded SFX deliverable name before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-export-format': spec({ valueKey: 'exportFormat', schema: HumanVariantSfxDeliverableExportFormatSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its export format.',
    invalid: 'Choose WAV for the SFX deliverable export format.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.exportFormat, 'Change the recorded SFX deliverable export format before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-variant-count': spec({ valueKey: 'variantCount', schema: HumanVariantSfxDeliverableVariantCountSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its variation count.',
    invalid: 'Use an integer SFX deliverable variation count from 1 to 1000.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.variantCount, 'Change the recorded SFX deliverable variation count before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-target-lufs': spec({ valueKey: 'targetLufs', schema: HumanVariantSfxDeliverableTargetLufsSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its target loudness.',
    invalid: 'Use a finite SFX deliverable target loudness from -36 to -5 LUFS.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.targetLufs, 'Change the recorded SFX deliverable target loudness before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-naming-template': spec({ valueKey: 'namingTemplate', schema: HumanVariantSfxDeliverableNamingTemplateSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its naming template.',
    invalid: 'Use 1 to 500 characters after trimming leading and trailing whitespace.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.namingTemplate, 'Change the recorded SFX deliverable naming template before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-pitch-range': spec({ valueKey: 'pitchRangeSemitones', schema: HumanVariantSfxDeliverablePitchRangeSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its pitch range.',
    invalid: 'Use a finite SFX deliverable pitch range from 0 to 24 semitones.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.variation.pitchRangeSemitones, 'Change the recorded SFX deliverable pitch range before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-gain-range': spec({ valueKey: 'gainRangeDb', schema: HumanVariantSfxDeliverableGainRangeSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its gain range.',
    invalid: 'Use a finite SFX deliverable gain range from 0 to 24 dB.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.variation.gainRangeDb, 'Change the recorded SFX deliverable gain range before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-timing-range': spec({ valueKey: 'timingRangeMilliseconds', schema: HumanVariantSfxDeliverableTimingRangeSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its timing range.',
    invalid: 'Use a finite SFX deliverable timing range from 0 to 5000 milliseconds.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.variation.timingRangeMilliseconds, 'Change the recorded SFX deliverable timing range before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-seed': spec({ valueKey: 'seed', schema: HumanVariantSfxDeliverableSeedSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its seed.',
    invalid: 'Use a signed safe integer SFX deliverable seed.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.variation.seed, 'Change the recorded SFX deliverable seed before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-tail': spec({ valueKey: 'tailMilliseconds', schema: HumanVariantSfxDeliverableTailSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its tail.',
    invalid: 'Use an integer SFX deliverable tail from 0 to 60000 milliseconds.',
    before: [
      [deliverable => deliverable.seamlessLoop, 'Tail editing is unavailable for a seamless-loop deliverable.'],
    ],
    after: [
      [(value, deliverable) => value === deliverable.tailMilliseconds, 'Change the recorded SFX deliverable tail before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-tags': spec({ valueKey: 'tags', schema: HumanVariantSfxDeliverableTagsInputSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its tags.',
    invalid: 'Use at most 100 comma-separated tags, each at most 100 characters.',
    before: [],
    after: [
      [(value, deliverable) => JSON.stringify(value) === JSON.stringify(deliverable.tags), 'Change the recorded SFX deliverable tags before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-start-tick': spec({ valueKey: 'startTick', schema: HumanVariantSfxDeliverableStartTickSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Start tick.',
    invalid: 'Use an integer SFX deliverable Start tick from 0 to Number.MAX_SAFE_INTEGER - 1.',
    before: [],
    after: [
      [(value, deliverable) => value >= deliverable.endTick, 'Use a Start tick before the recorded SFX deliverable End tick.'],
      [(value, deliverable) => value === deliverable.startTick, 'Change the recorded SFX deliverable Start tick before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-end-tick': spec({ valueKey: 'endTick', schema: HumanVariantSfxDeliverableEndTickSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its End tick.',
    invalid: 'Use a safe integer SFX deliverable End tick from 0 to Number.MAX_SAFE_INTEGER.',
    before: [],
    after: [
      [(value, deliverable) => value <= deliverable.startTick, 'Use an SFX deliverable End tick after its captured Start tick.'],
      [(value, deliverable) => value === deliverable.endTick, 'Change the recorded SFX deliverable End tick before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-seamless-loop': spec({ valueKey: 'seamlessLoop', schema: HumanVariantSfxDeliverableSeamlessLoopSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Seamless loop.',
    invalid: 'Use a boolean SFX deliverable Seamless loop setting.',
    before: [],
    after: [
      [(value, deliverable) => value === deliverable.seamlessLoop, 'Change the recorded SFX deliverable Seamless loop before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-loop-start-sample': spec({ valueKey: 'loopStartSample', schema: HumanVariantSfxDeliverableLoopStartSampleSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Loop start frame.',
    invalid: 'Use a safe whole SFX deliverable Loop start frame from 0 to 9007199254740990.',
    before: [
      [deliverable => deliverable.loopStartSample === undefined || deliverable.loopEndSample === undefined || !Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample >= deliverable.loopEndSample, 'The recorded SFX deliverable needs complete custom loop bounds before changing its Loop start frame.'],
    ],
    after: [
      [(value, deliverable) => value >= deliverable.loopEndSample!, 'Use a Loop start frame before the recorded Loop end frame.'],
      [(value, deliverable) => value === deliverable.loopStartSample, 'Change the recorded SFX deliverable Loop start frame before submitting this edit.'],
    ] }),
  'edit-sfx-deliverable-loop-end-sample': spec({ valueKey: 'loopEndSample', schema: HumanVariantSfxDeliverableLoopEndSampleSchema,
    stale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Loop end frame.',
    invalid: 'Use a safe whole SFX deliverable Loop end frame from 1 to 9007199254740991.',
    before: [
      [deliverable => deliverable.loopStartSample === undefined || deliverable.loopEndSample === undefined || !Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample >= deliverable.loopEndSample, 'The recorded SFX deliverable needs complete custom loop bounds before changing its Loop end frame.'],
    ],
    after: [
      [(value, deliverable) => value <= deliverable.loopStartSample!, 'Use a Loop end frame after the recorded Loop start frame.'],
      [(value, deliverable) => value === deliverable.loopEndSample, 'Change the recorded SFX deliverable Loop end frame before submitting this edit.'],
    ] }),
};
export type SfxDeliverableDraftAction = keyof typeof SFX_DELIVERABLE_DRAFTS;

/** The table entry as the shared steps read it. */
interface LooseSpec {
  valueKey: string; stale: string; invalid: string;
  schema: { safeParse(value: unknown): { success: true; data: unknown } | { success: false } };
  before: readonly (readonly [(deliverable: Deliverable) => boolean, string])[];
  after: readonly (readonly [(value: unknown, deliverable: Deliverable) => boolean, string])[];
}

export function sfxDeliverableEditRequest<A extends SfxDeliverableDraftAction>(action: A, captured: SfxDeliverableDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: unknown): Extract<HumanVariantRequest, { action: A }> {
  const spec = SFX_DELIVERABLE_DRAFTS[action] as unknown as LooseSpec;
  const context = sfxDeliverableDraftContext(captured.review, project, variant), originalContext = HumanVariantSfxDeliverableEditContextSchema.safeParse(captured.context), original = HumanVariantSfxDeliverableOriginalSchema.safeParse(captured.deliverable);
  const deliverable = original.success ? context.deliverables.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !deliverable || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(deliverable) !== JSON.stringify(original.data)) throw new Error(spec.stale);
  for (const [refuses, message] of spec.before) if (refuses(deliverable)) throw new Error(message);
  const proposed = spec.schema.safeParse(value);
  if (!proposed.success) throw new Error(spec.invalid);
  for (const [refuses, message] of spec.after) if (refuses(proposed.data, deliverable)) throw new Error(message);
  const request = HumanVariantRequestSchema.parse({ action, expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: deliverable, [spec.valueKey]: proposed.data }) as Record<string, any>;
  // The value is copied too, so a list such as the tags is never shared with the parsed request.
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    expectedSfxDeliverableEdit: structuredClone(request.expectedSfxDeliverableEdit), expectedDeliverable: structuredClone(request.expectedDeliverable), [spec.valueKey]: structuredClone(request[spec.valueKey]) } as Extract<HumanVariantRequest, { action: A }>;
}
