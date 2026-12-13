import { useState } from 'react';
import { HUMAN_VARIANT_MIDI_ORDER_FIELDS, type HumanVariantClipMidiOrders, type HumanVariantMidiOrderField } from '../common/human-variant-clips';
import type { HumanVariantOrderChange } from '../common/human-variant-orders';

const labels: Record<HumanVariantMidiOrderField, string> = { noteOrder: 'Note order', controlOrder: 'Controller order', pitchBendOrder: 'Pitch-bend order' };
const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
function kindLabel(kind: HumanVariantClipMidiOrders['kinds']['base']): string { return kind === null ? 'Clip not present' : kind === 'audio' ? 'Audio clip' : 'MIDI clip'; }

function MidiOrderField({ field, values }: { field: HumanVariantMidiOrderField; values: HumanVariantOrderChange }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => values[side].length)) / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize; const label = labels[field];
  return <details className="variants-text-detail variants-order-detail">
    <summary tabIndex={0}>{label} values</summary>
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

export function VariantMidiOrderDetail({ detail }: { detail: HumanVariantClipMidiOrders }) {
  return <details className="variants-clip-midi-orders">
    <summary tabIndex={0}>MIDI event ordering</summary>
    <p>Entries keep their captured positions. Identifiers distinguish equal labels.</p>
    <div className="variants-settings-field">
      <h4>Clip types</h4>
      <dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`Order clip kind ${side}`}>{kindLabel(detail.kinds[side])}</dd>
      </div>)}</dl>
    </div>
    {HUMAN_VARIANT_MIDI_ORDER_FIELDS.map(field => detail.orders[field] && <MidiOrderField key={field} field={field} values={detail.orders[field]!} />)}
  </details>;
}
