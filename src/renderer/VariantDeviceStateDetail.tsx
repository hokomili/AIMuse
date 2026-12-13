import type { HumanVariantDeviceStateFrames, HumanVariantDeviceStateValues } from '../common/human-variant-devices';

const sides = ['base', 'main', 'variant'] as const;
const fields = [['bypassed', 'Bypassed'], ['degraded', 'Degraded'], ['latencySamples', 'Latency samples']] as const;
function value(values: HumanVariantDeviceStateValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : field === 'latencySamples' ? String(values.latencySamples) : values[field] ? 'On' : 'Off'; }
export function VariantDeviceStateDetail({ values }: { values: HumanVariantDeviceStateFrames }) {
  return <details className="variants-device-state">
    <summary>Device state</summary>
    <p>Recorded bypass and degraded flags, with latency in samples.</p>
    {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
      <h4>{label}</h4>
      <dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`${label} ${side}`} data-present={values[side] !== null}>{value(values[side], field)}</dd>
      </div>)}</dl>
    </div>)}
  </details>;
}
