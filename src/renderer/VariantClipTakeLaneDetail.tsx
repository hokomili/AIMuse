import type { HumanVariantClipTakeLaneFrames } from '../common/human-variant-clips';

const sides = ['base', 'main', 'variant'] as const;
export function VariantClipTakeLaneDetail({ values }: { values: HumanVariantClipTakeLaneFrames }) {
  return <details className="variants-clip-take-lane">
    <summary tabIndex={0}>Take lane binding</summary>
    <p>Captured take-lane identifier.</p>
    <h4>Take lane ID</h4>
    <dl className="variants-track-names">{sides.map(side => <div key={side}>
      <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
      <dd aria-label={`Take lane ID ${side}`} data-present={values[side] !== null}>{values[side] === null ? 'Not present' : values[side]!.takeLaneId ?? 'Not set'}</dd>
    </div>)}</dl>
  </details>;
}
