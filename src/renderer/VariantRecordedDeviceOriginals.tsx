import type { HumanVariantDeviceBypassEditContext, HumanVariantDeviceOriginal } from '../common/human-variants';

export function EntityOriginal({ row }: { row: HumanVariantDeviceOriginal | HumanVariantDeviceBypassEditContext['tracks'][number] }) {
  return <><dd>{row.id}</dd><dd>Created {row.createdAt}</dd><dd>Creator {row.createdBy}</dd><dd>Updated {row.updatedAt}</dd><dd>Last editor {row.updatedBy}</dd><dd>Revision {row.revision}</dd></>;
}
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
function SavedSettings({ value, label }: { value: unknown; label: string }) {
  if (value === undefined) return <dl className="variants-meter-scope"><div><dt>{label}</dt><dd>Not set</dd></div></dl>;
  if (value === null || typeof value !== 'object') return <dl className="variants-meter-scope"><div><dt>{label}</dt><dd>{typeof value === 'boolean' ? value ? 'Yes' : 'No' : value === '' ? 'Empty' : String(value)}</dd></div></dl>;
  const rows = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item] as const) : Object.entries(value);
  return <details className="variants-text-detail"><summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{label} · {rows.length}</summary>
    <div>{rows.length ? rows.map(([key, item]) => <SavedSettings key={key} label={Array.isArray(value) ? 'Position ' + key : key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase())} value={item} />) : <dl className="variants-meter-scope"><div><dt>Saved settings</dt><dd>Empty</dd></div></dl>}</div>
  </details>;
}
export function DeviceOriginals({ device, position }: { device: HumanVariantDeviceOriginal; position: number }) {
  return <details className="variants-text-detail"><summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Recorded device {position} · {device.name} · {device.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured recorded device originals ' + position}>
      <div><dt>Device</dt><dd>{device.name}</dd><EntityOriginal row={device} /></div><div><dt>Owner</dt><dd>{device.trackId}</dd></div><div><dt>Format</dt><dd>{device.format}</dd></div>
      <div><dt>Built-in kind</dt><dd>{optional(device.builtinKind)}</dd></div><div><dt>Plugin ID</dt><dd>{optional(device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(device.vendor)}</dd></div>
      <div><dt>Bypassed</dt><dd>{device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Degraded</dt><dd>{device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{device.latencySamples}</dd></div>
      <div><dt>Saved state asset</dt><dd>{optional(device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(device.presetName)}</dd></div>
    </dl>
    <details className="variants-text-detail"><summary>Recorded parameters · {Object.keys(device.parameters).length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured recorded device parameters ' + position}>{Object.entries(device.parameters).length ? Object.entries(device.parameters).map(([key, parameter]) => <div key={key}><dt>Parameter key</dt><dd>{key}</dd><dd>{parameter.id}</dd><dd>{parameter.name}</dd><dd>Value {parameter.value}</dd><dd>Default {parameter.defaultValue}</dd><dd>Range {parameter.min} to {parameter.max}</dd><dd>Unit {optional(parameter.unit)}</dd><dd>Automatable {parameter.automatable ? 'Yes' : 'No'}</dd></div>) : <div><dt>Parameters</dt><dd>Empty</dd></div>}</dl>
    </details>
    <div aria-label={'Captured recorded device instrument settings ' + position}><SavedSettings label="Saved SoundFont settings" value={device.soundfont} /><SavedSettings label="Saved Sampler settings" value={device.sampler} /><SavedSettings label="Saved Drum Rack settings" value={device.drumRack} /></div>
  </details>;
}
