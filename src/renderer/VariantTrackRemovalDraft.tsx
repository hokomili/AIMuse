import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTrackRemovalDraft, variantTrackRemovalDraftContext, variantTrackRemovalRequest, type VariantTrackRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type TrackRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-track' }>;
function refusal(track: VariantTrackRemovalDraftCapture['track'] | undefined): string {
  if (!track) return '';
  return [track.kind !== 'audio' && track.kind !== 'instrument' && 'Only audio or instrument tracks can be removed.',
    !track.empty && 'This compared track contains content.', !track.unreferenced && 'This compared track has references or routing connections.'].filter(Boolean).join(' ');
}

export function VariantTrackRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track removal proposal draft" summary="Remove empty variant track"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TrackRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTrackRemovalDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) remove.current?.focus(); }, [draft]);
  const available = useMemo(() => {
    try { return { context: variantTrackRemovalDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const options = draft?.context.tracks ?? available.context?.tracks ?? [];
  const choice = draft?.expectedTrack.trackId ?? (options.some(track => track.trackId === selectedId) ? selectedId : options[0]?.trackId ?? '');
  const fresh = useDraftCapture(captureVariantTrackRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const unavailable = Boolean(draft && !fresh);
  const currentTrack = available.context?.tracks.find(track => track.trackId === choice);
  const missing = unavailable && available.supported && !currentTrack;
  const unsafe = refusal(currentTrack);
  const changed = originalsChanged(draft, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedTrack.trackId); setDraft(fresh); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared track, order, master or comparison changed. Reload its originals before removing it. Your draft is still here.'); return; }
    let request: TrackRemovalRequest;
    try { request = variantTrackRemovalRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the empty track before removing it. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant track removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove one empty top-level audio or instrument track without references from this variant proposal. Undo restores the removed track.</small>
    <label>Compared variant track to remove<select aria-label="Compared variant track to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no top-level tracks.' : 'Compare to obtain complete track originals and master.'}</option>}
      {options.map((track, index) => <option key={track.trackId} value={track.trackId}>{index + 1}. {track.name} · {track.kind} · {track.trackId}</option>)}
    </select></label>
    {!draft && unsafe && <small role="status" aria-label="Track removal eligibility">{unsafe} Choose an empty audio or instrument track without references.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track removal draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track removal</button>}
      <small>Reload refreshes the complete track order, master and removal originals. Cancel to choose another track. Compare again after removing it.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared track identifier</dt><dd>{draft.expectedTrack.trackId}</dd></div>
        <div><dt>Original track name</dt><dd>{draft.track.name}</dd></div>
        <div><dt>Original track kind</dt><dd>{draft.track.kind}</dd></div>
        <div><dt>Original content</dt><dd>{draft.track.empty ? 'Empty' : 'Contains content'}</dd></div>
        <div><dt>Original references</dt><dd>{draft.track.unreferenced ? 'None' : 'Referenced'}</dd></div>
        <div><dt>Track creation</dt><dd>{draft.expectedTrack.createdAt}</dd></div>
        <div><dt>Track revision</dt><dd>{draft.expectedTrack.revision}</dd></div>
        <div><dt>Output master</dt><dd>{draft.context.destination.master.name}</dd></div>
        <div><dt>Master identifier</dt><dd>{draft.context.destination.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.context.destination.master.createdAt}</dd></div>
        <div><dt>Master revision</dt><dd>{draft.context.destination.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail">
        <summary>Captured top-level track order · {draft.context.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant track removal order">
          {draft.context.tracks.map((track, index) => <div key={track.trackId}><dt>{index + 1}. {track.name}</dt><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>{track.empty ? 'Empty' : 'Contains content'}</dd><dd>{track.unreferenced ? 'No references' : 'Referenced'}</dd></div>)}
        </dl>
      </details>
      {unavailable && <small role="status" aria-label="Captured track removal availability">{missing ? 'The captured track is absent from this comparison. Cancel to choose another track.' : unsafe ? unsafe + ' The captured track cannot be removed. Your originals are still here.' : 'This comparison cannot recapture the track. Compare again before removing it. Your originals are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant track proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant track removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
