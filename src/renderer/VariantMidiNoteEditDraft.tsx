import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { noteValue } from './variant-event-input';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { sameHumanVariantMidiNoteValue, type HumanVariantMidiNoteCreationClip, type HumanVariantMidiNoteCreationValue, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiNoteEditDraft, variantMidiNoteEditDraftContext, variantMidiNoteEditRequest, type VariantMidiNoteEditDraftCapture, type VariantReview } from './variant-dialog-model';

type MidiNoteEditRequest = Extract<HumanVariantRequest, { action: 'edit-midi-note' }>;
type Fields = Record<keyof HumanVariantMidiNoteCreationValue, string>;
interface Draft { capture: VariantMidiNoteEditDraftCapture; fields: Fields }
function plainDecimal(value: number): string {
  const text = String(value), [mantissa, exponent] = text.split('e-');
  if (exponent === undefined) return text;
  const [whole, fraction = ''] = mantissa.split('.'), digits = whole + fraction, point = whole.length - Number(exponent);
  return point > 0 ? digits.slice(0, point) + '.' + digits.slice(point) : '0.' + '0'.repeat(-point) + digits;
}
function initialFields(note: HumanVariantMidiNoteCreationValue): Fields {
  return { startTick: String(note.startTick), durationTicks: String(note.durationTicks), pitch: String(note.pitch),
    velocity: plainDecimal(note.velocity), releaseVelocity: plainDecimal(note.releaseVelocity), channel: String(note.channel), probability: plainDecimal(note.probability) };
}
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
export function VariantMidiNoteEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI note edit proposal draft" summary="Edit variant MIDI note"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MidiNoteEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState('');
  const startInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { startInput.current?.focus(); startInput.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { context: variantMidiNoteEditDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.clips ?? [];
  const choice = draft?.capture.clip.original.clipId ?? (options.some(clip => clip.original.clipId === selectedId) ? selectedId : options[0]?.original.clipId ?? '');
  const chosenClip = options.find(clip => clip.original.clipId === choice);
  const noteOptions = chosenClip ? chosenClip.noteOrder.flatMap(id => { const note = chosenClip.notes.find(row => row.id === id); return note ? [note] : []; }) : [];
  const noteChoice = draft?.capture.noteId ?? (noteOptions.some(note => note.id === selectedNoteId) ? selectedNoteId : noteOptions[0]?.id ?? '');
  const fresh = useDraftCapture(captureVariantMidiNoteEditDraft, review, project, variant, choice, noteChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingClip = unavailable && available.supported && !available.context?.clips.some(clip => clip.original.clipId === choice);
  const missingNote = unavailable && available.supported && !missingClip && !available.context?.clips.find(clip => clip.original.clipId === choice)?.notes.some(note => note.id === noteChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const note = draft ? noteValue(draft.fields) : undefined;
  const musicalChanged = Boolean(draft && note && !sameHumanVariantMidiNoteValue(draft.capture.note, note));
  const owner = draft?.capture.context.originals.tracks.find(track => track.trackId === draft?.capture.clip.original.trackId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.clip.original.clipId); setSelectedNoteId(fresh.noteId); setDraft({ capture: fresh, fields: { ...(draft?.fields ?? initialFields(fresh.note)) } }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !note || !musicalChanged || unavailable) return;
    if (changed) { setMessage('The compared MIDI content, owner, master or comparison changed. Reload the originals before editing. Your fields are still here.'); return; }
    let request: MidiNoteEditRequest;
    try { request = variantMidiNoteEditRequest(draft.capture, project, variant, note); }
    catch { setMessage('Compare this active variant again and reload the MIDI clip before editing. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI note edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Edit one existing note in this variant proposal. Its identity and order stay. Undo restores its musical values.</small>
    <label>Compared variant MIDI clip<select aria-label="Compared variant MIDI clip" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no MIDI clips.' : 'Compare to obtain complete MIDI content and owner originals.'}</option>}
      {options.map((clip, index) => { const track = originals?.originals.tracks.find(row => row.trackId === clip.original.trackId); return <option key={clip.original.clipId} value={clip.original.clipId}>{index + 1}. {clip.original.name} · {clip.original.clipId} · {track?.name} · {track?.kind}</option>; })}
    </select></label>
    <label>Compared variant MIDI note<select aria-label="Compared variant MIDI note" value={noteChoice} disabled={busy || Boolean(draft) || !noteOptions.length} onChange={event => { setSelectedNoteId(event.target.value); setMessage(''); }}>
      {!noteOptions.length && <option value="">{available.supported ? 'Compared MIDI clip has no notes.' : 'Compare to obtain complete MIDI content and note originals.'}</option>}
      {noteOptions.map((note, index) => <option key={note.id} value={note.id}>{index + 1}. {note.id} · Pitch {note.pitch} · Start {note.startTick} · Duration {note.durationTicks}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI note edit draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI note edit</button>}
      <small>Reload refreshes every MIDI clip, note, controller, pitch bend, owner and master original, keeping your fields. Cancel to choose another clip or note. Compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI note edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Clip</dt><dd>{draft.capture.clip.original.name}</dd><dd>{draft.capture.clip.original.clipId}</dd></div>
        <div><dt>Clip revision</dt><dd>{draft.capture.clip.original.revision}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.clip.original.trackId}</dd></div>
        <div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Existing note</dt><EntityOriginal row={draft.capture.note} /></div>
        <div><dt>Note position</dt><dd>Position {draft.capture.clip.noteOrder.indexOf(draft.capture.noteId) + 1} of {draft.capture.clip.noteOrder.length} existing notes in this clip</dd></div>
        <div><dt>Original note start tick</dt><dd>{draft.capture.note.startTick}</dd></div><div><dt>Original note duration ticks</dt><dd>{draft.capture.note.durationTicks}</dd></div>
        <div><dt>Original note pitch</dt><dd>{draft.capture.note.pitch}</dd></div><div><dt>Original note velocity</dt><dd>{draft.capture.note.velocity}</dd></div>
        <div><dt>Original note release velocity</dt><dd>{draft.capture.note.releaseVelocity}</dd></div><div><dt>Original note channel</dt><dd>{draft.capture.note.channel}</dd></div>
        <div><dt>Original note probability</dt><dd>{draft.capture.note.probability}</dd></div>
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
      <div className="variants-settings-fields" role="group" aria-label="Variant MIDI note edit draft fields">
        {(Object.keys(fieldLabels) as (keyof Fields)[]).map(field => <label key={field}>{fieldLabels[field]}<input ref={field === 'startTick' ? startInput : undefined} type="text" inputMode={field === 'velocity' || field === 'releaseVelocity' || field === 'probability' ? 'decimal' : 'numeric'} aria-label={'Edited variant MIDI note ' + fieldLabels[field].toLowerCase()} value={draft.fields[field]} disabled={busy} onChange={event => setDraft({ ...draft, fields: { ...draft.fields, [field]: event.target.value } })} /></label>)}
      </div>
      <small>Start ticks must be whole and nonnegative; duration ticks whole and positive, with a safe end at most {Number.MAX_SAFE_INTEGER}. Pitch uses 0–127 and channel uses 0–15. Velocity, release velocity and probability use decimals from 0 to 1. Notes may extend beyond this clip's visible range.</small>
      {note && !musicalChanged && <small role="status" aria-label="MIDI note edit change requirement">Change at least one musical note value before saving.</small>}
      {unavailable && <small role="status" aria-label="Captured MIDI note edit availability">{missingClip ? 'The captured MIDI clip is absent from this comparison. Cancel to choose another clip.' : missingNote ? 'The captured note is absent from this comparison. Cancel to choose another note.' : 'This comparison cannot recapture the MIDI note and complete content. Compare again before editing. Your originals and fields are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !note || !musicalChanged || unavailable} onClick={() => { void save(); }}>Save variant MIDI note edit proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant MIDI note edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI note edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
