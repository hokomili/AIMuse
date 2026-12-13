import { useState } from 'react';
import type { HumanVariantDeviceParameters, HumanVariantDeviceParameterValues } from '../common/human-variant-devices';

const sides = ['base', 'main', 'variant'] as const;
const fields = [['id', 'Recorded ID'], ['name', 'Name'], ['value', 'Value'], ['defaultValue', 'Default value'], ['min', 'Minimum'], ['max', 'Maximum'], ['unit', 'Unit'], ['automatable', 'Automatable']] as const;
const pageSize = 50;
function value(values: HumanVariantDeviceParameterValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : field === 'unit' ? values.unit === undefined ? 'Unset' : values.unit === '' ? 'Empty text' : values.unit : field === 'automatable' ? values.automatable ? 'On' : 'Off' : String(values[field]); }
export function VariantDeviceParameterDetail({ values }: { values: HumanVariantDeviceParameters }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(values.rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  function presence(side: typeof sides[number]): string { if (!values.presence[side]) return 'Not present'; const count = values.rows.filter(row => row.values[side] !== null).length; return `${count} ${count === 1 ? 'entry' : 'entries'}`; }
  return <details className="variants-device-parameters">
    <summary>Device parameters</summary>
    <p>Captured parameter keys and records. Conflicts cover the whole device.</p>
    <div className="variants-settings-field"><h4>Parameter maps</h4><dl>{sides.map(side => <div key={side}>
      <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
      <dd aria-label={`Parameters ${side} presence`} data-present={values.presence[side]}>{presence(side)}</dd>
    </div>)}</dl></div>
    <nav className="variants-order-pages" aria-label="Device parameters pages">
      <button type="button" aria-label="Previous device parameters page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next device parameters page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    {values.rows.length ? <p>Entries {offset + 1}–{Math.min(offset + pageSize, values.rows.length)} of {values.rows.length}</p> : <p>No parameter entries.</p>}
    <ol className="variants-device-parameter-values" start={offset + 1} tabIndex={0} aria-label="Captured device parameter records">
      {values.rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>Parameter</h4><small aria-label="Parameter key">{row.parameterId}</small>
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4><dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null} data-defined={field === 'unit' ? row.values[side] !== null && row.values[side]!.unit !== undefined : undefined}>{value(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
  </details>;
}
