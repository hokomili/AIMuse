import { useState } from 'react';
import type { HumanVariantOrderChange, HumanVariantOrderField } from '../common/human-variant-orders';

const orderLabels: Record<HumanVariantOrderField, string> = { tempoOrder: 'Tempo order', timeSignatureOrder: 'Meter order', markerOrder: 'Marker order', sectionOrder: 'Section order', trackOrder: 'Track order' };
const pageSize = 50;
const sides = ['base', 'main', 'variant'] as const;

export function VariantOrderDetail({ field, values }: { field: HumanVariantOrderField; values: HumanVariantOrderChange }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values[side].length)) / pageSize));
  const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize; const label = orderLabels[field];
  return <details className="variants-text-detail variants-order-detail">
    <summary>{label} values</summary>
    <p>Entries keep their original positions. Identifiers distinguish items with the same label.</p>
    <nav className="variants-order-pages" aria-label={`${label} pages`}>
      <button type="button" aria-label={`Previous ${label.toLowerCase()} page`} disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label={`Next ${label.toLowerCase()} page`} disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    {sides.map(side => {
      const entries = values[side]; const shown = entries.slice(offset, offset + pageSize);
      return <div key={side} className="variants-order-values">
        <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
        <p>{shown.length ? `Entries ${offset + 1}–${Math.min(offset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No entries in this range (${entries.length} total).` : 'No entries.'}</p>
        <ol start={offset + 1} tabIndex={0} aria-label={`${label} ${side}`}>
          {shown.map((entry, index) => <li key={offset + index}><span>{entry.label}</span><small>{entry.id}</small></li>)}
        </ol>
      </div>;
    })}
  </details>;
}
