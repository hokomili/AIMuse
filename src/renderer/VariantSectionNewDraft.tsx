import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantSectionNewDraft, validVariantName, variantSectionAddRequest, variantTempoDraftTick, type VariantSectionNewDraftCapture, type VariantReview } from './variant-dialog-model';

type SectionAddRequest = Extract<HumanVariantRequest, { action: 'add-section' }>;
interface Draft { capture: VariantSectionNewDraftCapture; name: string; color: string; startTick: string; endTick: string }
const draftRange = (draft: Draft | undefined) => {
  if (!draft) return undefined;
  const startTick = variantTempoDraftTick(draft.startTick), endTick = variantTempoDraftTick(draft.endTick);
  return startTick !== undefined && endTick !== undefined && endTick > startTick ? { startTick, endTick } : undefined;
};

export function VariantSectionNewDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant section creation draft" summary="New variant section"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SectionAddRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantSectionNewDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving, range = draftRange(draft), valid = Boolean(draft && validVariantName(draft.name) && draft.color.length <= 40 && range);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(draft ? { ...draft, capture: fresh } : { capture: fresh, name: '', color: '', startTick: '', endTick: '' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !range || !valid) return;
    let request: SectionAddRequest;
    try { request = variantSectionAddRequest(draft.capture, project, variant, draft.name, draft.color, range.startTick, range.endTick); }
    catch { setMessage('Compare this active variant again and reload the compared scope before adding. Your new section values are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another section.');
  };
  return <>
    <small>Main sections and existing proposal sections stay. The new section is listed last. Undo restores the prior proposal.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin new variant section draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload new variant section scope</button>}
      <small>Reload uses the current compared scope and keeps your new section values. Compare again after adding.</small>
      {!draft && !fresh && <small>Compare to obtain complete variant sections.</small>}
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="New variant section draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Existing proposal sections</dt><dd>{draft.capture.sections.length}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="New variant section draft fields">
        <label>New section name<input ref={field} type="text" maxLength={200} aria-label="New variant section name" value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>

        <label>New section color<input type="text" maxLength={40} aria-label="New variant section color" value={draft.color} disabled={busy} onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
        <label>New section start (ticks)<input type="text" inputMode="numeric" aria-label="New variant section start ticks" value={draft.startTick} disabled={busy} onChange={event => setDraft({ ...draft, startTick: event.target.value })} /></label>
        <label>New section end (ticks)<input type="text" inputMode="numeric" aria-label="New variant section end ticks" value={draft.endTick} disabled={busy} onChange={event => setDraft({ ...draft, endTick: event.target.value })} /></label>
      </div>
      <small>Enter a name and whole start/end ticks. The end must follow the start. Energy and prompt begin unset.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !valid} onClick={() => { void save(); }}>Add new variant section proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel new variant section draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="New section draft feedback" aria-live="polite">{message}</p>}
  </>;
}
