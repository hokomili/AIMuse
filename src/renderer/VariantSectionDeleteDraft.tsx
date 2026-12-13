import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantSectionDeleteDraft, variantSectionDeleteRequest, variantSectionDraftOptions, type VariantSectionDeleteDraftCapture, type VariantReview } from './variant-dialog-model';

type SectionDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-section' }>;

export function VariantSectionDeleteDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant section removal review" summary="Remove variant section"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SectionDeleteRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantSectionDeleteDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const scope = useRef<HTMLDListElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft;
  useLayoutEffect(() => { if (focusCapture) scope.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { sections: variantSectionDraftOptions(review, project, variant), supported: true }; }
    catch { return { sections: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.review.comparison.variantSections ?? available.sections;
  const choice = draft?.expectedSection.sectionId ?? (available.sections.some(section => section.sectionId === selectedId) ? selectedId : available.sections[0]?.sectionId ?? '');
  const fresh = useDraftCapture(captureVariantSectionDeleteDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedSection.sectionId); setDraft(fresh); setMessage('');
  };
  const remove = async () => {
    if (busy || pending.current || !draft) return;
    let request: SectionDeleteRequest;
    try { request = variantSectionDeleteRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the chosen section before removing it. Your review is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Compare again before reviewing another section.');
  };
  return <>
    <small>Main sections and other sections stay. Undo restores the removed section.</small>
    <label>Compared variant section to remove<select aria-label="Compared variant section to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no sections.' : 'Compare to obtain complete variant sections.'}</option>}
      {options.map((section, index) => <option key={section.sectionId} value={section.sectionId}>{index + 1}. {section.name} · {section.sectionId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Review variant section removal</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant section for removal</button>}
      <small>Reload reviews all current values of the chosen section. Cancel to choose another section. Compare again after removal.</small>
    </div>
    {draft && <dl ref={scope} tabIndex={-1} className="variants-meter-scope" aria-label="Variant section removal scope">
      <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
      <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
      <div><dt>Compared section name and identifier</dt><dd>{draft.section.name}</dd><dd>{draft.expectedSection.sectionId}</dd></div>
      <div><dt>Color</dt><dd>{draft.section.color === '' ? 'Empty' : draft.section.color}</dd></div>
      <div><dt>Start</dt><dd>{Object.is(draft.section.startTick, -0) ? '-0' : String(draft.section.startTick)} ticks</dd></div>
      <div><dt>End</dt><dd>{String(draft.section.endTick)} ticks</dd></div>
      <div><dt>Creation</dt><dd>{draft.expectedSection.createdAt}</dd></div>
      <div><dt>Revision</dt><dd>{draft.expectedSection.revision}</dd></div>
      <div><dt>Energy</dt><dd aria-label="Variant section removal original energy">{draft.section.energy === undefined ? 'Not set' : Object.is(draft.section.energy, -0) ? '-0' : String(draft.section.energy)}</dd></div>
      <div><dt>Prompt</dt><dd className="variants-section-prompt" tabIndex={0} aria-label="Variant section removal original prompt">{draft.section.prompt === undefined ? 'Not set' : draft.section.prompt === '' ? 'Empty' : draft.section.prompt}</dd></div>
    </dl>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft} onClick={() => { void remove(); }}>Remove reviewed variant section</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant section removal</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Section removal review feedback" aria-live="polite">{message}</p>}
  </>;
}
