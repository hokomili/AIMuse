import { describe, expect, it } from 'vitest';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import { HumanVariantComparisonSummarySchema } from '../../src/common/human-variants';
import { activeVariantFrame, currentVariantReview, variantProjectFrame } from '../../src/renderer/variant-review';
import { comparisonCases } from '../fixtures/variant-comparison-cases';
import { installVariantEditor, variantWorkspace, type VariantFixtureWindow } from '../fixtures/variant-editor';

// Use the same malformed RPC payloads as the browser. A fresh target per row
// keeps sparse arrays, non-finite numbers and missing fields intact.
async function compare(key?: string, fault?: string) {
  const { first, projects, state } = variantWorkspace();
  const target = {} as VariantFixtureWindow & { aimuse: AIMuseDesktopAPI };
  installVariantEditor({ projects, state, target });
  if (key) Object.assign(target, { [key]: fault });
  const variant = first.variants.variant_primary;
  const expectedProject = variantProjectFrame(first), expectedVariant = activeVariantFrame(variant)!;
  const response = await target.aimuse.manageHumanVariants({ action: 'compare', expectedProject, expectedVariant });
  expect(target.__variantRequests).toEqual([{ action: 'compare', expectedProject, expectedVariant }]);
  expect(target.__variantOtherCalls).toEqual([]);
  expect(target.__variantProjects[first.id]).toEqual(first);
  if (response.kind !== 'comparison') throw new Error('Fixture did not produce a comparison');
  const comparison = response.comparison;
  return HumanVariantComparisonSummarySchema.safeParse(comparison).success &&
    currentVariantReview({ observedProject: first, expectedProject, expectedVariant, comparison }, first, variant);
}

describe('comparison admission', () => {
  it('accepts an unmodified comparison for the observed project', async () => {
    expect(await compare()).toBe(true);
  });
  for (const [key, cases] of Object.entries(comparisonCases)) {
    describe(key, () => {
      for (const { label, fault } of cases) {
        it('rejects ' + label, async () => { expect(await compare(key, fault)).toBe(false); });
      }
    });
  }
});
