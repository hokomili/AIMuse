import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantLyricsDraft, variantLyricsEditRequest, type VariantLyricsDraftCapture, type VariantReview } from './variant-dialog-model';

type LyricsRequest = Extract<HumanVariantRequest, { action: 'edit-lyrics' }>;
interface Draft { capture: VariantLyricsDraftCapture; text: string }

export function VariantLyricsDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant lyric proposal draft" summary="Edit variant lyrics"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: LyricsRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLTextAreaElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  let fresh: VariantLyricsDraftCapture | undefined;
  try { fresh = captureVariantLyricsDraft(review, project, variant); } catch { /* An unavailable or stale comparison cannot supply a draft. */ }
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft({ capture: fresh, text: fresh.lyrics }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || draft.text === draft.capture.lyrics || draft.text.length > 200_000) return;
    let request: LyricsRequest;
    try { request = variantLyricsEditRequest(draft.capture, project, variant, draft.text); }
    catch { setMessage('Compare this active variant again and reload the compared lyrics before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Main lyrics stay. Saving retains a new variant proposal snapshot. Undo restores the prior proposal. Compare again after saving.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant lyric draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant lyrics</button>}
      <small>Reload replaces your draft with the freshly compared variant lyrics.</small>
    </div>
    {draft && <>
      <dl className="variants-lyric-scope" aria-label="Variant lyric draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
      </dl>
      <label>Variant lyrics<textarea ref={field} aria-label="Variant lyric draft text" maxLength={200_000} value={draft.text} disabled={busy}
        onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
      <small aria-label="Variant lyric draft character count">{draft.text.length} / 200000</small>
    </>}
    <div className="variants-lyric-actions">
      <button type="button" className="primary" disabled={busy || !draft || draft.text === draft.capture.lyrics || draft.text.length > 200_000} onClick={() => { void save(); }}>Save variant lyric proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant lyric draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Variant lyric draft" aria-live="polite">{message}</p>}
  </>;
}
