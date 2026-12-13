import { useState } from 'react';
import type { HumanVariantClipMidiNotes, HumanVariantMidiNoteValues } from '../common/human-variant-clips';

const pageSize = 50;
const sides = ['base', 'main', 'variant'] as const;
const fields = [['startTick', 'Start'], ['durationTicks', 'Length'], ['pitch', 'Pitch'], ['velocity', 'Velocity'], ['releaseVelocity', 'Release velocity'], ['channel', 'Channel (0–15)'], ['probability', 'Probability']] as const;
function kindLabel(kind: HumanVariantClipMidiNotes['kinds']['base']): string {
  return kind === null ? 'Clip not present' : kind === 'audio' ? 'Audio clip' : 'MIDI clip';
}
function noteValue(values: HumanVariantMidiNoteValues | null, field: typeof fields[number][0], kind: HumanVariantClipMidiNotes['kinds']['base']): string {
  if (values === null) return kind === 'midi' ? 'Not present' : kindLabel(kind);
  const value = Object.is(values[field], -0) ? '-0' : String(values[field]);
  return field === 'startTick' || field === 'durationTicks' ? `${value} ticks` : value;
}

export function VariantMidiNoteDetail({ detail }: { detail: HumanVariantClipMidiNotes }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(detail.notes.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-clip-midi-notes">
    <summary tabIndex={0}>MIDI note values</summary>
    <p>Captured changed note values. Velocity, release velocity and probability use recorded 0–1 values.</p>
    <div className="variants-settings-field">
      <h4>Clip types</h4>
      <dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`Note clip kind ${side}`}>{kindLabel(detail.kinds[side])}</dd>
      </div>)}</dl>
    </div>
    {detail.notes.length === 0 ? <p>No changed note values.</p> : <>
      <nav className="variants-order-pages" aria-label="MIDI note values pages">
        <button type="button" aria-label="Previous MIDI note values page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
        <span aria-live="polite">Page {page + 1} of {pageCount}</span>
        <button type="button" aria-label="Next MIDI note values page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
      </nav>
      <p>Entries {offset + 1}–{Math.min(offset + pageSize, detail.notes.length)} of {detail.notes.length}</p>
      <ol className="variants-midi-note-values" start={offset + 1} tabIndex={0} aria-label="Captured MIDI note values">
        {detail.notes.slice(offset, offset + pageSize).map(row => <li key={row.noteId}>
          <small aria-label="Note identifier">{row.noteId}</small>
          {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{noteValue(row.values[side], field, detail.kinds[side])}</dd>
            </div>)}</dl>
          </div>)}
        </li>)}
      </ol>
    </>}
  </details>;
}
