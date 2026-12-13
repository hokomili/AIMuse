import { useState } from 'react';
import type { HumanVariantClipMidiControls, HumanVariantMidiControlValues } from '../common/human-variant-clips';

const pageSize = 50;
const sides = ['base', 'main', 'variant'] as const;
const fields = [['tick', 'Tick'], ['controller', 'Controller (0–127)'], ['value', 'Value'], ['channel', 'Channel (0–15)']] as const;
function kindLabel(kind: HumanVariantClipMidiControls['kinds']['base']): string {
  return kind === null ? 'Clip not present' : kind === 'audio' ? 'Audio clip' : 'MIDI clip';
}
function controlValue(values: HumanVariantMidiControlValues | null, field: typeof fields[number][0], kind: HumanVariantClipMidiControls['kinds']['base']): string {
  if (values === null) return kind === 'midi' ? 'Not present' : kindLabel(kind);
  const value = Object.is(values[field], -0) ? '-0' : String(values[field]);
  return field === 'tick' ? `${value} ticks` : value;
}

export function VariantMidiControlDetail({ detail }: { detail: HumanVariantClipMidiControls }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(detail.events.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-clip-midi-controls">
    <summary tabIndex={0}>MIDI controller values</summary>
    <p>Captured changed controller values. Value uses the recorded 0–1 range.</p>
    <div className="variants-settings-field">
      <h4>Clip types</h4>
      <dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`Controller clip kind ${side}`}>{kindLabel(detail.kinds[side])}</dd>
      </div>)}</dl>
    </div>
    {detail.events.length === 0 ? <p>No changed controller values.</p> : <>
      <nav className="variants-order-pages" aria-label="MIDI controller values pages">
        <button type="button" aria-label="Previous MIDI controller values page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
        <span aria-live="polite">Page {page + 1} of {pageCount}</span>
        <button type="button" aria-label="Next MIDI controller values page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
      </nav>
      <p>Entries {offset + 1}–{Math.min(offset + pageSize, detail.events.length)} of {detail.events.length}</p>
      <ol className="variants-midi-control-values" start={offset + 1} tabIndex={0} aria-label="Captured MIDI controller values">
        {detail.events.slice(offset, offset + pageSize).map(row => <li key={row.eventId}>
          <small aria-label="Controller event identifier">{row.eventId}</small>
          {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{controlValue(row.values[side], field, detail.kinds[side])}</dd>
            </div>)}</dl>
          </div>)}
        </li>)}
      </ol>
    </>}
  </details>;
}
