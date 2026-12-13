import { useState } from 'react';
import { VariantTakeLaneClipDetail } from './VariantTakeLaneClipDetail';
import type { HumanVariantTakeLaneChange, HumanVariantTakeLaneChangeKind, HumanVariantTakeLaneValues } from '../common/human-variant-take-lanes';

const labels: Record<HumanVariantTakeLaneChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const fields = [['name', 'Name'], ['trackId', 'Track ID'], ['active', 'Active']] as const;
const pageSize = 50;
function value(values: HumanVariantTakeLaneValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : field === 'active' ? values.active ? 'On' : 'Off' : values[field]; }
export function VariantTakeLaneDetail({ rows }: { rows: HumanVariantTakeLaneChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-take-lane-detail">
    <summary>Take lane changes</summary>
    <p>Captured lane names, track identifiers and active states. Change flags cover the whole lane.</p>
    <nav className="variants-order-pages" aria-label="Take lane changes pages">
      <button type="button" aria-label="Previous take lane changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next take lane changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-take-lane-values" start={offset + 1} tabIndex={0} aria-label="Captured take lane changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.values.variant?.name ?? row.values.main?.name ?? row.values.base?.name ?? 'Unavailable lane'}</h4>
        <small aria-label="Take lane identifier">{row.laneId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-lane conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{value(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
        {row.clipIds && <VariantTakeLaneClipDetail values={row.clipIds} />}
      </li>)}
    </ol>
  </details>;
}
