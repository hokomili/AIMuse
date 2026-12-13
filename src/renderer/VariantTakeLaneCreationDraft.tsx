import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneCreationDraft, variantTakeLaneCreationDraftOptions, variantTakeLaneCreationRequest, type VariantTakeLaneCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type TakeLaneCreationRequest = Extract<HumanVariantRequest, { action: 'add-take-lane' }>;
interface Draft { capture: VariantTakeLaneCreationDraftCapture; name: string }

export function VariantTakeLaneCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant take lane creation proposal draft" summary="Add variant take lane"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TakeLaneCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const [comparedReview, setComparedReview] = useState<VariantReview>();
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { tracks: variantTakeLaneCreationDraftOptions(review, project, variant), supported: true }; }
    catch { return { tracks: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantTakeLaneCreationTracks ?? available.tracks;
  const choice = draft?.capture.expectedTrack.trackId ?? (selectedId || available.tracks[0]?.trackId || '');
  const fresh = useDraftCapture(captureVariantTakeLaneCreationDraft, review, project, variant, choice);
  const busy = disabled || saving, validName = Boolean(draft && draft.name.trim().length > 0 && draft.name.trim().length <= 200);
  const unavailable = Boolean(draft && review && review !== comparedReview && !fresh);
  const missing = unavailable && available.supported;
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.track) !== JSON.stringify(fresh.track)
    || JSON.stringify(draft.capture.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setComparedReview(review); setSelectedId(fresh.expectedTrack.trackId);
    setDraft({ capture: fresh, name: draft?.name ?? '' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validName || unavailable) return;
    if (changed) { setMessage('The compared track or comparison changed. Reload its originals before adding. Your name draft is still here.'); return; }
    let request: TakeLaneCreationRequest;
    try { request = variantTakeLaneCreationRequest(draft.capture, project, variant, draft.name); }
    catch { setMessage('Compare this active variant again and reload the compared track before adding. Your name draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one empty inactive take lane on an existing audio or instrument track in the variant proposal. Clips and existing takes stay. Undo removes the new lane.</small>
    <label>Compared variant track for a new take lane<select aria-label="Compared variant track for a new take lane" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no supported take tracks.' : 'Compare to obtain complete supported variant tracks.'}</option>}
      {choice && !options.some(track => track.trackId === choice) && <option value={choice}>Unavailable track · {choice}</option>}
      {options.map((track, index) => <option key={track.trackId} value={track.trackId}>{index + 1}. {track.name} · {track.kind} · {track.trackId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant take lane creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant take creation scope</button>}
      <small>Reload refreshes track originals and keeps your name draft. Cancel to choose another track. Compare again after adding.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant take creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared track</dt><dd>{draft.capture.track.name}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.track.trackId}</dd></div>
        <div><dt>Track creation</dt><dd>{draft.capture.track.createdAt}</dd></div>
        <div><dt>Track revision</dt><dd>{draft.capture.track.revision}</dd></div>
        <div><dt>Track kind</dt><dd>{draft.capture.track.kind}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="Variant take creation draft fields">
        <label>New take lane name<input ref={field} type="text" aria-label="New variant take lane name" value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      </div>
      <small>Enter a nonblank name of at most 200 characters. The new lane starts empty and inactive; duplicate names are allowed.</small>
      {unavailable && <p className="variants-lyric-message" role="status" aria-label="Take creation availability" aria-live="polite">{missing ? 'The captured track is unavailable in this comparison. Its originals and name remain; cancel to choose another track.' : 'This comparison has incomplete supported track originals. The capture and name remain. Compare again to reload.'}</p>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validName || unavailable} onClick={() => { void save(); }}>Add variant take lane proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant take lane creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Take creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
