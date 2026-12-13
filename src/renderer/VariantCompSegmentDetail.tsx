import { useState } from 'react';
import type { HumanVariantCompSegmentChange, HumanVariantCompSegmentChangeKind, HumanVariantCompSegmentValues } from '../common/human-variant-comp-segments';

const labels: Record<HumanVariantCompSegmentChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const fields = [['trackId', 'Track ID'], ['takeLaneId', 'Take lane ID'], ['startTick', 'Start tick'], ['endTick', 'End tick']] as const;
const pageSize = 50;
function value(values: HumanVariantCompSegmentValues | null, field: typeof fields[number][0]): string { return values === null ? 'Not present' : String(values[field]); }
export function VariantCompSegmentDetail({ rows }: { rows: HumanVariantCompSegmentChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-comp-segment-detail">
    <summary>Comp segment changes</summary>
    <p>Captured track and take identifiers, with exact start and end ticks. Change flags cover the whole segment.</p>
    <nav className="variants-order-pages" aria-label="Comp segment changes pages">
      <button type="button" aria-label="Previous comp segment changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next comp segment changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-comp-segment-values" start={offset + 1} tabIndex={0} aria-label="Captured comp segment changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>Comp segment</h4>
        <small aria-label="Comp segment identifier">{row.segmentId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-segment conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{value(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
  </details>;
}
