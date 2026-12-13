import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantRequest } from '../common/human-variants';
import { SelectiveVariantMergeChoicesSchema, type SelectiveVariantMergeChoices } from '../common/variant-selective-merge-choices';
import { VariantMergeSelectionSchema } from '../common/variant-selective-merge';
import { currentVariantReview, type VariantReview } from './variant-dialog-model';

type MergeRequest = Extract<HumanVariantRequest, { action: 'merge' }>;
export interface SelectiveVariantMergeDraftCapture {
  observedProject: AIMuseProject;
  observedReview: VariantReview;
  projectState: string;
  comparisonState: string;
  frame: MergeRequest;
  frameState: string;
  choices: SelectiveVariantMergeChoices;
  choicesState: string;
  projectName: string;
  variantName: string;
}
export function captureSelectiveVariantMergeDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): SelectiveVariantMergeDraftCapture | undefined {
  try {
    if (!review || !variant || !Object.hasOwn(project.variants, variant.id) || project.variants[variant.id] !== variant || !currentVariantReview(review, project, variant)) return undefined;
    const choices = SelectiveVariantMergeChoicesSchema.safeParse(review.comparison.selectiveMergeChoices);
    const parsed = HumanVariantRequestSchema.safeParse({ action: 'merge', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture });
    if (!choices.success || !parsed.success || parsed.data.action !== 'merge' || JSON.stringify(choices.data.comparisonCapture) !== JSON.stringify(parsed.data.expectedComparison)) return undefined;
    return { observedProject: project, observedReview: review, projectState: JSON.stringify(project), comparisonState: JSON.stringify(review.comparison), frame: parsed.data, frameState: JSON.stringify(parsed.data), choices: choices.data, choicesState: JSON.stringify(choices.data), projectName: project.name, variantName: variant.name };
  } catch { return undefined; }
}
export function currentSelectiveVariantMergeDraft(capture: SelectiveVariantMergeDraftCapture | undefined, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): boolean {
  try {
    return Boolean(capture && review && variant && capture.observedProject === project && capture.observedReview === review && Object.hasOwn(project.variants, variant.id) && project.variants[variant.id] === variant
      && capture.projectState === JSON.stringify(project) && capture.comparisonState === JSON.stringify(review.comparison) && capture.frameState === JSON.stringify(capture.frame) && capture.choicesState === JSON.stringify(capture.choices)
      && capture.projectName === project.name && capture.variantName === variant.name && capture.frame.selection === undefined && currentVariantReview(review, project, variant));
  } catch { return false; }
}
export function selectiveVariantMergeDraft(capture: SelectiveVariantMergeDraftCapture, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, selection: unknown): MergeRequest {
  if (!currentSelectiveVariantMergeDraft(capture, review, project, variant)) throw new Error('Variant selection review changed. Compare and Begin again before merging selected changes.');
  const parsed = VariantMergeSelectionSchema.safeParse(selection);
  if (!parsed.success || parsed.data.roots.some(field => !capture.choices.roots.includes(field)) || parsed.data.entities.some(row => !capture.choices.entities.some(choice => choice.map === row.map && choice.id === row.id))) throw new Error('Choose explicit current pending variant changes from this review.');
  return HumanVariantRequestSchema.parse({ ...structuredClone(capture.frame), selection: parsed.data }) as MergeRequest;
}
