import type { HumanVariantTrackProperties, HumanVariantTrackPropertyFrames } from '../common/human-variant-tracks';

const fields = [['kind', 'Type'], ['color', 'Color'], ['armed', 'Armed'], ['frozen', 'Frozen'], ['collapsed', 'Collapsed']] as const;
const sides = ['base', 'main', 'variant'] as const;
const kindLabels: Record<HumanVariantTrackProperties['kind'], string> = { audio: 'Audio', instrument: 'Instrument', midi: 'MIDI', folder: 'Folder', aux: 'Aux', master: 'Master' };
function propertyValue(values: HumanVariantTrackProperties | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  if (field === 'kind') return kindLabels[values.kind];
  if (field === 'color') return values.color === '' ? 'Empty' : values.color;
  return values[field] ? 'On' : 'Off';
}

export function VariantTrackPropertyDetail({ values }: { values: HumanVariantTrackPropertyFrames }) {
  return <details className="variants-track-properties">
    <summary tabIndex={0}>Track properties</summary>
    <p>Captured track type, color and flags.</p>
    {fields.map(([field, label]) => <div key={field} className="variants-settings-field"><h4>{label}</h4>
      <dl className="variants-track-names">{sides.map(side => <div key={side}><dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt><dd aria-label={`${label} ${side}`} data-present={values[side] !== null}>{propertyValue(values[side], field)}</dd></div>)}</dl>
    </div>)}
  </details>;
}
