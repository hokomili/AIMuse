import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantClipTakeLaneAssignmentDraft, variantClipTakeLaneAssignmentDraftContext, variantClipTakeLaneAssignmentRequest, type VariantClipTakeLaneAssignmentDraftCapture, type VariantReview } from './variant-dialog-model';

type AssignmentRequest = Extract<HumanVariantRequest, { action: 'assign-clip-take-lane' }>;
const UNLANED_CHOICE = JSON.stringify(['unlaned']);
const laneChoice = (id: string) => JSON.stringify(['lane', id]);
function choiceLane(value: string): string | null | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    if (parsed.length === 1 && parsed[0] === 'unlaned') return null;
    if (parsed.length === 2 && parsed[0] === 'lane' && typeof parsed[1] === 'string') return parsed[1];
    return undefined;
  } catch { return undefined; }
}
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantClipTakeLaneAssignmentDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant clip take assignment proposal draft" summary="Assign a variant clip to a take lane or unlaned"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: AssignmentRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantClipTakeLaneAssignmentDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState(''), [takeChoice, setTakeChoice] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantClipTakeLaneAssignmentDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'audio' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const owner = tracks.find(row => row.id === choice);
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && (owner?.kind === 'audio' ? row.kind === 'audio' : row.kind === 'midi')) : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const lanes = originals ? Object.values(originals.takeLanes).filter(row => row.trackId === choice).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const chosenTake = draft ? draft.lane ? laneChoice(draft.lane.id) : UNLANED_CHOICE : takeChoice;
  const fresh = useMemo(() => {
    try {
      const id = choiceLane(chosenTake);
      return choice && clipChoice && id !== undefined ? captureVariantClipTakeLaneAssignmentDraft(review, project, variant, choice, clipChoice, id) : undefined;
    } catch { return undefined; }
  }, [review, project, variant, choice, clipChoice, chosenTake]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || reviewChanged(draft, fresh)));
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setTakeChoice(fresh.lane ? laneChoice(fresh.lane.id) : UNLANED_CHOICE); setDraft(fresh); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setTakeChoice(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, clips, takes, comp ranges or comparison changed. Reload the complete originals before assigning the clip take.'); return; }
    let request: AssignmentRequest;
    try { request = variantClipTakeLaneAssignmentRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete track and take originals before assigning a changed clip binding.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant clip take assignment was not confirmed. Compare again before drafting another proposal.');
  };
  const oldLanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const segments = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const binding = draft ? { clipId: draft.clip.id, recordedLaneId: draft.clip.takeLaneId ?? null, proposedLaneId: draft.lane?.id ?? null } : undefined;
  const memberships = draft ? oldLanes.map(row => ({ laneId: row.id, recordedClipIds: [...row.clipIds], proposedClipIds: row.id === draft.lane?.id ? [...row.clipIds, draft.clip.id] : row.clipIds.filter(id => id !== draft.clip.id) })) : [];
  return <>
    <small>Choose a recorded audio or instrument track, its compatible clip, and a recorded lane or explicit Unlaned. Review complete originals and the proposed binding and memberships. Clip content, recorded active flags, Comp mode and ranges stay as shown. Compare again after saving; Undo restores the previous binding and memberships.</small>
    <label>Compared variant track for clip take assignment<select aria-label="Compared variant track for clip take assignment" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setTakeChoice(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared audio or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant clip for take assignment<select aria-label="Compared variant clip for take assignment" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setTakeChoice(''); setMessage(''); }}>
      <option value="">{trackClips.length ? 'Choose a recorded compatible clip.' : 'This track has no compatible recorded clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Variant clip take lane or Unlaned<select aria-label="Variant clip take lane or Unlaned" value={chosenTake} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !clipChoice} onChange={event => { setTakeChoice(event.target.value); setMessage(''); }}>
      <option value="">Choose a recorded lane or Unlaned explicitly.</option><option value={UNLANED_CHOICE}>Unlaned · clear clip binding</option>
      {lanes.map(row => <option key={row.id} value={laneChoice(row.id)}>{row.name} · {row.id}{row.clipIds.length ? '' : ' · empty'}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant clip take assignment draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant clip take assignment</button>}
      <small>Reload recaptures the same track, clip and destination with complete originals. The clip binding must change. Cancel clears all choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant clip take assignment draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>{draft.clip.kind} · revision {draft.clip.revision}</dd></div><div><dt>Recorded clip lane</dt><dd>{draft.clip.takeLaneId ?? 'Unlaned'}</dd></div><div><dt>Proposed clip lane</dt><dd>{draft.lane?.name ?? 'Unlaned'}</dd><dd>{draft.lane?.id ?? 'No lane binding'}</dd></div>
        <div><dt>Recorded active lanes retained</dt><dd>{oldLanes.filter(row => row.active).length}</dd></div><div><dt>Lanes retained</dt><dd>{oldLanes.length}</dd></div><div><dt>Clips retained</dt><dd>{clips.length}</dd></div><div><dt>Comp ranges retained</dt><dd>{segments.length}</dd></div><div><dt>Saved Comp mode retained</dt><dd>{draft.track.compPlaybackEnabled === true ? 'Comp' : 'Legacy'}</dd></div>
      </dl>
      <div aria-label="Chosen variant clip take assignment originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded clip take track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded clip for take assignment" />
        <RecordedOriginal row={draft.lane} label="Chosen recorded clip take lane or Unlaned" />
        <RecordedOriginal row={oldLanes} label="Recorded clip take lane set" />
        <RecordedOriginal row={clips} label="Recorded clip take track clips" />
        <RecordedOriginal row={segments} label="Recorded clip take comp ranges" />
      </div>
      <details className="variants-text-detail"><summary>Proposed clip binding and memberships</summary><div aria-label="Captured clip take assignment preview">
        <RecordedOriginal row={binding} label="Recorded and proposed clip lane binding" /><RecordedOriginal row={memberships} label="Recorded and proposed take clip memberships" />
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured clip take assignment proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete clip take assignment originals</summary><div aria-label="Captured variant clip take assignment content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured clip take assignment availability">This comparison cannot recapture the chosen track, compatible clip and changed reciprocal lane or Unlaned binding from complete originals. Compare again, or Cancel to choose another binding.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant clip take assignment proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant clip take assignment draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Clip take assignment draft feedback" aria-live="polite">{message}</p>}
  </>;
}
