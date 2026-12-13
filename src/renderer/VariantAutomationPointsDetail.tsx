import { useState } from 'react';
import type { HumanVariantAutomationPoints, HumanVariantAutomationPointValues } from '../common/human-variant-automation';

const sides = ['base', 'main', 'variant'] as const;
const fields = [['id', 'Recorded ID'], ['tick', 'Tick'], ['value', 'Value'], ['curve', 'Curve'], ['tension', 'Tension']] as const;
const pageSize = 50;
function text(values: HumanVariantAutomationPointValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : field === 'tension' && values.tension === undefined ? 'Not set' : String(values[field]); }
export function VariantAutomationPointsDetail({ values }: { values: HumanVariantAutomationPoints }) {
  const [pointPageIndex, setPointPageIndex] = useState(0); const [orderPageIndex, setOrderPageIndex] = useState(0);
  const pointPageCount = Math.max(1, Math.ceil(values.rows.length / pageSize)); const pointPage = Math.min(pointPageIndex, pointPageCount - 1); const pointOffset = pointPage * pageSize;
  const orderPageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values.order[side]?.length ?? 0)) / pageSize)); const orderPage = Math.min(orderPageIndex, orderPageCount - 1); const orderOffset = orderPage * pageSize;
  function presence(side: typeof sides[number]): string { if (!values.presence[side]) return 'Not present'; const count = values.rows.filter(row => row.values[side] !== null).length; return `${count} ${count === 1 ? 'entry' : 'entries'}`; }
  return <details className="variants-automation-points">
    <summary>Automation points</summary>
    <p>Captured point keys, records and order. Conflicts cover the whole lane.</p>
    <div className="variants-settings-field"><h4>Point maps</h4><dl>{sides.map(side => <div key={side}>
      <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
      <dd aria-label={`Points ${side} presence`} data-present={values.presence[side]}>{presence(side)}</dd>
    </div>)}</dl></div>
    <nav className="variants-order-pages" aria-label="Automation point records pages">
      <button type="button" aria-label="Previous automation point records page" disabled={pointPage === 0} onClick={() => setPointPageIndex(pointPage - 1)}>Previous</button>
      <span aria-live="polite">Page {pointPage + 1} of {pointPageCount}</span>
      <button type="button" aria-label="Next automation point records page" disabled={pointPage + 1 >= pointPageCount} onClick={() => setPointPageIndex(pointPage + 1)}>Next</button>
    </nav>
    {values.rows.length ? <p>Entries {pointOffset + 1}–{Math.min(pointOffset + pageSize, values.rows.length)} of {values.rows.length}</p> : <p>No point entries.</p>}
    <ol className="variants-automation-point-values" start={pointOffset + 1} tabIndex={0} aria-label="Captured automation point records">
      {values.rows.slice(pointOffset, pointOffset + pageSize).map((row, index) => <li key={pointOffset + index}>
        <h4>Point</h4><small aria-label="Point key">{row.pointId}</small>
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4><dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null} data-defined={field === 'tension' ? row.values[side] !== null && row.values[side]?.tension !== undefined : undefined}>{text(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
    <details className="variants-automation-point-order">
      <summary>Point order</summary>
      <p>Captured point IDs in recorded order.</p>
      <nav className="variants-order-pages" aria-label="Automation point order pages">
        <button type="button" aria-label="Previous automation point order page" disabled={orderPage === 0} onClick={() => setOrderPageIndex(orderPage - 1)}>Previous</button>
        <span aria-live="polite">Page {orderPage + 1} of {orderPageCount}</span>
        <button type="button" aria-label="Next automation point order page" disabled={orderPage + 1 >= orderPageCount} onClick={() => setOrderPageIndex(orderPage + 1)}>Next</button>
      </nav>
      <div className="variants-take-clip-columns">{sides.map(side => {
        const entries = values.order[side]; const shown = entries?.slice(orderOffset, orderOffset + pageSize) ?? [];
        return <div key={side} className="variants-take-clip-side">
          <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
          <p aria-label={`Point IDs ${side} presence`} data-present={entries !== null}>{entries === null ? 'Not present' : shown.length ? `Entries ${orderOffset + 1}–${Math.min(orderOffset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No entries in this range (${entries.length} total).` : 'No entries.'}</p>
          {entries !== null && <ol start={orderOffset + 1} tabIndex={0} aria-label={`Point IDs ${side}`}>{shown.map((id, index) => <li key={orderOffset + index}>{id}</li>)}</ol>}
        </div>;
      })}</div>
    </details>
  </details>;
}
