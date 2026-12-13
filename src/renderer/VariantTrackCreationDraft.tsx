import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTrackCreationDraft, variantTrackCreationRequest, type VariantTrackCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type TrackCreationRequest = Extract<HumanVariantRequest, { action: 'add-track' }>;
interface Draft { capture: VariantTrackCreationDraftCapture; kind: 'audio' | 'instrument'; name: string; color: string }

export function VariantTrackCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track creation proposal draft" summary="Add variant track"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TrackCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const [comparedReview, setComparedReview] = useState<VariantReview>();
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantTrackCreationDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving;
  const validFields = Boolean(draft && draft.name.trim().length > 0 && draft.name.trim().length <= 200 && draft.color.length <= 40);
  const unavailable = Boolean(draft && review && review !== comparedReview && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setComparedReview(review);
    setDraft({ capture: fresh, kind: draft?.kind ?? 'audio', name: draft?.name ?? '', color: draft?.color ?? '' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validFields || unavailable) return;
    if (changed) { setMessage('The compared track order, master or comparison changed. Reload its originals before adding. Your fields are still here.'); return; }
    let request: TrackCreationRequest;
    try { request = variantTrackCreationRequest(draft.capture, project, variant, draft.kind, draft.name, draft.color); }
    catch { setMessage('Compare this active variant again and reload the track order and master before adding. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant track addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one empty audio or instrument track at the end of this variant's top-level order, routed to its master. Existing music stays. Undo removes the new track.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track creation scope</button>}
      <small>Reload refreshes the complete track order and master, keeping your fields. Compare again after adding.</small>
    </div>
    {!draft && !fresh && <small>Compare to obtain the complete variant track order and master.</small>}
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Append position</dt><dd>After {draft.capture.context.trackOrder.length} existing top-level {draft.capture.context.trackOrder.length === 1 ? 'track' : 'tracks'}</dd></div>
        <div><dt>Output master</dt><dd>{draft.capture.context.master.name}</dd></div>
        <div><dt>Master identifier</dt><dd>{draft.capture.context.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.capture.context.master.createdAt}</dd></div>
        <div><dt>Master revision</dt><dd>{draft.capture.context.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail">
        <summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant track order">
          {draft.capture.context.trackOrder.map((track, index) => <div key={track.trackId}><dt>{index + 1}. {track.name}</dt><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd></div>)}
        </dl>
      </details>
      <div className="variants-settings-fields" role="group" aria-label="Variant track creation draft fields">
        <label>New track kind<select aria-label="New variant track kind" value={draft.kind} disabled={busy} onChange={event => setDraft({ ...draft, kind: event.target.value as Draft['kind'] })}><option value="audio">Audio</option><option value="instrument">Instrument</option></select></label>
        <label>New track name<input ref={field} type="text" aria-label="New variant track name" value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>New track color<input type="text" aria-label="New variant track color" placeholder="#5286d8" value={draft.color} disabled={busy} onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
      </div>
      <small>Use a nonblank name of at most 200 characters and a color value of at most 40 characters, or leave color empty. Duplicate names are allowed. The track starts without clips or devices.</small>
      {unavailable && <p className="variants-lyric-message" role="status" aria-label="Track creation availability" aria-live="polite">This comparison has incomplete track order or master originals. The capture and fields remain. Compare again to reload.</p>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validFields || unavailable} onClick={() => { void save(); }}>Add variant track proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant track creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
