import { useState } from 'react';
import { VariantMidiNoteDetail } from './VariantMidiNoteDetail';
import { VariantMidiControlDetail } from './VariantMidiControlDetail';
import { VariantMidiBendDetail } from './VariantMidiBendDetail';
import { VariantMidiOrderDetail } from './VariantMidiOrderDetail';
import { VariantClipTakeLaneDetail } from './VariantClipTakeLaneDetail';
import { VariantClipColorDetail } from './VariantClipColorDetail';
import { VariantWarpMarkerDetail } from './VariantWarpMarkerDetail';
import type { HumanVariantClipAudioFrame, HumanVariantClipChange, HumanVariantClipChangeKind, HumanVariantClipMidiCountFrame, HumanVariantClipMix, HumanVariantClipShaping, HumanVariantClipValues } from '../common/human-variant-clips';

const changeLabels: Record<HumanVariantClipChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const pageSize = 50;
const sides = ['base', 'main', 'variant'] as const;
const fields = [['name', 'Name'], ['kind', 'Type'], ['trackId', 'Track'], ['startTick', 'Start'], ['durationTicks', 'Length']] as const;
const midiCountFields = [['notes', 'Notes'], ['controls', 'Controllers'], ['pitchBends', 'Pitch bends']] as const;
function midiCountValue(frame: HumanVariantClipMidiCountFrame, field: typeof midiCountFields[number][0]): string {
  if (frame === null) return 'Not present';
  return frame.kind === 'audio' ? 'Audio clip' : String(frame[field]);
}

const audioFields = [['assetId', 'Source asset'], ['sourceStartSample', 'Source start'], ['sourceDurationSamples', 'Source length'], ['transposeSemitones', 'Transpose'], ['stretchMode', 'Stretch mode'], ['reverse', 'Reverse']] as const;
function audioValue(frame: HumanVariantClipAudioFrame, field: typeof audioFields[number][0]): string {
  if (frame === null) return 'Not present';
  if (frame.kind === 'midi') return 'MIDI clip';
  if (field === 'reverse') return frame.reverse ? 'On' : 'Off';
  if (field === 'sourceStartSample' || field === 'sourceDurationSamples') return `${Object.is(frame[field], -0) ? '-0' : String(frame[field])} frames`;
  if (field === 'transposeSemitones') return `${Object.is(frame.transposeSemitones, -0) ? '-0' : String(frame.transposeSemitones)} semitones`;
  return frame[field];
}

const shapingFields = [['fadeInDuration', 'Fade in length'], ['fadeInCurve', 'Fade in curve'], ['fadeOutDuration', 'Fade out length'], ['fadeOutCurve', 'Fade out curve'], ['loopEnabled', 'Loop enabled'], ['loopLengthTicks', 'Loop length']] as const;
function shapingValue(frame: HumanVariantClipShaping | null, field: typeof shapingFields[number][0]): string {
  if (frame === null) return 'Not present';
  if (field === 'fadeInCurve') return frame.fadeIn.curve;
  if (field === 'fadeOutCurve') return frame.fadeOut.curve;
  if (field === 'loopEnabled') return frame.loopEnabled ? 'On' : 'Off';
  if (field === 'loopLengthTicks' && frame.loopLengthTicks === undefined) return 'Not set';
  const value = field === 'fadeInDuration' ? frame.fadeIn.durationTicks : field === 'fadeOutDuration' ? frame.fadeOut.durationTicks : frame.loopLengthTicks!;
  return `${Object.is(value, -0) ? '-0' : String(value)} ticks`;
}

const mixFields = [['gainDb', 'Gain'], ['muted', 'Muted']] as const;
function mixValue(mix: HumanVariantClipMix | null, field: typeof mixFields[number][0]): string {
  if (mix === null) return 'Not present';
  if (field === 'muted') return mix.muted ? 'On' : 'Off';
  return `${Object.is(mix.gainDb, -0) ? '-0' : String(mix.gainDb)} dB`;
}

function clipValue(values: HumanVariantClipValues | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  if (field === 'kind') return values.kind === 'midi' ? 'MIDI' : 'Audio';
  if (field === 'startTick' || field === 'durationTicks') return `${Object.is(values[field], -0) ? '-0' : String(values[field])} ticks`;
  return values[field];
}

export function VariantClipDetail({ rows }: { rows: HumanVariantClipChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-clip-detail">
    <summary>Clip changes</summary>
    <p>Captured clip names, types, track identifiers, positions and lengths. Change flags cover the whole clip.</p>
    <nav className="variants-order-pages" aria-label="Clip changes pages">
      <button type="button" aria-label="Previous clip changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next clip changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-clip-values" start={offset + 1} tabIndex={0} aria-label="Captured clip changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.values.variant?.name ?? row.values.main?.name ?? row.values.base?.name ?? 'Unavailable clip'}</h4>
        <small aria-label="Clip identifier">{row.clipId}</small>
        <p>Variant: {changeLabels[row.branchChange]} · Main: {changeLabels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-clip conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{clipValue(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
        {row.mix && <details className="variants-clip-mix">
          <summary tabIndex={0}>Mix values</summary>
          {mixFields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.mix![side] !== null}>{mixValue(row.mix![side], field)}</dd>
            </div>)}</dl>
          </div>)}
        </details>}
        {row.shaping && <details className="variants-clip-shaping">
          <summary tabIndex={0}>Fade and loop values</summary>
          {shapingFields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.shaping![side] !== null}>{shapingValue(row.shaping![side], field)}</dd>
            </div>)}</dl>
          </div>)}
        </details>}
        {row.audio && <details className="variants-clip-audio">
          <summary tabIndex={0}>Audio source and tuning values</summary>
          {audioFields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.audio![side] !== null}>{audioValue(row.audio![side], field)}</dd>
            </div>)}</dl>
          </div>)}
        </details>}
        {row.midiCounts && <details className="variants-clip-midi-counts">
          <summary tabIndex={0}>MIDI event counts</summary>
          {midiCountFields.map(([field, label]) => <div key={field} className="variants-settings-field">
            <h4>{label}</h4>
            <dl>{sides.map(side => <div key={side}>
              <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
              <dd aria-label={`${label} ${side}`} data-present={row.midiCounts![side] !== null}>{midiCountValue(row.midiCounts![side], field)}</dd>
            </div>)}</dl>
          </div>)}
        </details>}
        {row.midiNotes && <VariantMidiNoteDetail detail={row.midiNotes} />}
        {row.midiControls && <VariantMidiControlDetail detail={row.midiControls} />}
        {row.midiPitchBends && <VariantMidiBendDetail detail={row.midiPitchBends} />}
        {row.midiOrders && <VariantMidiOrderDetail detail={row.midiOrders} />}
        {row.takeLane && <VariantClipTakeLaneDetail values={row.takeLane} />}
        {row.color && <VariantClipColorDetail values={row.color} />}
        {row.warpMarkers && <VariantWarpMarkerDetail values={row.warpMarkers} />}
      </li>)}
    </ol>
  </details>;
}
