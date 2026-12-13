import { useState } from 'react';
import { HUMAN_VARIANT_TRACK_MEMBER_FIELDS, type HumanVariantTrackMemberField, type HumanVariantTrackMemberFrames, type HumanVariantTrackMembers } from '../common/human-variant-tracks';

const labels: Record<HumanVariantTrackMemberField, string> = { clipIds: 'Clip IDs', deviceIds: 'Device IDs', automationLaneIds: 'Automation lane IDs', childTrackIds: 'Child track IDs' };
const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;

function MemberField({ field, values }: { field: HumanVariantTrackMemberField; values: HumanVariantTrackMemberFrames }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values[side]?.length ?? 0)) / pageSize));
  const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize; const label = labels[field];
  return <details className="variants-text-detail variants-track-member-field">
    <summary tabIndex={0}>{label} values</summary>
    <nav className="variants-order-pages" aria-label={`${label} pages`}>
      <button type="button" aria-label={`Previous ${label.toLowerCase()} page`} disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label={`Next ${label.toLowerCase()} page`} disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    {sides.map(side => {
      const entries = values[side]; const shown = entries?.slice(offset, offset + pageSize) ?? [];
      return <div key={side} className="variants-order-values">
        <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
        <p aria-label={`${label} ${side} presence`} data-present={entries !== null}>{entries === null ? 'Not present' : shown.length ? `Entries ${offset + 1}–${Math.min(offset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No entries in this range (${entries.length} total).` : 'No entries.'}</p>
        {entries !== null && <ol start={offset + 1} tabIndex={0} aria-label={`${label} ${side}`}>
          {shown.map((id, index) => <li key={offset + index}>{id}</li>)}
        </ol>}
      </div>;
    })}
  </details>;
}

export function VariantTrackMemberDetail({ values }: { values: HumanVariantTrackMembers }) {
  return <details className="variants-track-members">
    <summary tabIndex={0}>Linked members</summary>
    <p>Recorded IDs keep their captured positions. Each list has its own pages.</p>
    {HUMAN_VARIANT_TRACK_MEMBER_FIELDS.map(field => values[field] && <MemberField key={field} field={field} values={values[field]!} />)}
  </details>;
}
