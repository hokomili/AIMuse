import { useState } from 'react';
import type { HumanVariantTimingChange, HumanVariantTimingChangeKind, HumanVariantTimingValues } from '../common/human-variant-timing';

const changeLabels: Record<HumanVariantTimingChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
function precise(value: number): string { return Object.is(value, -0) ? '-0' : String(value); }
function capturedValues(values: HumanVariantTimingValues | null): Record<string, string> {
  if (values === null) return {};
  return values.kind === 'tempo' ? { Position: `${precise(values.tick)} ticks`, BPM: `${precise(values.bpm)} BPM`, 'Outgoing curve': values.curve === 'linear' ? 'Linear' : 'Step' } : { Position: `${precise(values.tick)} ticks`, Numerator: precise(values.numerator), Denominator: precise(values.denominator) };
}

export function VariantTimingDetail({ rows }: { rows: HumanVariantTimingChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-timing-detail">
    <summary>Tempo and meter changes</summary>
    <p>Captured positions, tempo values, outgoing curves and meter values. Change flags cover the whole event.</p>
    <nav className="variants-order-pages" aria-label="Tempo and meter changes pages">
      <button type="button" aria-label="Previous tempo and meter changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next tempo and meter changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-timing-values" start={offset + 1} tabIndex={0} aria-label="Captured tempo and meter changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => {
        const fields = row.map === 'tempoEvents' ? ['Position', 'BPM', 'Outgoing curve'] : ['Position', 'Numerator', 'Denominator'];
        const values = { base: capturedValues(row.values.base), main: capturedValues(row.values.main), variant: capturedValues(row.values.variant) };
        return <li key={offset + index}>
          <h4>{row.map === 'tempoEvents' ? 'Tempo event' : 'Meter event'}</h4>
          <small aria-label="Timing event identifier">{row.eventId}</small>
          <p>Variant: {changeLabels[row.branchChange]} · Main: {changeLabels[row.mainChange]}.</p>
          {row.conflict && <p className="warning">Whole-event conflict.</p>}
          {fields.map(field => <div key={field} className="variants-settings-field"><h4>{field}</h4>
            <dl className="variants-track-names">{sides.map(side => <div key={side}><dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt><dd aria-label={`${field} ${side}`} data-present={row.values[side] !== null}>{values[side][field] ?? 'Not present'}</dd></div>)}</dl>
          </div>)}
        </li>;
      })}
    </ol>
  </details>;
}
