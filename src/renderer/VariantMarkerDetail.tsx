import { useState } from 'react';
import type { HumanVariantMarkerChange, HumanVariantMarkerChangeKind, HumanVariantMarkerValues } from '../common/human-variant-markers';

const changeLabels: Record<HumanVariantMarkerChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const kindLabels: Record<HumanVariantMarkerValues['kind'], string> = { marker: 'Marker', region: 'Region', cue: 'Cue' };
const fields = [['name', 'Name'], ['kind', 'Type'], ['color', 'Color'], ['tick', 'Start'], ['endTick', 'End']] as const;
const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
function markerValue(values: HumanVariantMarkerValues | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  if (field === 'kind') return kindLabels[values.kind];
  if (field === 'endTick' && values.endTick === undefined) return 'Not set';
  if (field === 'tick' || field === 'endTick') return `${Object.is(values[field], -0) ? '-0' : String(values[field])} ticks`;
  return field === 'color' && values.color === '' ? 'Empty' : values[field];
}

export function VariantMarkerDetail({ rows }: { rows: HumanVariantMarkerChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-marker-detail">
    <summary>Marker changes</summary>
    <p>Captured marker names, types, colors and ranges. Change flags cover the whole marker.</p>
    <nav className="variants-order-pages" aria-label="Marker changes pages">
      <button type="button" aria-label="Previous marker changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next marker changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-marker-values" start={offset + 1} tabIndex={0} aria-label="Captured marker changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.values.variant?.name ?? row.values.main?.name ?? row.values.base?.name ?? 'Unavailable marker'}</h4>
        <small aria-label="Marker identifier">{row.markerId}</small>
        <p>Variant: {changeLabels[row.branchChange]} · Main: {changeLabels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-marker conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl className="variants-track-names">{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{markerValue(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
  </details>;
}
