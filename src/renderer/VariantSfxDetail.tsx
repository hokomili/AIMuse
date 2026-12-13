import { useState } from 'react';
import { VariantSfxStateDetail } from './VariantSfxStateDetail';
import { VariantSfxVariationDetail } from './VariantSfxVariationDetail';
import type { HumanVariantSfxChange, HumanVariantSfxChangeKind, HumanVariantSfxValues } from '../common/human-variant-sfx';

const labels: Record<HumanVariantSfxChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const sides = ['base', 'main', 'variant'] as const;
const fields = [['name', 'Name'], ['startTick', 'Start tick'], ['endTick', 'End tick'], ['variantCount', 'Variant count'], ['namingTemplate', 'Naming template'], ['exportFormat', 'Export format']] as const;
const pageSize = 50;
function text(value: HumanVariantSfxValues | null, field: typeof fields[number][0]): string { return value === null ? 'Not present' : String(value[field]); }
export function VariantSfxDetail({ rows }: { rows: HumanVariantSfxChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-sfx-detail">
    <summary>SFX deliverable changes</summary>
    <p>Captured name, range, variant count and output preferences. Change flags cover each whole deliverable.</p>
    <nav className="variants-order-pages" aria-label="SFX deliverable changes pages">
      <button type="button" aria-label="Previous SFX deliverable changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next SFX deliverable changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-sfx-values" start={offset + 1} tabIndex={0} aria-label="Captured SFX deliverable changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.values.variant?.name ?? row.values.main?.name ?? row.values.base?.name ?? 'Unavailable deliverable'}</h4>
        <small aria-label="SFX deliverable identifier">{row.deliverableId}</small>
        <p>Variant: {labels[row.branchChange]} · Main: {labels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">This SFX deliverable conflicts.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4><dl>{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{text(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
        {row.state && <VariantSfxStateDetail values={row.state} />}
        {(row.variation || row.tags) && <VariantSfxVariationDetail variation={row.variation} tags={row.tags} />}
      </li>)}
    </ol>
  </details>;
}
