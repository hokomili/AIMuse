import { useState } from 'react';
import type { HumanVariantSectionChange, HumanVariantSectionChangeKind, HumanVariantSectionValues } from '../common/human-variant-sections';

const changeLabels: Record<HumanVariantSectionChangeKind, string> = { unchanged: 'Unchanged', added: 'Added', removed: 'Removed', changed: 'Changed' };
const fields = [['name', 'Name'], ['color', 'Color'], ['startTick', 'Start'], ['endTick', 'End'], ['energy', 'Energy'], ['prompt', 'Prompt']] as const;
const sides = ['base', 'main', 'variant'] as const;
const pageSize = 50;
function sectionValue(values: HumanVariantSectionValues | null, field: typeof fields[number][0]): string {
  if (values === null) return 'Not present';
  if ((field === 'energy' || field === 'prompt') && values[field] === undefined) return 'Not set';
  if (field === 'startTick' || field === 'endTick') return `${Object.is(values[field], -0) ? '-0' : String(values[field])} ticks`;
  if (field === 'energy') return Object.is(values.energy, -0) ? '-0' : String(values.energy);
  return values[field] === '' ? 'Empty' : values[field]!;
}

export function VariantSectionDetail({ rows }: { rows: HumanVariantSectionChange[] }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-text-detail variants-section-detail">
    <summary>Section changes</summary>
    <p>Captured section names, colors, ranges, energy and prompts. Change flags cover the whole section.</p>
    <nav className="variants-order-pages" aria-label="Section changes pages">
      <button type="button" aria-label="Previous section changes page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {pageCount}</span>
      <button type="button" aria-label="Next section changes page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
    </nav>
    <p>Entries {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}</p>
    <ol className="variants-section-values" start={offset + 1} tabIndex={0} aria-label="Captured section changes">
      {rows.slice(offset, offset + pageSize).map((row, index) => <li key={offset + index}>
        <h4>{row.values.variant?.name ?? row.values.main?.name ?? row.values.base?.name ?? 'Unavailable section'}</h4>
        <small aria-label="Section identifier">{row.sectionId}</small>
        <p>Variant: {changeLabels[row.branchChange]} · Main: {changeLabels[row.mainChange]}.</p>
        {row.conflict && <p className="warning">Whole-section conflict.</p>}
        {fields.map(([field, label]) => <div key={field} className="variants-settings-field">
          <h4>{label}</h4>
          <dl className="variants-track-names">{sides.map(side => <div key={side}>
            <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
            <dd className={field === 'prompt' ? 'variants-section-prompt' : undefined} tabIndex={field === 'prompt' ? 0 : undefined} aria-label={`${label} ${side}`} data-present={row.values[side] !== null}>{sectionValue(row.values[side], field)}</dd>
          </div>)}</dl>
        </div>)}
      </li>)}
    </ol>
  </details>;
}
