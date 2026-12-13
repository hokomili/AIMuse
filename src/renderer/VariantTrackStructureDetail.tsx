import type { HumanVariantTrackStructure, HumanVariantTrackStructureFrames } from '../common/human-variant-tracks';

const fields = [['parentId', 'Parent track ID'], ['compPlaybackEnabled', 'Comp playback']] as const;
const sides = ['base', 'main', 'variant'] as const;
function structureValue(values: HumanVariantTrackStructure | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  if (values[field] === undefined) return 'Not set';
  return field === 'compPlaybackEnabled' ? values.compPlaybackEnabled ? 'On' : 'Off' : values.parentId!;
}

export function VariantTrackStructureDetail({ values }: { values: HumanVariantTrackStructureFrames }) {
  return <details className="variants-track-structure">
    <summary tabIndex={0}>Parent and comp mode</summary>
    <p>Captured parent and comp-playback settings.</p>
    {fields.map(([field, label]) => <div key={field} className="variants-settings-field"><h4>{label}</h4>
      <dl className="variants-track-names">{sides.map(side => <div key={side}><dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt><dd aria-label={`${label} ${side}`} data-present={values[side] !== null}>{structureValue(values[side], field)}</dd></div>)}</dl>
    </div>)}
  </details>;
}
