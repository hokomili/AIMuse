import type { HumanVariantClipColorFrames } from '../common/human-variant-clips';

const sides = ['base', 'main', 'variant'] as const;
export function VariantClipColorDetail({ values }: { values: HumanVariantClipColorFrames }) {
  return <details className="variants-clip-color">
    <summary tabIndex={0}>Clip color</summary>
    <p>Captured color text.</p>
    <dl className="variants-track-names">{sides.map(side => <div key={side}>
      <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
      <dd aria-label={`Color ${side}`} data-present={values[side] !== null}>{values[side] === null ? 'Not present' : values[side] === '' ? 'Empty' : values[side]}</dd>
    </div>)}</dl>
  </details>;
}
