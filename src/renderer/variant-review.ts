// The reviewed comparison every variant draft starts from, and the frames that tie it to one project and variant.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantComparison, HumanVariantFrame, HumanVariantProjectFrame } from '../common/human-variants';

export interface VariantReview {
  observedProject: AIMuseProject;
  expectedProject: HumanVariantProjectFrame;
  expectedVariant: HumanVariantFrame;
  comparison: HumanVariantComparison;
}

export function variantProjectFrame(project: AIMuseProject): HumanVariantProjectFrame {
  return { projectId: project.id, createdAt: project.createdAt, revision: project.revision };
}

export function activeVariantFrame(variant: Variant | undefined): HumanVariantFrame | undefined {
  if (!variant || variant.status !== 'active') return undefined;
  return { variantId: variant.id, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision };
}

export function validVariantName(value: string): boolean { return value.length <= 200 && Boolean(value.trim()); }

export function currentVariantReview(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): boolean {
  const frame = activeVariantFrame(variant);
  if (!review || !frame || review.observedProject !== project) return false;
  const expected = review.expectedVariant; const capture = review.comparison.comparisonCapture;
  return review.expectedProject.projectId === project.id && review.expectedProject.createdAt === project.createdAt && review.expectedProject.revision === project.revision
    && frame.variantId === expected.variantId && frame.createdAt === expected.createdAt && frame.revision === expected.revision && frame.baseCheckpointId === expected.baseCheckpointId && frame.snapshotAssetId === expected.snapshotAssetId && frame.projectRevision === expected.projectRevision
    && review.comparison.variantId === frame.variantId
    && capture.projectId === project.id && capture.projectRevision === project.revision && capture.variantId === frame.variantId && capture.variantRevision === frame.revision;
}
