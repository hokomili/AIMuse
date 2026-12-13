import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantProjectNameDraft, variantProjectNameEditRequest, validVariantName, type VariantProjectNameDraftCapture, type VariantReview } from './variant-dialog-model';

type ProjectNameRequest = Extract<HumanVariantRequest, { action: 'edit-project-name' }>;
interface Draft { capture: VariantProjectNameDraftCapture; text: string }

export function VariantProjectNameDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant project name proposal draft" summary="Edit variant project name"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ProjectNameRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLTextAreaElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  let fresh: VariantProjectNameDraftCapture | undefined;
  try { fresh = captureVariantProjectNameDraft(review, project, variant); } catch { /* An unavailable or stale comparison cannot supply a draft. */ }
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft({ capture: fresh, text: fresh.name }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validVariantName(draft.text) || draft.text === draft.capture.name || draft.text.trim() === draft.capture.name) return;
    let request: ProjectNameRequest;
    try { request = variantProjectNameEditRequest(draft.capture, project, variant, draft.text); }
    catch { setMessage('Compare this active variant again and reload the compared project name before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Main project name and variant label stay. Saving retains a new variant proposal snapshot. Undo restores the prior proposal. Compare again after saving.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant project name draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant project name</button>}
      <small>Reload replaces your draft with the freshly compared variant project name.</small>
    </div>
    {draft && <>
      <dl className="variants-lyric-scope" aria-label="Variant project name draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared project name</dt><dd>{draft.capture.name}</dd></div>
      </dl>
      <label>Variant project name<textarea ref={field} aria-label="Variant project name draft text" maxLength={200} value={draft.text} disabled={busy}
        onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
      <small aria-label="Variant project name draft character count">{draft.text.length} / 200</small>
    </>}
    <div className="variants-lyric-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validVariantName(draft.text) || draft.text === draft.capture.name || draft.text.trim() === draft.capture.name} onClick={() => { void save(); }}>Save variant project name proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant project name draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Project name draft feedback" aria-live="polite">{message}</p>}
  </>;
}
