import { useState } from 'react';
import type { HumanVariantTakeLaneClipFrames } from '../common/human-variant-take-lanes';

const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
export function VariantTakeLaneClipDetail({ values }: { values: HumanVariantTakeLaneClipFrames }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values[side]?.length ?? 0)) / pageSize));
  const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-take-lane-clips">
    <summary tabIndex={0}>Clip membership</summary>
    <p>Captured clip IDs in recorded order.</p>
    <nav className="variants-order-pages" aria-label="Take lane clip IDs pages">
      <button type="button" aria-label="Previous take lane clip IDs page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next take lane clip IDs page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <div className="variants-take-clip-columns">{sides.map(side => {
      const entries = values[side]; const shown = entries?.slice(offset, offset + pageSize) ?? [];
      return <div key={side} className="variants-take-clip-side">
        <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
        <p aria-label={`Clip IDs ${side} presence`} data-present={entries !== null}>{entries === null ? 'Not present' : shown.length ? `Entries ${offset + 1}–${Math.min(offset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No entries in this range (${entries.length} total).` : 'No entries.'}</p>
        {entries !== null && <ol start={offset + 1} tabIndex={0} aria-label={`Clip IDs ${side}`}>
          {shown.map((id, index) => <li key={offset + index}>{id}</li>)}
        </ol>}
      </div>;
    })}</div>
  </details>;
}
