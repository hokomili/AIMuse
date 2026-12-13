import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantClipWarpMarkerDraft, variantClipWarpMarkerDraftOptions, variantClipWarpMarkerEditRequest, variantTempoDraftTick, type VariantClipWarpMarkerDraftCapture, type VariantReview } from './variant-dialog-model';

type ClipWarpMarkerRequest = Extract<HumanVariantRequest, { action: 'edit-clip-warp-marker' }>;
interface Draft { capture: VariantClipWarpMarkerDraftCapture; sampleText: string; tickText: string }

function parsedTiming(text: string): number | undefined {
  if (text.length > 100 || !/^\d+$/.test(text)) return undefined;
  return variantTempoDraftTick(text);
}

export function VariantClipWarpMarkerDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant clip warp marker proposal draft" summary="Edit variant clip warp marker"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ClipWarpMarkerRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedClipId, setSelectedClipId] = useState('');
  const [selectedMarkerId, setSelectedMarkerId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { clips: variantClipWarpMarkerDraftOptions(review, project, variant), supported: true }; }
    catch { return { clips: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantClipWarpMarkers ?? available.clips;
  const clipChoice = draft?.capture.expectedClip.clipId ?? (available.clips.some(clip => clip.clipId === selectedClipId) ? selectedClipId : available.clips[0]?.clipId ?? '');
  const markers = options.find(clip => clip.clipId === clipChoice)?.warpMarkers ?? [];
  const markerChoice = draft?.capture.expectedWarpMarker.warpMarkerId ?? (markers.some(marker => marker.warpMarkerId === selectedMarkerId) ? selectedMarkerId : markers[0]?.warpMarkerId ?? '');
  const fresh = useDraftCapture(captureVariantClipWarpMarkerDraft, review, project, variant, clipChoice, markerChoice);
  const busy = disabled || saving;
  const sourceSample = draft ? parsedTiming(draft.sampleText) : undefined;
  const projectTick = draft ? parsedTiming(draft.tickText) : undefined;
  const changed = Boolean(draft && sourceSample !== undefined && projectTick !== undefined && (sourceSample !== draft.capture.marker.sourceSample || projectTick !== draft.capture.marker.projectTick));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedClipId(fresh.expectedClip.clipId); setSelectedMarkerId(fresh.expectedWarpMarker.warpMarkerId);
    setDraft({ capture: fresh, sampleText: draft?.sampleText ?? String(fresh.marker.sourceSample), tickText: draft?.tickText ?? String(fresh.marker.projectTick) }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || sourceSample === undefined || projectTick === undefined || !changed) return;
    let request: ClipWarpMarkerRequest;
    try { request = variantClipWarpMarkerEditRequest(draft.capture, project, variant, sourceSample, projectTick); }
    catch { setMessage('Compare this active variant again and reload the compared warp marker before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Set one existing audio warp marker’s sample/tick position in the variant proposal. Enter whole values starting at zero. Undo restores the prior proposal.</small>
    <label>Compared variant audio clip for warp marker<select aria-label="Compared variant audio clip for warp marker" value={clipChoice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedClipId(event.target.value); setSelectedMarkerId(''); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no audio warp-marker choices.' : 'Compare to obtain complete variant audio warp markers.'}</option>}
      {options.map((clip, index) => <option key={clip.clipId} value={clip.clipId}>{index + 1}. {clip.name} · {clip.clipId} · {clip.kind} · {clip.trackId}</option>)}
    </select></label>
    <label>Compared variant existing warp marker<select aria-label="Compared variant existing warp marker" value={markerChoice} disabled={busy || Boolean(draft) || !markers.length} onChange={event => { setSelectedMarkerId(event.target.value); setMessage(''); }}>
      {!markers.length && <option value="">Compared audio clip has no existing warp markers.</option>}
      {markers.map((marker, index) => <option key={marker.warpMarkerId} value={marker.warpMarkerId}>{index + 1}. {marker.warpMarkerId} · sample {marker.sourceSample} · tick {marker.projectTick}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant clip warp marker draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant clip warp marker</button>}
      <small>Reload captures fresh clip and marker values and keeps both timing drafts. Cancel to choose another marker. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant clip warp marker draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared clip name and identifier</dt><dd>{draft.capture.clip.name}</dd><dd>{draft.capture.expectedClip.clipId}</dd></div>
        <div><dt>Clip kind</dt><dd>{draft.capture.clip.kind}</dd></div>
        <div><dt>Owning track identifier</dt><dd>{draft.capture.clip.trackId}</dd></div>
        <div><dt>Clip creation</dt><dd>{draft.capture.expectedClip.createdAt}</dd></div>
        <div><dt>Clip revision</dt><dd>{draft.capture.expectedClip.revision}</dd></div>
        <div><dt>Compared marker identifier</dt><dd>{draft.capture.expectedWarpMarker.warpMarkerId}</dd></div>
        <div><dt>Compared marker position</dt><dd aria-label="Compared variant warp marker original position">{draft.capture.clip.warpMarkers.findIndex(marker => marker.warpMarkerId === draft.capture.expectedWarpMarker.warpMarkerId) + 1} of {draft.capture.clip.warpMarkers.length}</dd></div>
        <div><dt>Marker creation</dt><dd>{draft.capture.expectedWarpMarker.createdAt}</dd></div>
        <div><dt>Marker revision</dt><dd>{draft.capture.expectedWarpMarker.revision}</dd></div>
        <div><dt>Compared source sample</dt><dd aria-label="Compared variant warp marker original source sample">{draft.capture.marker.sourceSample}</dd></div>
        <div><dt>Compared project tick</dt><dd aria-label="Compared variant warp marker original project tick">{draft.capture.marker.projectTick}</dd></div>
      </dl>
      <label>Variant warp marker source sample<input ref={field} type="text" inputMode="numeric" aria-label="Variant warp marker draft source sample" maxLength={100} value={draft.sampleText} disabled={busy} onChange={event => setDraft({ ...draft, sampleText: event.target.value })} /></label>
      <label>Variant warp marker project tick<input type="text" inputMode="numeric" aria-label="Variant warp marker draft project tick" maxLength={100} value={draft.tickText} disabled={busy} onChange={event => setDraft({ ...draft, tickText: event.target.value })} /></label>
      <small>Use whole samples and ticks starting at zero. A blank or invalid draft keeps Save unavailable.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !changed} onClick={() => { void save(); }}>Save variant clip warp marker proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant clip warp marker draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Clip warp marker draft feedback" aria-live="polite">{message}</p>}
  </>;
}
