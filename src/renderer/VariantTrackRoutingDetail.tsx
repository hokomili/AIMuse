import type { HumanVariantTrackRouting, HumanVariantTrackRoutingFrames } from '../common/human-variant-tracks';

const fields = [['outputTrackId', 'Output track ID'], ['inputDeviceId', 'Input device ID'], ['inputChannels', 'Input channels'], ['midiInputDeviceId', 'MIDI input device ID'], ['midiOutputDeviceId', 'MIDI output device ID'], ['monitor', 'Monitor']] as const;
const sides = ['base', 'main', 'variant'] as const;
const monitorLabels: Record<HumanVariantTrackRouting['monitor'], string> = { off: 'Off', auto: 'Auto', on: 'On' };
function routingValue(values: HumanVariantTrackRouting | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  const value = values[field];
  if (value === undefined) return 'Not set';
  if (field === 'monitor') return monitorLabels[values.monitor];
  if (Array.isArray(value)) return value.length ? value.map(channel => Object.is(channel, -0) ? '-0' : String(channel)).join(', ') : 'No channels';
  return value === '' ? 'Empty' : value;
}

export function VariantTrackRoutingDetail({ values }: { values: HumanVariantTrackRoutingFrames }) {
  return <details className="variants-track-routing">
    <summary tabIndex={0}>Routing values</summary>
    <p>Captured routing settings.</p>
    {fields.map(([field, label]) => <div key={field} className="variants-settings-field"><h4>{label}</h4>
      <dl className="variants-track-names">{sides.map(side => <div key={side}><dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt><dd aria-label={`${label} ${side}`} data-present={values[side] !== null}>{routingValue(values[side], field)}</dd></div>)}</dl>
    </div>)}
  </details>;
}
