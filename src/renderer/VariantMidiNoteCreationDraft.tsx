import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { noteValue } from './variant-event-input';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { type HumanVariantMidiNoteCreationClip, type HumanVariantMidiNoteCreationValue, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiNoteCreationDraft, variantMidiNoteCreationDraftContext, variantMidiNoteCreationRequest, type VariantMidiNoteCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type MidiNoteCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-note' }>;
type Fields = Record<keyof HumanVariantMidiNoteCreationValue, string>;
interface Draft { capture: VariantMidiNoteCreationDraftCapture; fields: Fields }
const initialFields: Fields = { startTick: '0', durationTicks: '240', pitch: '60', velocity: '0.8', releaseVelocity: '0.5', channel: '0', probability: '1' };
const fieldLabels: Record<keyof Fields, string> = { startTick: 'Start tick', durationTicks: 'Duration ticks', pitch: 'Pitch (0–127)', velocity: 'Velocity (0–1)', releaseVelocity: 'Release velocity (0–1)', channel: 'Channel (0–15)', probability: 'Probability (0–1)' };
function EntityOriginal({ row }: { row: HumanVariantMidiNoteCreationClip['notes'][number] | HumanVariantMidiNoteCreationClip['controls'][number] | HumanVariantMidiNoteCreationClip['pitchBends'][number] }) {
  return <><dd>{row.id}</dd><dd>Created {row.createdAt}</dd><dd>Creator {row.createdBy}</dd><dd>Updated {row.updatedAt}</dd><dd>Last editor {row.updatedBy}</dd><dd>Revision {row.revision}</dd></>;
}
function ContentOrder({ label, order }: { label: string; order: string[] }) {
  return <dl className="variants-meter-scope" aria-label={label}>{order.length ? order.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd></div>) : <div><dt>Order</dt><dd>Empty</dd></div>}</dl>;
}
function MidiContentOriginals({ clip, position }: { clip: HumanVariantMidiNoteCreationClip; position: number }) {
  const original = clip.original;
  return <details className="variants-text-detail">
    <summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>MIDI content {position} · {original.name} · {original.clipId}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured MIDI clip settings ' + position}>
      <div><dt>Clip</dt><dd>{original.name}</dd><dd>{original.clipId}</dd></div>
      <div><dt>Clip creation</dt><dd>{original.createdAt}</dd></div><div><dt>Clip revision</dt><dd>{original.revision}</dd></div>
      <div><dt>Creator</dt><dd>{clip.createdBy}</dd></div><div><dt>Updated</dt><dd>{clip.updatedAt}</dd></div><div><dt>Last editor</dt><dd>{clip.updatedBy}</dd></div>
      <div><dt>Color</dt><dd>{clip.color}</dd></div><div><dt>Muted</dt><dd>{clip.muted ? 'Yes' : 'No'}</dd></div><div><dt>Gain</dt><dd>{clip.gainDb} dB</dd></div>
      <div><dt>Fade in</dt><dd>{clip.fadeIn.durationTicks} ticks · {clip.fadeIn.curve}</dd></div><div><dt>Fade out</dt><dd>{clip.fadeOut.durationTicks} ticks · {clip.fadeOut.curve}</dd></div>
      <div><dt>Loop enabled</dt><dd>{clip.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Loop length</dt><dd>{clip.loopLengthTicks ?? 'No explicit length'}</dd></div>
    </dl>
    <details className="variants-text-detail"><summary>Notes · {clip.notes.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured MIDI note originals ' + position}>{clip.notes.length ? clip.notes.map((note, index) => <div key={note.id}><dt>Note {index + 1}</dt><EntityOriginal row={note} />
        <dd>Start {note.startTick} ticks</dd><dd>Duration {note.durationTicks} ticks</dd><dd>Pitch {note.pitch}</dd><dd>Velocity {note.velocity}</dd><dd>Release velocity {note.releaseVelocity}</dd><dd>Channel {note.channel}</dd><dd>Probability {note.probability}</dd>
      </div>) : <div><dt>Notes</dt><dd>Empty</dd></div>}</dl>
      <ContentOrder label={'Captured MIDI note order ' + position} order={clip.noteOrder} />
    </details>
    <details className="variants-text-detail"><summary>Controllers · {clip.controls.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured MIDI controller originals ' + position}>{clip.controls.length ? clip.controls.map((event, index) => <div key={event.id}><dt>Controller {index + 1}</dt><EntityOriginal row={event} />
        <dd>Tick {event.tick}</dd><dd>Controller {event.controller}</dd><dd>Value {event.value}</dd><dd>Channel {event.channel}</dd>
      </div>) : <div><dt>Controllers</dt><dd>Empty</dd></div>}</dl>
      <ContentOrder label={'Captured MIDI controller order ' + position} order={clip.controlOrder} />
    </details>
    <details className="variants-text-detail"><summary>Pitch bends · {clip.pitchBends.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured MIDI pitch bend originals ' + position}>{clip.pitchBends.length ? clip.pitchBends.map((event, index) => <div key={event.id}><dt>Pitch bend {index + 1}</dt><EntityOriginal row={event} />
        <dd>Tick {event.tick}</dd><dd>Value {event.value}</dd><dd>Channel {event.channel}</dd>
      </div>) : <div><dt>Pitch bends</dt><dd>Empty</dd></div>}</dl>
      <ContentOrder label={'Captured MIDI pitch bend order ' + position} order={clip.pitchBendOrder} />
    </details>
  </details>;
}
export function VariantMidiNoteCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI note creation proposal draft" summary="Add variant MIDI note"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MidiNoteCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const startInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { startInput.current?.focus(); startInput.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { context: variantMidiNoteCreationDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.clips ?? [];
  const choice = draft?.capture.clip.original.clipId ?? (options.some(clip => clip.original.clipId === selectedId) ? selectedId : options[0]?.original.clipId ?? '');
  const fresh = useDraftCapture(captureVariantMidiNoteCreationDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), missing = unavailable && available.supported && !available.context?.clips.some(clip => clip.original.clipId === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const note = draft ? noteValue(draft.fields) : undefined;
  const owner = draft?.capture.context.originals.tracks.find(track => track.trackId === draft?.capture.clip.original.trackId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.clip.original.clipId); setDraft({ capture: fresh, fields: { ...(draft?.fields ?? initialFields) } }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !note || unavailable) return;
    if (changed) { setMessage('The compared MIDI content, owner, master or comparison changed. Reload the originals before adding. Your fields are still here.'); return; }
    let request: MidiNoteCreationRequest;
    try { request = variantMidiNoteCreationRequest(draft.capture, project, variant, note); }
    catch { setMessage('Compare this active variant again and reload the MIDI clip before adding. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI note addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one note to an existing MIDI clip in this variant proposal. Existing notes, controllers and pitch bends stay. Undo removes the new note.</small>
    <label>Compared variant MIDI clip<select aria-label="Compared variant MIDI clip" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no MIDI clips.' : 'Compare to obtain complete MIDI content and owner originals.'}</option>}
      {options.map((clip, index) => { const track = originals?.originals.tracks.find(row => row.trackId === clip.original.trackId); return <option key={clip.original.clipId} value={clip.original.clipId}>{index + 1}. {clip.original.name} · {clip.original.clipId} · {track?.name} · {track?.kind}</option>; })}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI note creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI note creation</button>}
      <small>Reload refreshes every MIDI clip, note, controller, pitch bend, owner and master original, keeping your fields. Cancel to choose another clip. Compare again after adding.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI note creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Clip</dt><dd>{draft.capture.clip.original.name}</dd><dd>{draft.capture.clip.original.clipId}</dd></div>
        <div><dt>Clip revision</dt><dd>{draft.capture.clip.original.revision}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.clip.original.trackId}</dd></div>
        <div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Append position</dt><dd>After {draft.capture.clip.noteOrder.length} existing {draft.capture.clip.noteOrder.length === 1 ? 'note' : 'notes'} in this clip</dd></div>
        <div><dt>Project master</dt><dd>{draft.capture.context.originals.destination.master.name}</dd><dd>{draft.capture.context.originals.destination.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.capture.context.originals.destination.master.createdAt}</dd></div><div><dt>Master revision</dt><dd>{draft.capture.context.originals.destination.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary>
        <dl className="variants-meter-scope" aria-label="Captured MIDI note proposal frames">
          <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        </dl>
      </details>
      <details className="variants-text-detail"><summary>Captured MIDI content originals · {draft.capture.context.clips.length} clips</summary>
        <div aria-label="Captured variant MIDI note content">{draft.capture.context.clips.map((clip, index) => <MidiContentOriginals key={clip.original.clipId} clip={clip} position={index + 1} />)}</div>
      </details>
      <details className="variants-text-detail"><summary>Captured clip membership originals · {draft.capture.context.originals.clips.length} clips</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI note clips">{draft.capture.context.originals.clips.map((clip, index) => <div key={clip.clipId}><dt>Clip {index + 1}</dt><dd>{clip.name}</dd><dd>{clip.clipId}</dd><dd>{clip.kind}</dd><dd>{clip.createdAt}</dd><dd>Revision {clip.revision}</dd><dd>Owner {clip.trackId}</dd><dd>Start {clip.startTick} ticks · Duration {clip.durationTicks} ticks</dd><dd>Asset {clip.assetId ?? 'None (MIDI)'}</dd><dd>Take {clip.takeLaneId ?? 'None'}</dd><dd>Incoming take links: {clip.referencingTakeLaneIds.join(', ') || 'None'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.originals.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI note owners">{draft.capture.context.originals.tracks.map((track, index) => <div key={track.trackId}><dt>Track {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdBy}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Clip order: {track.clipIds.join(', ') || 'Empty'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.originals.destination.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI note track order">{draft.capture.context.originals.destination.trackOrder.map((track, index) => <div key={track.trackId}><dt>Position {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd></div>)}</dl>
      </details>
      <div className="variants-settings-fields" role="group" aria-label="Variant MIDI note creation draft fields">
        {(Object.keys(fieldLabels) as (keyof Fields)[]).map(field => <label key={field}>{fieldLabels[field]}<input ref={field === 'startTick' ? startInput : undefined} type="text" inputMode={field === 'velocity' || field === 'releaseVelocity' || field === 'probability' ? 'decimal' : 'numeric'} aria-label={'New variant MIDI note ' + fieldLabels[field].toLowerCase()} value={draft.fields[field]} disabled={busy} onChange={event => setDraft({ ...draft, fields: { ...draft.fields, [field]: event.target.value } })} /></label>)}
      </div>
      <small>Start ticks must be whole and nonnegative; duration ticks whole and positive, with a safe end at most {Number.MAX_SAFE_INTEGER}. Pitch uses 0–127 and channel uses 0–15. Velocity, release velocity and probability use decimals from 0 to 1. Notes may extend beyond this clip's visible range.</small>
      {unavailable && <small role="status" aria-label="Captured MIDI note creation availability">{missing ? 'The captured MIDI clip is absent from this comparison. Cancel to choose another clip.' : 'This comparison cannot recapture the MIDI clip and complete content. Compare again before adding. Your originals and fields are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !note || unavailable} onClick={() => { void save(); }}>Add variant MIDI note proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant MIDI note creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI note creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
