import type { HumanVariantComparison } from '../../src/common/human-variants';

/** The public core/MCP packet stays separate from the human-only authoring contexts. */
export function comparisonCore(value: HumanVariantComparison) {
  return { variantId: value.variantId, changes: value.changes, rootChanges: value.rootChanges, comparisonCapture: value.comparisonCapture, conflicts: value.conflicts };
}
