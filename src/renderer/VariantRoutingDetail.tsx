import { useState } from 'react';
import type { HumanVariantRoutingChange, HumanVariantRoutingChangeKind, HumanVariantRoutingValues } from '../common/human-variant-routing';

const labels: Record<HumanVariantRoutingChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const sendFields = [['sourceTrackId', 'Source track ID'], ['destinationTrackId', 'Destination track ID'], ['gainDb', 'Gain (dB)'], ['preFader', 'Pre-fader'], ['enabled', 'Enabled']] as const;
const sidechainFields = [['sourceTrackId', 'Source track ID'], ['destinationDeviceId', 'Destination device ID'], ['busIndex', 'Bus index'], ['enabled', 'Enabled']] as const;
type Field = typeof sendFields[number][0] | typeof sidechainFields[number][0];
const pageSize = 50;
function text(values: HumanVariantRoutingValues | null, field: Field): string {
  if (values === null) return 'Not present';
  const value = (values as unknown as Record<Field, string | number | boolean>)[field];
  return typeof value === 'boolean' ? value ? 'On' : 'Off' : String(value);
}
export function VariantRoutingDetail({ rows }: { rows: HumanVariantRoutingChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-routing-detail">
    <summary>Routing changes</summary>
    <p>Captured send and sidechain values. Change flags cover each whole routing entry.</p>
    <nav className="variants-order-pages" aria-label="Routing changes pages">
      <button type="button" aria-label="Previous routing changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next routing changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-routing-values" start={offset + 1} tabIndex={0} aria-label="Captured routing changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index} data-map={row.map}>
        <h4>{row.map === 'sends' ? 'Send' : 'Sidechain'}</h4>
        <small aria-label="Routing identifier">{row.routingId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">This routing entry conflicts.</p>}
        {(row.map === 'sends' ? sendFields : sidechainFields).map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{text(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
  </details>;
}
