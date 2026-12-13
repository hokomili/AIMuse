import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { pitchBendValue } from './variant-event-input';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { sameHumanVariantMidiPitchBendValue, type HumanVariantMidiNoteCreationClip, type HumanVariantMidiPitchBendCreationValue, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiPitchBendEditDraft, variantMidiPitchBendEditDraftContext, variantMidiPitchBendEditRequest, type VariantMidiPitchBendEditDraftCapture, type VariantReview } from './variant-dialog-model';

type MidiPitchBendEditRequest = Extract<HumanVariantRequest, { action: 'edit-midi-pitch-bend' }>;
type Fields = Record<keyof HumanVariantMidiPitchBendCreationValue, string>;
interface Draft { capture: VariantMidiPitchBendEditDraftCapture; fields: Fields }
function plainDecimal(value: number): string {
  if (value < 0) return '-' + plainDecimal(-value);
  const text = String(value), [mantissa, exponent] = text.split('e-');
  if (exponent === undefined) return text;
  const [whole, fraction = ''] = mantissa.split('.'), digits = whole + fraction, point = whole.length - Number(exponent);
  return point > 0 ? digits.slice(0, point) + '.' + digits.slice(point) : '0.' + '0'.repeat(-point) + digits;
}
function initialFields(pitchBend: HumanVariantMidiPitchBendCreationValue): Fields {
  return { tick: String(pitchBend.tick), value: plainDecimal(pitchBend.value), channel: String(pitchBend.channel) };
}
const fieldLabels: Record<keyof Fields, string> = { tick: 'Tick', value: 'Value (-1 to 1)', channel: 'Channel (0–15)' };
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
export function VariantMidiPitchBendEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI pitch bend edit proposal draft" summary="Edit variant MIDI pitch bend"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MidiPitchBendEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const [selectedPitchBendId, setSelectedPitchBendId] = useState('');
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { tickInput.current?.focus(); tickInput.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { context: variantMidiPitchBendEditDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.clips ?? [];
  const choice = draft?.capture.clip.original.clipId ?? (options.some(clip => clip.original.clipId === selectedId) ? selectedId : '');
  const chosenClip = options.find(clip => clip.original.clipId === choice);
  const pitchBendOptions = chosenClip ? chosenClip.pitchBendOrder.flatMap(id => { const pitchBend = chosenClip.pitchBends.find(row => row.id === id); return pitchBend ? [pitchBend] : []; }) : [];
  const pitchBendChoice = draft?.capture.pitchBendId ?? (pitchBendOptions.some(pitchBend => pitchBend.id === selectedPitchBendId) ? selectedPitchBendId : '');
  const fresh = useDraftCapture(captureVariantMidiPitchBendEditDraft, review, project, variant, choice, pitchBendChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingClip = unavailable && available.supported && !available.context?.clips.some(clip => clip.original.clipId === choice);
  const missingPitchBend = unavailable && available.supported && !missingClip && !available.context?.clips.find(clip => clip.original.clipId === choice)?.pitchBends.some(pitchBend => pitchBend.id === pitchBendChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const pitchBend = draft ? pitchBendValue(draft.fields) : undefined;
  const musicalChanged = Boolean(draft && pitchBend && !sameHumanVariantMidiPitchBendValue(draft.capture.pitchBend, pitchBend));
  const owner = draft?.capture.context.originals.tracks.find(track => track.trackId === draft?.capture.clip.original.trackId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.clip.original.clipId); setSelectedPitchBendId(fresh.pitchBendId); setDraft({ capture: fresh, fields: { ...(draft?.fields ?? initialFields(fresh.pitchBend)) } }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !pitchBend || !musicalChanged || unavailable) return;
    if (changed) { setMessage('The compared MIDI content, owner, master or comparison changed. Reload the originals before editing. Your fields are still here.'); return; }
    let request: MidiPitchBendEditRequest;
    try { request = variantMidiPitchBendEditRequest(draft.capture, project, variant, pitchBend); }
    catch { setMessage('Compare this active variant again and reload the MIDI clip before editing. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI pitch bend edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Edit one existing pitch bend in this variant proposal. Its identity and order stay. Undo restores its musical values.</small>
    <label>Compared variant MIDI clip<select aria-label="Compared variant MIDI clip" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPitchBendId(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared MIDI clip.' : available.supported ? 'Compared variant has no MIDI clips.' : 'Compare to obtain complete MIDI content and owner originals.'}</option>
      {options.map((clip, index) => { const track = originals?.originals.tracks.find(row => row.trackId === clip.original.trackId); return <option key={clip.original.clipId} value={clip.original.clipId}>{index + 1}. {clip.original.name} · {clip.original.clipId} · {track?.name} · {track?.kind}</option>; })}
    </select></label>
    <label>Compared variant MIDI pitch bend<select aria-label="Compared variant MIDI pitch bend" value={pitchBendChoice} disabled={busy || Boolean(draft) || !pitchBendOptions.length} onChange={event => { setSelectedPitchBendId(event.target.value); setMessage(''); }}>
      <option value="">{pitchBendOptions.length ? 'Choose a compared MIDI pitch bend.' : chosenClip ? 'Compared MIDI clip has no pitch bends.' : 'Choose a compared MIDI clip first.'}</option>
      {pitchBendOptions.map((pitchBend, index) => <option key={pitchBend.id} value={pitchBend.id}>{index + 1}. {pitchBend.id} · Tick {pitchBend.tick} · Value {pitchBend.value} · Channel {pitchBend.channel}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI pitch bend edit draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI pitch bend edit</button>}
      <small>Reload refreshes every MIDI clip, note, controller, pitch bend, owner and master original, keeping your fields. Cancel to choose another clip or pitch bend. Compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI pitch bend edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Clip</dt><dd>{draft.capture.clip.original.name}</dd><dd>{draft.capture.clip.original.clipId}</dd></div>
        <div><dt>Clip revision</dt><dd>{draft.capture.clip.original.revision}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.clip.original.trackId}</dd></div>
        <div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Existing pitch bend</dt><EntityOriginal row={draft.capture.pitchBend} /></div>
        <div><dt>Pitch bend position</dt><dd>Position {draft.capture.clip.pitchBendOrder.indexOf(draft.capture.pitchBendId) + 1} of {draft.capture.clip.pitchBendOrder.length} existing pitch bends in this clip</dd></div>
        <div><dt>Original pitch bend tick</dt><dd>{draft.capture.pitchBend.tick}</dd></div>
        <div><dt>Original pitch bend value</dt><dd>{draft.capture.pitchBend.value}</dd></div><div><dt>Original pitch bend channel</dt><dd>{draft.capture.pitchBend.channel}</dd></div>
        <div><dt>Project master</dt><dd>{draft.capture.context.originals.destination.master.name}</dd><dd>{draft.capture.context.originals.destination.master.trackId}</dd></div>
        <div><dt>Master creation</dt><dd>{draft.capture.context.originals.destination.master.createdAt}</dd></div><div><dt>Master revision</dt><dd>{draft.capture.context.originals.destination.master.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary>
        <dl className="variants-meter-scope" aria-label="Captured MIDI pitch bend proposal frames">
          <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        </dl>
      </details>
      <details className="variants-text-detail"><summary>Captured MIDI content originals · {draft.capture.context.clips.length} clips</summary>
        <div aria-label="Captured variant MIDI pitch bend content">{draft.capture.context.clips.map((clip, index) => <MidiContentOriginals key={clip.original.clipId} clip={clip} position={index + 1} />)}</div>
      </details>
      <details className="variants-text-detail"><summary>Captured clip membership originals · {draft.capture.context.originals.clips.length} clips</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend clips">{draft.capture.context.originals.clips.map((clip, index) => <div key={clip.clipId}><dt>Clip {index + 1}</dt><dd>{clip.name}</dd><dd>{clip.clipId}</dd><dd>{clip.kind}</dd><dd>{clip.createdAt}</dd><dd>Revision {clip.revision}</dd><dd>Owner {clip.trackId}</dd><dd>Start {clip.startTick} ticks · Duration {clip.durationTicks} ticks</dd><dd>Asset {clip.assetId ?? 'None (MIDI)'}</dd><dd>Take {clip.takeLaneId ?? 'None'}</dd><dd>Incoming take links: {clip.referencingTakeLaneIds.join(', ') || 'None'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.originals.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend owners">{draft.capture.context.originals.tracks.map((track, index) => <div key={track.trackId}><dt>Track {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdBy}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Clip order: {track.clipIds.join(', ') || 'Empty'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.originals.destination.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend track order">{draft.capture.context.originals.destination.trackOrder.map((track, index) => <div key={track.trackId}><dt>Position {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd></div>)}</dl>
      </details>
      <div className="variants-settings-fields" role="group" aria-label="Variant MIDI pitch bend edit draft fields">
        {(Object.keys(fieldLabels) as (keyof Fields)[]).map(field => <label key={field}>{fieldLabels[field]}<input ref={field === 'tick' ? tickInput : undefined} type="text" inputMode={field === 'value' ? 'decimal' : 'numeric'} aria-label={'Edited variant MIDI pitch bend ' + fieldLabels[field].toLowerCase()} value={draft.fields[field]} disabled={busy} onChange={event => setDraft({ ...draft, fields: { ...draft.fields, [field]: event.target.value } })} /></label>)}
      </div>
      <small>Ticks must be whole and nonnegative, at most {Number.MAX_SAFE_INTEGER}. Channel uses 0–15. Value uses a signed decimal from -1 to 1. Pitch bends may be placed beyond this clip's visible range.</small>
      {pitchBend && !musicalChanged && <small role="status" aria-label="MIDI pitch bend edit change requirement">Change at least one musical pitch bend value before saving.</small>}
      {unavailable && <small role="status" aria-label="Captured MIDI pitch bend edit availability">{missingClip ? 'The captured MIDI clip is absent from this comparison. Cancel to choose another clip.' : missingPitchBend ? 'The captured pitch bend is absent from this comparison. Cancel to choose another pitch bend.' : 'This comparison cannot recapture the MIDI pitch bend and complete content. Compare again before editing. Your originals and fields are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !pitchBend || !musicalChanged || unavailable} onClick={() => { void save(); }}>Save variant MIDI pitch bend edit proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant MIDI pitch bend edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI pitch bend edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
