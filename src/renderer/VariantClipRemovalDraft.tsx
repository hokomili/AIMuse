import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantClipRemovalContext, HumanVariantRequest } from '../common/human-variants';
import { captureVariantClipRemovalDraft, variantClipRemovalDraftContext, variantClipRemovalRequest, type VariantClipRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type ClipRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-clip' }>;
function refusal(context: HumanVariantClipRemovalContext | undefined, clip: VariantClipRemovalDraftCapture['clip'] | undefined): string {
  if (!context || !clip) return '';
  const track = context.tracks.find(row => row.trackId === clip.trackId);
  return [(!track || !['audio', 'instrument', 'midi'].includes(track.kind)) && 'Only clips on ordinary audio, instrument or MIDI tracks can be removed.',
    (clip.takeLaneId !== null || clip.referencingTakeLaneIds.length > 0) && 'This compared clip has take-lane links.',
    (track?.clipIds.filter(id => id === clip.clipId).length !== 1 || context.tracks.some(row => row.trackId !== clip.trackId && row.clipIds.includes(clip.clipId))) && 'This compared clip has ambiguous track membership.'].filter(Boolean).join(' ');
}

export function VariantClipRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant clip removal proposal draft" summary="Remove variant clip"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ClipRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantClipRemovalDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) remove.current?.focus(); }, [draft]);
  const available = useMemo(() => {
    try { return { context: variantClipRemovalDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const options = originals?.clips ?? [];
  const trackNames = useMemo(() => new Map(originals?.tracks.map(track => [track.trackId, track.name]) ?? []), [originals]);
  const choice = draft?.expectedClip.clipId ?? (options.some(clip => clip.clipId === selectedId) ? selectedId : options[0]?.clipId ?? '');
  const fresh = useDraftCapture(captureVariantClipRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const unavailable = Boolean(draft && !fresh);
  const currentClip = available.context?.clips.find(clip => clip.clipId === choice);
  const missing = unavailable && available.supported && !currentClip;
  const unsafe = refusal(available.context, currentClip);
  const changed = originalsChanged(draft, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedClip.clipId); setDraft(fresh); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared clip, track, order, master or comparison changed. Reload its originals before removing it. Your draft is still here.'); return; }
    let request: ClipRemovalRequest;
    try { request = variantClipRemovalRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the clip before removing it. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant clip removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove one audio or MIDI clip on an ordinary track from this variant proposal. Undo restores the clip; its source asset stays.</small>
    <label>Compared variant clip to remove<select aria-label="Compared variant clip to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no clips.' : 'Compare to obtain complete clip and track originals and master.'}</option>}
      {options.map((clip, index) => <option key={clip.clipId} value={clip.clipId}>{index + 1}. {clip.name} · {clip.kind} · {trackNames.get(clip.trackId)} · {clip.clipId}</option>)}
    </select></label>
    {!draft && unsafe && <small role="status" aria-label="Clip removal eligibility">{unsafe} Choose an ordinary-track clip with exact membership and no take-lane links.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant clip removal draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant clip removal</button>}
      <small>Reload refreshes every clip, track, order and master original. Cancel to choose another clip. Compare again after removing it.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant clip removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared clip identifier</dt><dd>{draft.expectedClip.clipId}</dd></div>
        <div><dt>Original clip name</dt><dd>{draft.clip.name}</dd></div>
        <div><dt>Original clip kind</dt><dd>{draft.clip.kind}</dd></div>
        <div><dt>Original range</dt><dd>Start {draft.clip.startTick} ticks · Duration {draft.clip.durationTicks} ticks</dd></div>
        <div><dt>Original source asset</dt><dd>{draft.clip.assetId ?? 'No audio asset (MIDI)'}</dd></div>
        <div><dt>Original take-lane links</dt><dd>No take-lane links</dd></div>
        <div><dt>Original track membership</dt><dd>Exactly once on the owner track</dd></div>
        <div><dt>Clip creation</dt><dd>{draft.expectedClip.createdAt}</dd></div>
        <div><dt>Clip revision</dt><dd>{draft.expectedClip.revision}</dd></div>
        <div><dt>Owner track</dt><dd>{draft.track.name}</dd><dd>{draft.track.trackId}</dd></div>
        <div><dt>Owner track kind</dt><dd>{draft.track.kind}</dd></div>
        <div><dt>Owner track creation</dt><dd>{draft.track.createdAt}</dd></div>
        <div><dt>Owner track revision</dt><dd>{draft.track.revision}</dd></div>
        <div><dt>Owner track parent</dt><dd>{draft.track.parentId ?? 'Top level'}</dd></div>
        <div><dt>Output master</dt><dd>{draft.context.destination.master.name}</dd><dd>{draft.context.destination.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.context.destination.master.createdAt}</dd></div>
        <div><dt>Master revision</dt><dd>{draft.context.destination.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail">
        <summary>Captured clip originals · {draft.context.clips.length} clips</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant clip removal originals">
          {draft.context.clips.map((clip, index) => <div key={clip.clipId}><dt>Clip {index + 1}</dt><dd>{clip.name}</dd><dd>{clip.clipId}</dd><dd>{clip.kind}</dd><dd>{clip.createdAt}</dd><dd>Revision {clip.revision}</dd><dd>Owner {clip.trackId}</dd><dd>Start {clip.startTick} ticks · Duration {clip.durationTicks} ticks</dd><dd>Asset {clip.assetId ?? 'None (MIDI)'}</dd><dd>Take {clip.takeLaneId ?? 'None'}</dd><dd>Incoming take links: {clip.referencingTakeLaneIds.join(', ') || 'None'}</dd></div>)}
        </dl>
      </details>
      <details className="variants-text-detail">
        <summary>Captured track originals · {draft.context.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant clip removal tracks">
          {draft.context.tracks.map((track, index) => <div key={track.trackId}><dt>Track {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Clip order: {track.clipIds.join(', ') || 'Empty'}</dd></div>)}
        </dl>
      </details>
      <details className="variants-text-detail">
        <summary>Captured top-level track order · {draft.context.destination.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant clip removal order">{draft.context.destination.trackOrder.map((track, index) => <div key={track.trackId}><dt>Position {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd></div>)}</dl>
      </details>
      {unavailable && <small role="status" aria-label="Captured clip removal availability">{missing ? 'The captured clip is absent from this comparison. Cancel to choose another clip.' : unsafe ? unsafe + ' The captured clip cannot be removed. Your originals are still here.' : 'This comparison cannot recapture the clip. Compare again before removing it. Your originals are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant clip proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant clip removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Clip removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
