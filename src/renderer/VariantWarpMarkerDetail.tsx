import { useState } from 'react';
import type { HumanVariantWarpMarkerFrames } from '../common/human-variant-clips';

const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
function number(value: number): string { return Object.is(value, -0) ? '-0' : String(value); }
export function VariantWarpMarkerDetail({ values }: { values: HumanVariantWarpMarkerFrames }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values[side]?.kind === 'audio' ? values[side].markers.length : 0)) / pageSize));
  const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-warp-markers">
    <summary tabIndex={0}>Warp marker sequences</summary>
    <p>Captured marker IDs, source samples and project ticks in recorded order.</p>
    <nav className="variants-order-pages" aria-label="Warp marker sequences pages">
      <button type="button" aria-label="Previous warp markers page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next warp markers page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <div className="variants-warp-columns">{sides.map(side => {
      const frame = values[side]; const entries = frame?.kind === 'audio' ? frame.markers : []; const shown = entries.slice(offset, offset + pageSize);
      return <div key={side} className="variants-warp-side">
        <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
        <p aria-label={`Warp markers ${side} presence`} data-present={frame !== null}>{frame === null ? 'Not present' : frame.kind === 'midi' ? 'MIDI clip' : shown.length ? `Entries ${offset + 1}–${Math.min(offset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No markers in this range (${entries.length} total).` : 'No markers.'}</p>
        {frame?.kind === 'audio' && <ol start={offset + 1} tabIndex={0} aria-label={`Warp markers ${side}`}>
          {shown.map((marker, index) => <li key={offset + index}>
            <small aria-label="Warp marker identifier">{marker.id}</small>
            <dl><dt>Source sample</dt><dd aria-label="Warp source sample">{number(marker.sourceSample)}</dd><dt>Project tick</dt><dd aria-label="Warp project tick">{number(marker.projectTick)}</dd></dl>
          </li>)}
        </ol>}
      </div>;
    })}</div>
  </details>;
}
