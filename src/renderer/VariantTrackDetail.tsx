import { useState } from 'react';
import { VariantTrackPropertyDetail } from './VariantTrackPropertyDetail';
import { VariantTrackRoutingDetail } from './VariantTrackRoutingDetail';
import { VariantTrackStructureDetail } from './VariantTrackStructureDetail';
import { VariantTrackMemberDetail } from './VariantTrackMemberDetail';
import type { HumanVariantTrackChange, HumanVariantTrackChangeKind, HumanVariantTrackMix } from '../common/human-variant-tracks';

const changeLabels: Record<HumanVariantTrackChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const pageSize = 50;
const sides = ['base', 'main', 'variant'] as const;
const mixFields = [['gainDb', 'Gain'], ['pan', 'Pan'], ['mute', 'Mute'], ['solo', 'Solo']] as const;
function mixValue(mix: HumanVariantTrackMix | null, field: typeof mixFields[number][0]): string {
  if (mix === null) return 'Not present';
  if (field === 'mute' || field === 'solo') return mix[field] ? 'On' : 'Off';
  const value = Object.is(mix[field], -0) ? '-0' : String(mix[field]);
  return field === 'gainDb' ? `${value} dB` : value;
}

export function VariantTrackDetail({ rows }: { rows: HumanVariantTrackChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-track-detail">
    <summary>Track changes</summary>
    <p>Captured names identify affected tracks. Identifiers distinguish equal names.</p>
    <nav className="variants-order-pages" aria-label="Track changes pages">
      <button type="button" aria-label="Previous track changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next track changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-track-values" start={offset + 1} tabIndex={0} aria-label="Captured track changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.names.variant ?? row.names.main ?? row.names.base ?? 'Unavailable track'}</h4>
        <small aria-label="Track identifier">{row.trackId}</small>
        <p>Variant: {changeLabels[row.branchChange]} · Main: {changeLabels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-track conflict.</p>}
        <dl className="variants-track-names">{sides.map(side => <div key={side}>
          <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
          <dd aria-label={`${side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'} name`} data-present={row.names[side] !== null}>{row.names[side] === null ? <em>Not present</em> : row.names[side]}</dd>
        </div>)}</dl>
        {row.mix && <details className="variants-track-mix">
          <summary tabIndex={0}>Mix values</summary>
          <p>Pan uses the recorded -1 to 1 position.</p>
          {mixFields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl className="variants-track-names">{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.mix![side] !== null}>{mixValue(row.mix![side], field)}</dd>
            </div>)}</dl>
          </div>)}
        </details>}
        {row.properties && <VariantTrackPropertyDetail values={row.properties} />}
        {row.routing && <VariantTrackRoutingDetail values={row.routing} />}
        {row.structure && <VariantTrackStructureDetail values={row.structure} />}
        {row.members && <VariantTrackMemberDetail values={row.members} />}
      </li>)}
    </ol>
  </details>;
}
