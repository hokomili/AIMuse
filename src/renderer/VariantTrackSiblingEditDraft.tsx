import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantTrackSiblingEditEligible, type HumanVariantRequest, type HumanVariantTrackSiblingDirection } from '../common/human-variants';
import { captureVariantTrackSiblingEditDraft, variantTrackSiblingEditDraftContext, variantTrackSiblingEditRequest, type VariantTrackSiblingEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SiblingRequest = Extract<HumanVariantRequest, { action: 'move-track-sibling' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantTrackSiblingEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track sibling edit proposal draft" summary="Move a variant track Earlier or Later"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SiblingRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTrackSiblingEditDraftCapture>(), [trackId, setTrackId] = useState(''), [direction, setDirection] = useState<HumanVariantTrackSiblingDirection | ''>('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantTrackSiblingEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => isHumanVariantTrackSiblingEditEligible(originals, row, 'earlier') || isHumanVariantTrackSiblingEditEligible(originals, row, 'later')) : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const chosenTrack = originals?.tracks[choice];
  const directions = originals && chosenTrack ? (['earlier', 'later'] as const).filter(value => isHumanVariantTrackSiblingEditEligible(originals, chosenTrack, value)) : [];
  const chosenDirection = draft?.direction ?? (directions.some(value => value === direction) ? direction : '');
  const fresh = useMemo(() => { try { return choice && chosenDirection ? captureVariantTrackSiblingEditDraft(review, project, variant, choice, chosenDirection) : undefined; } catch { return undefined; } }, [review, project, variant, choice, chosenDirection]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || draft.direction !== fresh.direction
    || reviewChanged(draft, fresh)));
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setDirection(fresh.direction); setDraft(fresh); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setDirection(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, sibling order, hierarchy/routing originals or comparison changed. Reload the complete originals before moving this track within its siblings.'); return; }
    let request: SiblingRequest;
    try { request = variantTrackSiblingEditRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete track and hierarchy/routing originals before moving within its sibling order.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant sibling move was not confirmed. Compare again before drafting another proposal.');
  };
  const parent = draft?.track.parentId ? draft.context.tracks[draft.track.parentId] : undefined;
  const oldOrder = draft ? parent?.childTrackIds ?? draft.context.trackOrder : [], oldPosition = draft ? oldOrder.indexOf(draft.track.id) : -1;
  const nextPosition = oldPosition + (draft?.direction === 'earlier' ? -1 : 1), newOrder = [...oldOrder];
  if (draft && oldPosition >= 0 && nextPosition >= 0 && nextPosition < newOrder.length) { newOrder.splice(oldPosition, 1); newOrder.splice(nextPosition, 0, draft.track.id); }
  const oldSiblings = draft ? oldOrder.map(id => draft.context.tracks[id]) : [], newSiblings = draft ? newOrder.map(id => draft.context.tracks[id]) : [];
  return <>
    <small>Choose a recorded track and an available direction. Review its complete original, parent and full sibling records in the old and proposed order. This proposal moves one position within the same parent, retaining its subtree. Compare again after saving; Undo restores the previous order.</small>
    <label>Compared variant track for sibling editing<select aria-label="Compared variant track for sibling editing" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setDirection(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared track.' : available.supported ? 'Compared variant has no available sibling moves.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Variant sibling move direction<select aria-label="Variant sibling move direction" value={chosenDirection} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !directions.length} onChange={event => { const value = event.target.value; setDirection(value === 'earlier' || value === 'later' ? value : ''); setMessage(''); }}>
      <option value="">{directions.length ? 'Choose Earlier or Later explicitly.' : 'Choose a track with an available position.'}</option>
      {directions.map(value => <option key={value} value={value}>{value === 'earlier' ? 'Earlier · one sibling position' : 'Later · one sibling position'}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track sibling edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track sibling edit</button>}
      <small>Reload recaptures the same track and direction with complete originals. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track sibling edit draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Parent retained</dt><dd>{parent?.name ?? 'Top level'}</dd><dd>{parent?.id ?? 'Captured root order'}</dd></div>
        <div><dt>Direction</dt><dd>{draft.direction === 'earlier' ? 'Earlier' : 'Later'}</dd></div><div><dt>Original position</dt><dd>{oldPosition + 1} of {oldOrder.length}</dd></div><div><dt>Proposed position</dt><dd>{nextPosition + 1} of {oldOrder.length}</dd></div><div><dt>Children retained</dt><dd>{draft.track.childTrackIds.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant track sibling edit originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded sibling move track" open />
        <RecordedOriginal row={parent ?? null} label="Chosen recorded sibling move parent" />
        <RecordedOriginal row={oldSiblings} label="Recorded old sibling order" />
        <RecordedOriginal row={newSiblings} label="Proposed sibling order of recorded originals" />
      </div>
      <details className="variants-text-detail"><summary>Captured order identities</summary><RecordedOriginal row={oldOrder} label="Captured original sibling IDs" /><RecordedOriginal row={newOrder} label="Proposed sibling IDs" /></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured track sibling edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured hierarchy and routing originals</summary><div aria-label="Captured variant track sibling edit content">
        <RecordedOriginal row={draft.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured track sibling edit availability">This comparison cannot recapture the chosen track and an available position in complete valid sibling originals. Compare again, or Cancel to choose another direction.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant track sibling proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant track sibling edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track sibling edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
