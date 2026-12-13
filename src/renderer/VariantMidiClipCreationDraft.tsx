import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiClipCreationDraft, variantMidiClipCreationDraftContext, variantMidiClipCreationRequest, type VariantMidiClipCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type MidiClipCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-clip' }>;
interface Draft { capture: VariantMidiClipCreationDraftCapture; name: string; start: string; duration: string }
function tick(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined;
  const parsed = Number(value); return Number.isSafeInteger(parsed) ? parsed : undefined;
}
export function VariantMidiClipCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI clip creation proposal draft" summary="Add variant MIDI clip"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MidiClipCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const name = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { name.current?.focus(); name.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { context: variantMidiClipCreationDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.tracks ?? [];
  const choice = draft?.capture.track.trackId ?? (options.some(track => track.trackId === selectedId) ? selectedId : options.find(track => track.kind === 'instrument' || track.kind === 'midi')?.trackId ?? options[0]?.trackId ?? '');
  const fresh = useDraftCapture(captureVariantMidiClipCreationDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const currentTrack = available.context?.tracks.find(track => track.trackId === choice);
  const unsupported = Boolean(currentTrack && currentTrack.kind !== 'instrument' && currentTrack.kind !== 'midi');
  const missing = unavailable && available.supported && !currentTrack;
  const changed = originalsChanged(draft?.capture, fresh);
  const start = draft ? tick(draft.start) : undefined, duration = draft ? tick(draft.duration) : undefined;
  const validFields = Boolean(draft && draft.name.trim() && draft.name.length <= 200 && start !== undefined && duration !== undefined && duration > 0 && Number.isSafeInteger(start + duration));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.track.trackId); setDraft({ capture: fresh, name: draft?.name ?? '', start: draft?.start ?? '0', duration: draft?.duration ?? '960' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validFields || unavailable || start === undefined || duration === undefined) return;
    if (changed) { setMessage('The compared owner, clip originals, order, master or comparison changed. Reload the originals before adding. Your fields are still here.'); return; }
    let request: MidiClipCreationRequest;
    try { request = variantMidiClipCreationRequest(draft.capture, project, variant, draft.name, start, duration); }
    catch { setMessage('Compare this active variant again and reload the MIDI owner before adding. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI clip addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one empty MIDI clip at the end of an instrument or MIDI track's clip list in this variant proposal. Existing music stays. Undo removes the new clip.</small>
    <label>Compared variant MIDI owner<select aria-label="Compared variant MIDI owner" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no owner tracks.' : 'Compare to obtain complete owner and clip originals and master.'}</option>}
      {options.map((track, index) => <option key={track.trackId} value={track.trackId}>{index + 1}. {track.name} · {track.kind} · {track.trackId}</option>)}
    </select></label>
    {!draft && unsupported && <small role="status" aria-label="MIDI clip creation eligibility">Choose an instrument or MIDI owner. Audio, master, folder and auxiliary tracks cannot own this MIDI clip.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI clip creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI clip creation</button>}
      <small>Reload refreshes every owner, clip, order and master original, keeping your fields. Cancel to choose another owner. Compare again after adding.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI clip creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Owner track</dt><dd>{draft.capture.track.name}</dd><dd>{draft.capture.track.trackId}</dd></div>
        <div><dt>Owner track kind</dt><dd>{draft.capture.track.kind}</dd></div>
        <div><dt>Owner creator</dt><dd>{draft.capture.track.createdBy}</dd></div>
        <div><dt>Owner creation</dt><dd>{draft.capture.track.createdAt}</dd></div>
        <div><dt>Owner revision</dt><dd>{draft.capture.track.revision}</dd></div>
        <div><dt>Owner parent</dt><dd>{draft.capture.track.parentId ?? 'Top level'}</dd></div>
        <div><dt>Append position</dt><dd>After {draft.capture.track.clipIds.length} existing {draft.capture.track.clipIds.length === 1 ? 'clip' : 'clips'} on this owner</dd></div>
        <div><dt>New clip content</dt><dd>Empty notes, controls and pitch bends</dd></div>
        <div><dt>New clip defaults</dt><dd>Violet · 0 dB · unmuted · looping off · zero fades</dd></div>
        <div><dt>Project master</dt><dd>{draft.capture.context.destination.master.name}</dd><dd>{draft.capture.context.destination.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.capture.context.destination.master.createdAt}</dd></div>
        <div><dt>Master revision</dt><dd>{draft.capture.context.destination.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail">
        <summary>Captured clip originals · {draft.capture.context.clips.length} clips</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI creation clips">
          {draft.capture.context.clips.map((clip, index) => <div key={clip.clipId}><dt>Clip {index + 1}</dt><dd>{clip.name}</dd><dd>{clip.clipId}</dd><dd>{clip.kind}</dd><dd>{clip.createdAt}</dd><dd>Revision {clip.revision}</dd><dd>Owner {clip.trackId}</dd><dd>Start {clip.startTick} ticks · Duration {clip.durationTicks} ticks</dd><dd>Asset {clip.assetId ?? 'None (MIDI)'}</dd><dd>Take {clip.takeLaneId ?? 'None'}</dd><dd>Incoming take links: {clip.referencingTakeLaneIds.join(', ') || 'None'}</dd></div>)}
        </dl>
      </details>
      <details className="variants-text-detail">
        <summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI creation owners">
          {draft.capture.context.tracks.map((track, index) => <div key={track.trackId}><dt>Track {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdBy}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Clip order: {track.clipIds.join(', ') || 'Empty'}</dd></div>)}
        </dl>
      </details>
      <details className="variants-text-detail">
        <summary>Captured top-level track order · {draft.capture.context.destination.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI creation order">{draft.capture.context.destination.trackOrder.map((track, index) => <div key={track.trackId}><dt>Position {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd></div>)}</dl>
      </details>
      <div className="variants-settings-fields" role="group" aria-label="Variant MIDI clip creation draft fields">
        <label>New MIDI clip name<input ref={name} type="text" aria-label="New variant MIDI clip name" value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>Start tick<input type="text" inputMode="numeric" aria-label="New variant MIDI clip start tick" value={draft.start} disabled={busy} onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
        <label>Duration ticks<input type="text" inputMode="numeric" aria-label="New variant MIDI clip duration ticks" value={draft.duration} disabled={busy} onChange={event => setDraft({ ...draft, duration: event.target.value })} /></label>
      </div>
      <small>Use a nonblank name of at most 200 characters, preserving its literal spelling. Use whole nonnegative start ticks and positive duration ticks; each value and their end must be at most {Number.MAX_SAFE_INTEGER}. Duplicate names and overlapping clips are allowed.</small>
      {unavailable && <small role="status" aria-label="Captured MIDI clip creation availability">{missing ? 'The captured owner is absent from this comparison. Cancel to choose another owner.' : unsupported ? 'The compared owner cannot accept a MIDI clip. Your originals and fields are still here.' : 'This comparison cannot recapture the owner. Compare again before adding. Your originals and fields are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validFields || unavailable} onClick={() => { void save(); }}>Add variant MIDI clip proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant MIDI clip creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI clip creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
