import type { HumanVariantSfxStateFrames, HumanVariantSfxStateValues } from '../common/human-variant-sfx';

const sides = ['base', 'main', 'variant'] as const;
const fields = [['seamlessLoop', 'Seamless loop'], ['loopStartSample', 'Loop start sample'], ['loopEndSample', 'Loop end sample'], ['tailMilliseconds', 'Tail (ms)'], ['targetLufs', 'Target loudness (LUFS)']] as const;
function text(value: HumanVariantSfxStateValues | null, field: typeof fields[number][0]): string { return value === null ? 'Not present' : field === 'seamlessLoop' ? value.seamlessLoop ? 'On' : 'Off' : (field === 'loopStartSample' || field === 'loopEndSample') && value[field] === undefined ? 'Not set' : String(value[field]); }
export function VariantSfxStateDetail({ values }: { values: HumanVariantSfxStateFrames }) {
  return <details className="variants-sfx-state">
    <summary>Loop, tail and loudness</summary>
    <p>Captured loop, tail and loudness preferences. Conflicts cover the whole deliverable.</p>
    {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
      <h4>{label}</h4><dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`${label} ${side}`} data-present={values[side] !== null} data-defined={field === 'loopStartSample' || field === 'loopEndSample' ? values[side] !== null && values[side]?.[field] !== undefined : undefined}>{text(values[side], field)}</dd>
      </div>)}</dl>
    </div>)}
  </details>;
}
