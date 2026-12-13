import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMidiNoteCreationClip, HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiPitchBendRemovalDraft, variantMidiPitchBendRemovalDraftContext, variantMidiPitchBendRemovalRequest, type VariantMidiPitchBendRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type MidiPitchBendRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-pitch-bend' }>;
interface Draft { capture: VariantMidiPitchBendRemovalDraftCapture }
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
export function VariantMidiPitchBendRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI pitch bend removal proposal draft" summary="Remove variant MIDI pitch bend"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MidiPitchBendRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const [selectedPitchBendId, setSelectedPitchBendId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { remove.current?.focus(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { context: variantMidiPitchBendRemovalDraftContext(review, project, variant), supported: true }; }
    catch { return { context: undefined, supported: false }; }
  }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.clips ?? [];
  const choice = draft?.capture.clip.original.clipId ?? (options.some(clip => clip.original.clipId === selectedId) ? selectedId : '');
  const chosenClip = options.find(clip => clip.original.clipId === choice);
  const pitchBendOptions = chosenClip ? chosenClip.pitchBendOrder.flatMap(id => { const pitchBend = chosenClip.pitchBends.find(row => row.id === id); return pitchBend ? [pitchBend] : []; }) : [];
  const pitchBendChoice = draft?.capture.pitchBendId ?? (pitchBendOptions.some(pitchBend => pitchBend.id === selectedPitchBendId) ? selectedPitchBendId : '');
  const fresh = useDraftCapture(captureVariantMidiPitchBendRemovalDraft, review, project, variant, choice, pitchBendChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingClip = unavailable && available.supported && !available.context?.clips.some(clip => clip.original.clipId === choice);
  const missingPitchBend = unavailable && available.supported && !missingClip && !available.context?.clips.find(clip => clip.original.clipId === choice)?.pitchBends.some(pitchBend => pitchBend.id === pitchBendChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.originals.tracks.find(track => track.trackId === draft?.capture.clip.original.trackId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.clip.original.clipId); setSelectedPitchBendId(fresh.pitchBendId); setDraft({ capture: fresh }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared MIDI content, owner, master or comparison changed. Reload the originals before removing this pitch bend. Your originals are still here.'); return; }
    let request: MidiPitchBendRemovalRequest;
    try { request = variantMidiPitchBendRemovalRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the MIDI pitch bend before removing it. Your originals are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI pitch bend removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove one existing pitch bend from this variant proposal. Its notes, controllers and other pitch bends stay. Undo restores the pitch bend and its position; removing the last pitch bend keeps the MIDI clip.</small>
    <label>Compared variant MIDI clip for pitch bend removal<select aria-label="Compared variant MIDI clip for pitch bend removal" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPitchBendId(''); setMessage(''); }}>
      <option value="">{!available.supported ? 'Compare to obtain complete MIDI content and owner originals.' : options.length ? 'Choose a compared MIDI clip.' : 'Compared variant has no MIDI clips.'}</option>
      {options.map((clip, index) => { const track = originals?.originals.tracks.find(row => row.trackId === clip.original.trackId); return <option key={clip.original.clipId} value={clip.original.clipId}>{index + 1}. {clip.original.name} · {clip.original.clipId} · {track?.name} · {track?.kind}</option>; })}
    </select></label>
    <label>Compared variant MIDI pitch bend to remove<select aria-label="Compared variant MIDI pitch bend to remove" value={pitchBendChoice} disabled={busy || Boolean(draft) || !pitchBendOptions.length} onChange={event => { setSelectedPitchBendId(event.target.value); setMessage(''); }}>
      <option value="">{!choice ? 'Choose a MIDI clip first.' : pitchBendOptions.length ? 'Choose an existing MIDI pitch bend.' : 'Compared MIDI clip has no pitch bends.'}</option>
      {pitchBendOptions.map((pitchBend, index) => <option key={pitchBend.id} value={pitchBend.id}>{index + 1}. {pitchBend.id} · Tick {pitchBend.tick} · Value {pitchBend.value} · Channel {pitchBend.channel}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI pitch bend removal draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI pitch bend removal</button>}
      <small>Reload refreshes every MIDI clip, note, controller, pitch bend, owner and master original. Cancel to choose another clip or pitch bend. Compare again after removing it.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI pitch bend removal draft scope">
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
        <dl className="variants-meter-scope" aria-label="Captured MIDI pitch bend removal proposal frames">
          <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        </dl>
      </details>
      <details className="variants-text-detail"><summary>Captured MIDI content originals · {draft.capture.context.clips.length} clips</summary>
        <div aria-label="Captured variant MIDI pitch bend removal content">{draft.capture.context.clips.map((clip, index) => <MidiContentOriginals key={clip.original.clipId} clip={clip} position={index + 1} />)}</div>
      </details>
      <details className="variants-text-detail"><summary>Captured clip membership originals · {draft.capture.context.originals.clips.length} clips</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend removal clips">{draft.capture.context.originals.clips.map((clip, index) => <div key={clip.clipId}><dt>Clip {index + 1}</dt><dd>{clip.name}</dd><dd>{clip.clipId}</dd><dd>{clip.kind}</dd><dd>{clip.createdAt}</dd><dd>Revision {clip.revision}</dd><dd>Owner {clip.trackId}</dd><dd>Start {clip.startTick} ticks · Duration {clip.durationTicks} ticks</dd><dd>Asset {clip.assetId ?? 'None (MIDI)'}</dd><dd>Take {clip.takeLaneId ?? 'None'}</dd><dd>Incoming take links: {clip.referencingTakeLaneIds.join(', ') || 'None'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.originals.tracks.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend removal owners">{draft.capture.context.originals.tracks.map((track, index) => <div key={track.trackId}><dt>Track {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdBy}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Clip order: {track.clipIds.join(', ') || 'Empty'}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.originals.destination.trackOrder.length} tracks</summary>
        <dl className="variants-meter-scope" aria-label="Captured variant MIDI pitch bend removal track order">{draft.capture.context.originals.destination.trackOrder.map((track, index) => <div key={track.trackId}><dt>Position {index + 1}</dt><dd>{track.name}</dd><dd>{track.trackId}</dd><dd>{track.kind}</dd><dd>{track.createdAt}</dd><dd>Revision {track.revision}</dd></div>)}</dl>
      </details>
      {unavailable && <small role="status" aria-label="Captured MIDI pitch bend removal availability">{missingClip ? 'The captured MIDI clip is absent from this comparison. Cancel to choose another clip.' : missingPitchBend ? 'The captured pitch bend is absent from this comparison. Cancel to choose another pitch bend.' : 'This comparison cannot recapture the MIDI pitch bend and complete content. Compare again before removing it. Your originals are still here.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant MIDI pitch bend proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant MIDI pitch bend removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI pitch bend removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
