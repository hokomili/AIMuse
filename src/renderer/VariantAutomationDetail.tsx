import { useState } from 'react';
import { VariantAutomationPointsDetail } from './VariantAutomationPointsDetail';
import type { HumanVariantAutomationChange, HumanVariantAutomationChangeKind, HumanVariantAutomationValues } from '../common/human-variant-automation';

const labels: Record<HumanVariantAutomationChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const fields = [['trackId', 'Track ID'], ['kind', 'Target kind'], ['parameter', 'Track parameter'], ['deviceId', 'Device ID'], ['parameterId', 'Parameter ID'], ['samplerZoneId', 'Sampler zone ID'], ['armed', 'Armed'], ['visible', 'Visible'], ['bypassed', 'Bypassed']] as const;
type Field = typeof fields[number][0];
const pageSize = 50;
function text(values: HumanVariantAutomationValues | null, field: Field): string {
  if (values === null) return 'Not present';
  if (field === 'trackId') return values.trackId;
  if (field === 'kind') return values.target.kind;
  if (field === 'parameter') return values.target.kind === 'track' ? values.target.parameter : 'Not applicable';
  if (field === 'deviceId' || field === 'parameterId') return values.target.kind === 'device' ? values.target[field] : 'Not applicable';
  if (field === 'samplerZoneId') return values.target.kind === 'device' ? values.target.samplerZoneId ?? 'Not set' : 'Not applicable';
  if (field === 'bypassed' && values.bypassed === undefined) return 'Not set';
  return values[field] ? 'On' : 'Off';
}
export function VariantAutomationDetail({ rows }: { rows: HumanVariantAutomationChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-automation-detail">
    <summary>Automation lane changes</summary>
    <p>Captured lane targets and state. Change flags cover each whole lane, including its points.</p>
    <nav className="variants-order-pages" aria-label="Automation lane changes pages">
      <button type="button" aria-label="Previous automation lane changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next automation lane changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-automation-values" start={offset + 1} tabIndex={0} aria-label="Captured automation lane changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <small aria-label="Automation lane identifier">{row.laneId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">This automation lane conflicts.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null} data-defined={field === 'bypassed' ? row.values[side] !== null && row.values[side]?.bypassed !== undefined : undefined}>{text(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
        {row.points && <VariantAutomationPointsDetail values={row.points} />}
      </li>)}
    </ol>
  </details>;
}
