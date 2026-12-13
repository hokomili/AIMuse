import { useState } from 'react';
import type { HumanVariantSfxTagsFrames, HumanVariantSfxVariationFrames } from '../common/human-variant-sfx';

const sides = ['base', 'main', 'variant'] as const;
const fields = [['seed', 'Seed'], ['pitchRangeSemitones', 'Pitch range (semitones)'], ['gainRangeDb', 'Gain range (dB)'], ['timingRangeMilliseconds', 'Timing range (ms)']] as const;
const pageSize = 50;
export function VariantSfxVariationDetail({ variation, tags }: { variation?: HumanVariantSfxVariationFrames; tags?: HumanVariantSfxTagsFrames }) {
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(Math.max(...sides.map(side => tags?.[side]?.length ?? 0)) / pageSize));
  const page = Math.min(pageIndex, pageCount - 1); const offset = page * pageSize;
  return <details className="variants-sfx-variation">
    <summary>Variation and tags</summary>
    <p>Captured variation preferences and tags in recorded order. Conflicts cover the whole deliverable.</p>
    {variation && fields.map(([field, label]) => <div key={field} className="variants-settings-field">
      <h4>{label}</h4><dl>{sides.map(side => <div key={side}>
        <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
        <dd aria-label={`${label} ${side}`} data-present={variation[side] !== null}>{variation[side] === null ? 'Not present' : String(variation[side][field])}</dd>
      </div>)}</dl>
    </div>)}
    {tags && <>
      <nav className="variants-order-pages" aria-label="SFX tags pages">
        <button type="button" aria-label="Previous SFX tags page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
        <span aria-live="polite">Page {page + 1} of {pageCount}</span>
        <button type="button" aria-label="Next SFX tags page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
      </nav>
      <div className="variants-take-clip-columns">{sides.map(side => {
        const entries = tags[side]; const shown = entries?.slice(offset, offset + pageSize) ?? [];
        return <div key={side} className="variants-take-clip-side">
          <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
          <p aria-label={`Tags ${side} presence`} data-present={entries !== null}>{entries === null ? 'Not present' : shown.length ? `Entries ${offset + 1}–${Math.min(offset + pageSize, entries.length)} of ${entries.length}` : entries.length ? `No entries in this range (${entries.length} total).` : 'No entries.'}</p>
          {entries !== null && <ol start={offset + 1} tabIndex={0} aria-label={`Tags ${side}`}>
            {shown.map((tag, index) => <li key={offset + index} data-empty={tag === ''}>{tag === '' ? <em>Empty text</em> : tag}</li>)}
          </ol>}
        </div>;
      })}</div>
    </>}
  </details>;
}
