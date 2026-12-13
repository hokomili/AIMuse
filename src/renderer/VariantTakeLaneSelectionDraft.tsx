import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneSelectionDraft, variantTakeLaneSelectionDraftContext, variantTakeLaneSelectionRequest, type VariantTakeLaneSelectionDraftCapture, type VariantReview } from './variant-dialog-model';

type SelectionRequest = Extract<HumanVariantRequest, { action: 'select-take-lane' }>;
const NONE_CHOICE = JSON.stringify(['none']);
const laneChoice = (id: string) => JSON.stringify(['lane', id]);
function choiceLane(value: string): string | null | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    if (parsed.length === 1 && parsed[0] === 'none') return null;
    if (parsed.length === 2 && parsed[0] === 'lane' && typeof parsed[1] === 'string') return parsed[1];
    return undefined;
  } catch { return undefined; }
}
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantTakeLaneSelectionDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant active take selection proposal draft" summary="Select a variant active take or None"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SelectionRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTakeLaneSelectionDraftCapture>(), [trackId, setTrackId] = useState(''), [takeChoice, setTakeChoice] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantTakeLaneSelectionDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'audio' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const lanes = originals ? Object.values(originals.takeLanes).filter(row => row.trackId === choice).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const chosenTake = draft ? draft.lane ? laneChoice(draft.lane.id) : NONE_CHOICE : takeChoice;
  const fresh = useMemo(() => {
    try {
      const id = choiceLane(chosenTake);
      return choice && id !== undefined ? captureVariantTakeLaneSelectionDraft(review, project, variant, choice, id) : undefined;
    } catch { return undefined; }
  }, [review, project, variant, choice, chosenTake]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || reviewChanged(draft, fresh)));
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setTakeChoice(fresh.lane ? laneChoice(fresh.lane.id) : NONE_CHOICE); setDraft(fresh); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setTakeChoice(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, clips, takes, comp ranges or comparison changed. Reload the complete originals before selecting the active take.'); return; }
    let request: SelectionRequest;
    try { request = variantTakeLaneSelectionRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete track and take originals before selecting a changed active lane.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant active take selection was not confirmed. Compare again before drafting another proposal.');
  };
  const oldLanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const segments = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const oldActiveIds = oldLanes.filter(row => row.active).map(row => row.id), newActiveIds = draft?.lane ? [draft.lane.id] : [];
  const proposedFlags = oldLanes.map(row => ({ laneId: row.id, recordedActive: row.active, proposedActive: row.id === draft?.lane?.id }));
  return <>
    <small>Choose a recorded audio or instrument track and one recorded take, or explicit None. Review the full originals and proposed active flags. One selected lane becomes active and the other lanes become inactive. None clears active lanes; unlaned clips remain. Comp playback keeps using its saved ranges and retains these active flags. Compare again after saving; Undo restores the previous flags.</small>
    <label>Compared variant track for active take selection<select aria-label="Compared variant track for active take selection" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setTakeChoice(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared audio or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Variant active take lane or None<select aria-label="Variant active take lane or None" value={chosenTake} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice} onChange={event => { setTakeChoice(event.target.value); setMessage(''); }}>
      <option value="">Choose a recorded lane or None explicitly.</option><option value={NONE_CHOICE}>None · clear active lanes</option>
      {lanes.map(row => <option key={row.id} value={laneChoice(row.id)}>{row.name} · {row.id}{row.clipIds.length ? '' : ' · empty'}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant active take selection draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant active take selection</button>}
      <small>Reload recaptures the same track and lane or None with complete originals. The active set must change. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant active take selection draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen active take</dt><dd>{draft.lane?.name ?? 'None'}</dd><dd>{draft.lane?.id ?? 'No active lane'}</dd></div>
        <div><dt>Recorded active lanes</dt><dd>{oldActiveIds.length}</dd></div><div><dt>Proposed active lanes</dt><dd>{newActiveIds.length}</dd></div><div><dt>Lanes retained</dt><dd>{oldLanes.length}</dd></div><div><dt>Clips retained</dt><dd>{clips.length}</dd></div><div><dt>Comp ranges retained</dt><dd>{segments.length}</dd></div><div><dt>Saved Comp mode retained</dt><dd>{draft.track.compPlaybackEnabled === true ? 'Comp' : 'Legacy'}</dd></div>
      </dl>
      <div aria-label="Chosen variant active take selection originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded active take track" open />
        <RecordedOriginal row={draft.lane} label="Chosen recorded active take lane or None" />
        <RecordedOriginal row={oldLanes} label="Recorded active take lane set" />
        <RecordedOriginal row={clips} label="Recorded active take clips" />
        <RecordedOriginal row={segments} label="Recorded active take comp ranges" />
      </div>
      <details className="variants-text-detail"><summary>Proposed active flags</summary><div aria-label="Captured active take selection preview">
        <RecordedOriginal row={oldActiveIds} label="Recorded active take IDs" /><RecordedOriginal row={newActiveIds} label="Proposed active take IDs" /><RecordedOriginal row={proposedFlags} label="Recorded and proposed take active flags" />
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured active take selection proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete take selection originals</summary><div aria-label="Captured variant active take selection content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured active take selection availability">This comparison cannot recapture the chosen track and a changed valid active take or None from complete originals. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant active take selection proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant active take selection draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Active take selection draft feedback" aria-live="polite">{message}</p>}
  </>;
}
