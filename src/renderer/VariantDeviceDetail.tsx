import { useState } from 'react';
import { VariantDeviceStateDetail } from './VariantDeviceStateDetail';
import { VariantDeviceParameterDetail } from './VariantDeviceParameterDetail';
import type { HumanVariantDeviceChange, HumanVariantDeviceChangeKind, HumanVariantDeviceValues } from '../common/human-variant-devices';

const labels: Record<HumanVariantDeviceChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const fields = [['name', 'Name'], ['trackId', 'Track ID'], ['format', 'Format'], ['builtinKind', 'Built-in kind']] as const;
const pageSize = 50;
function value(values: HumanVariantDeviceValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : field === 'builtinKind' ? values.builtinKind ?? 'Unset' : values[field]; }
export function VariantDeviceDetail({ rows }: { rows: HumanVariantDeviceChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-device-detail">
    <summary>Device changes</summary>
    <p>Captured device names, track identifiers, formats and built-in kinds. Change flags cover the whole device.</p>
    <nav className="variants-order-pages" aria-label="Device changes pages">
      <button type="button" aria-label="Previous device changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next device changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-device-values" start={offset + 1} tabIndex={0} aria-label="Captured device changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>Device</h4>
        <small aria-label="Device identifier">{row.deviceId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-device conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{value(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
        {row.state && <VariantDeviceStateDetail values={row.state} />}
        {row.parameters && <VariantDeviceParameterDetail values={row.parameters} />}
      </li>)}
    </ol>
  </details>;
}
