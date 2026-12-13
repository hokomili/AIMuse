// The change resolver compares one field at a time. Exercise each resolution
// on one field. For every other field, the divergent edit checks all three
// observed values (base, Main and variant) together.
export function comparisonModes<F extends string, M extends string>(
  fields: readonly F[],
  [branchOnly, mainOnly, converged, divergent]: readonly [M, M, M, M],
) {
  if (!fields.length) throw new Error('A comparison requires a field.');
  return [
    ...[branchOnly, mainOnly, converged].map(mode => [fields[0], mode] as const),
    ...fields.map(field => [field, divergent] as const),
  ];
}
