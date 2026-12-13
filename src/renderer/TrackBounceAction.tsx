import { tailValue } from './track-bounce-tail';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { HUMAN_ACTOR, ticksToSamples, type AIMuseProject, type Track, type TransportState } from '@aimuse/core';
import { TrackBounceRequestSchema, TrackBounceResponseSchema, type TrackBounceCapture } from '../common/track-bounce';
import type { TrackBounceSubject } from '@aimuse/core';
import { TrackBounceSubjectDetails } from './TrackBounceDetails';

type Observation = { projectId: string; projectCreatedAt: string; sourceId: string; sourceCreatedAt: string; mainJson: string; mainShape: string; source: Track; tailTicks: number };
type Review = { observation: Observation; capture: TrackBounceCapture; subject: TrackBounceSubject };
const shape = (value: unknown) => JSON.stringify(value, (_key, child) => child === undefined ? { unset: true } : child);
const eligibleTransport = (status: TransportState['status'] | undefined) => status === 'stopped' || status === 'paused';
async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function matchesReviewedSubject(subject: TrackBounceSubject, observation: Observation, captured: AIMuseProject, hashes: string[]): boolean {
  const source = observation.source, masters = Object.values(captured.tracks).filter(track => track.kind === 'master');
  const contentEnd = source.clipIds.reduce((end, id) => { const clip = captured.clips[id]; return clip ? Math.max(end, clip.startTick + clip.durationTicks) : Number.NaN; }, 0);
  const end = contentEnd + observation.tailTicks;
  return subject.owner.projectId === observation.projectId && subject.owner.createdAt === observation.projectCreatedAt
    && subject.owner.revision === captured.revision && subject.owner.name === captured.name
    && subject.source.id === source.id && subject.source.createdAt === source.createdAt && subject.source.createdBy === source.createdBy
    && subject.source.name === source.name && subject.source.kind === source.kind && subject.source.revision === source.revision
    && subject.actor.id === HUMAN_ACTOR.id && subject.actor.name === HUMAN_ACTOR.name
    && subject.mainSha256 === hashes[0] && subject.tempoSha256 === hashes[1] && subject.clipsSha256 === hashes[2]
    && Object.entries(subject.settings).every(([key, value]) => captured.settings[key as keyof typeof captured.settings] === value) && masters.length === 1 && subject.masterTrackId === masters[0].id
    && (source.routing.outputTrackId ?? masters[0].id) === masters[0].id
    && Number.isSafeInteger(contentEnd) && Number.isSafeInteger(end) && contentEnd > 0
    && subject.scope.contentEndTick === contentEnd && subject.scope.tailTicks === observation.tailTicks
    && subject.scope.endTick === end && subject.scope.frames === ticksToSamples(captured, end);
}
export function TrackBounceAction({ project, track, transportStatus, disabled }: {
  project: AIMuseProject; track: Track; transportStatus?: TransportState['status']; disabled: boolean;
}) {
  const [tail, setTail] = useState(''), [review, setReview] = useState<Review | undefined>(undefined);
  const [state, setState] = useState<{ pending: boolean; attempted: boolean; message: string; jobId?: string }>({ pending: false, attempted: false, message: '' });
  const mounted = useRef(true), pending = useRef<object | undefined>(undefined), attempted = useRef(false);
  const latest = useRef({ project, track, transportStatus, disabled, tail });
  useLayoutEffect(() => { latest.current = { project, track, transportStatus, disabled, tail }; }, [project, track, transportStatus, disabled, tail]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; pending.current = undefined; }; }, []);
  const sameIdentity = (observation: Observation, value = latest.current) => {
    return value.project.id === observation.projectId && value.project.createdAt === observation.projectCreatedAt
      && value.track.id === observation.sourceId && value.track.createdAt === observation.sourceCreatedAt;
  };
  const current = (observation: Observation, value = latest.current) => {
    return sameIdentity(observation, value) && !value.disabled && eligibleTransport(value.transportStatus)
      && tailValue(value.tail) === observation.tailTicks && JSON.stringify(value.project) === observation.mainJson
      && shape(value.project) === observation.mainShape && shape(value.track) === shape(observation.source);
  };
  const observe = (): Observation | undefined => {
    const value = latest.current, tailTicks = tailValue(value.tail);
    if (tailTicks === undefined || !eligibleTransport(value.transportStatus) || value.disabled) return undefined;
    return { projectId: value.project.id, projectCreatedAt: value.project.createdAt, sourceId: value.track.id, sourceCreatedAt: value.track.createdAt,
      mainJson: JSON.stringify(value.project), mainShape: shape(value.project), source: structuredClone(value.track), tailTicks };
  };
  const reviewCurrent = async () => {
    if (!mounted.current || pending.current) return;
    const observation = observe(); if (!observation) return;
    const requestOwner = {}; pending.current = requestOwner; attempted.current = false; setReview(undefined);
    setState({ pending: true, attempted: false, message: 'Reviewing the selected source and explicit cutoff…' });
    const owns = () => mounted.current && pending.current === requestOwner && sameIdentity(observation);
    try {
      // Capture the complete Main/source before hashing or the service await.
      const captured = JSON.parse(observation.mainJson) as AIMuseProject;
      const hashes = await Promise.all([sha256(observation.mainJson), sha256(JSON.stringify({ order: captured.tempoOrder, events: captured.tempoEvents })), sha256(JSON.stringify(observation.source.clipIds.map(id => captured.clips[id])))]);
      const expectedMainSha256 = hashes[0];
      if (!owns()) return;
      if (!current(observation)) { setState({ pending: false, attempted: false, message: 'Main, the source, tail or transport changed. Review the current track again.' }); return; }
      const request = TrackBounceRequestSchema.parse({ action: 'review', expectedProject: { projectId: observation.projectId, createdAt: observation.projectCreatedAt, revision: captured.revision },
        expectedMainSha256, expectedTrack: observation.source, tailTicks: observation.tailTicks });
      const raw = await window.aimuse.manageTrackBounce(request);
      if (!owns()) return;
      if (!current(observation)) { setState({ pending: false, attempted: false, message: 'Main, the source, tail or transport changed during review. Review the current track again.' }); return; }
      const response = TrackBounceResponseSchema.safeParse(raw);
      if (!response.success || response.data.kind === 'job') { setState({ pending: false, attempted: false, message: 'The review was not confirmed. Check Jobs before a new deliberate review.' }); return; }
      if (response.data.kind === 'refused') { setState({ pending: false, attempted: false, message: response.data.message }); return; }
      if (!matchesReviewedSubject(response.data.subject, observation, captured, hashes)) { setState({ pending: false, attempted: false, message: 'The returned review did not match the captured source, settings or cutoff. Review the current track again.' }); return; }
      setReview({ observation, capture: response.data.capture, subject: response.data.subject });
      setState({ pending: false, attempted: false, message: 'Review ready. Check the source, tail and final cutoff before bouncing.' });
    } catch {
      if (owns()) setState({ pending: false, attempted: false, message: 'The review was not confirmed. Check Jobs before a new deliberate review.' });
    } finally { if (pending.current === requestOwner) pending.current = undefined; }
  };
  const bounce = async () => {
    if (!mounted.current || pending.current || attempted.current || !review || !current(review.observation)) return;
    const observation = review.observation, requestOwner = {};
    const request = TrackBounceRequestSchema.safeParse({ action: 'bounce', expectedProject: { projectId: observation.projectId, createdAt: observation.projectCreatedAt, revision: review.subject.owner.revision },
      expectedMainSha256: review.subject.mainSha256, expectedTrack: observation.source, tailTicks: observation.tailTicks, expectedCapture: review.capture });
    if (!request.success) { setState({ pending: false, attempted: false, message: 'This review is unavailable. Review the current source again.' }); return; }
    pending.current = requestOwner; attempted.current = true;
    setState({ pending: true, attempted: true, message: 'Requesting the reviewed track bounce…' });
    const owns = () => mounted.current && pending.current === requestOwner && sameIdentity(observation);
    try {
      const raw = await window.aimuse.manageTrackBounce(request.data);
      if (!owns()) return;
      const response = TrackBounceResponseSchema.safeParse(raw);
      if (!response.success || response.data.kind === 'ready') { setState({ pending: false, attempted: true, message: 'The bounce request was not confirmed. Check Main and Jobs before a new deliberate review and attempt.' }); return; }
      if (response.data.kind === 'job') {
        setState({ pending: false, attempted: true, jobId: response.data.jobId, message: 'Bounce job accepted. Check Jobs for output and installation effects. Acceptance does not confirm installation; no playback was started.' });
      } else setState({ pending: false, attempted: true, message: response.data.message + ' Check Main and Jobs before reviewing again for a new deliberate attempt.' });
    } catch {
      if (owns()) setState({ pending: false, attempted: true, message: 'The bounce request was not confirmed. Check Main and Jobs before a new deliberate review and attempt.' });
    } finally { if (pending.current === requestOwner) pending.current = undefined; }
  };
  const validTail = tailValue(tail) !== undefined, transportReady = eligibleTransport(transportStatus);
  const reviewedCurrent = Boolean(review && current(review.observation, { project, track, transportStatus, disabled, tail }));
  const keyGuard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); }
  };
  return <section className="track-bounce-action" aria-label="Selected track bounce" aria-busy={state.pending}>
    <h3>Bounce to a new audio track</h3>
    <p className="track-bounce-literal">Selected source: <strong>{track.name}</strong></p>
    <p>Creates a managed WAV/job, then adds one neutral audio track and clip immediately after this source and mutes the original in one undoable action. The master keeps processing the new track once. Rendering starts no playback.</p>
    <p>The original stays editable while muted; changes do not update the bake. Explicitly unmuting it can play both tracks. This is fixed audio with normal audio-clip behavior after later tempo edits.</p>
    <p>Requires a stopped/paused stereo project, one top-level unmuted/unarmed/unfrozen source with monitor off, direct master output and no solos, incoming routes, source sends/sidechains or take/comp relationships. Review reports other source restrictions.</p>
    <label className="track-bounce-tail"><span>Tail ticks (enter 0 for no extra tail)</span><input type="text" inputMode="numeric" maxLength={32} aria-label="Bounce tail ticks"
      value={tail} disabled={state.pending || disabled} onChange={event => { if (pending.current) return; setTail(event.target.value); setReview(undefined); attempted.current = false; setState({ pending: false, attempted: false, message: '' }); }} /></label>
    {!validTail && <p role="note">Enter a whole nonnegative number of tail ticks, including 0. Tick 0 is always the start; selection and loop ranges are ignored.</p>}
    {!transportReady && <p role="note">Stop or pause transport before reviewing or installing a bounce. Transport is never stopped automatically.</p>}
    <button type="button" disabled={state.pending || disabled || !validTail || !transportReady} onKeyDown={keyGuard}
      onClick={event => { if (event.detail <= 1) void reviewCurrent(); }}>Review track bounce</button>
    {review && <div aria-label="Reviewed track bounce">
      <TrackBounceSubjectDetails subject={review.subject} />
      <p>One Undo reverses the whole installation and keeps its WAV. Redo verifies and reuses the same WAV/identities without rerendering. Concurrent Main or source/media changes can leave output uninstalled.</p>
      {!reviewedCurrent && <p role="note">This review is no longer current. Review the current source again before another attempt.</p>}
      <button type="button" disabled={disabled || state.pending || state.attempted || !reviewedCurrent} onKeyDown={keyGuard}
        onClick={event => { if (event.detail <= 1) void bounce(); }}>Bounce to new audio track and mute original</button>
    </div>}
    <p role="status" aria-label="Track bounce request" aria-live="polite" className="track-bounce-literal">{state.message}</p>
    {state.jobId && <p className="track-bounce-literal">Accepted job: <code>{state.jobId}</code></p>}
  </section>;
}
