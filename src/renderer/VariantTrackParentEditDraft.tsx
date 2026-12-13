import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantTrackParentEditEligible, type HumanVariantRequest, type HumanVariantSendEndpoint } from '../common/human-variants';
import { captureVariantTrackParentEditDraft, variantTrackParentEditDraftContext, variantTrackParentEditRequest, type VariantTrackParentEditDraftCapture, type VariantReview } from './variant-dialog-model';

type ParentRequest = Extract<HumanVariantRequest, { action: 'move-track-parent' }>;
function parentValue(parent: HumanVariantSendEndpoint | null) { return JSON.stringify(parent ? ['folder', parent.id] : ['top-level']); }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantTrackParentEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track parent edit proposal draft" summary="Move a variant track to another parent"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ParentRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTrackParentEditDraftCapture>(), [trackId, setTrackId] = useState(''), [parentChoice, setParentChoice] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantTrackParentEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind !== 'master') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const chosenTrack = originals?.tracks[choice];
  const parents = originals && chosenTrack ? [
    ...(isHumanVariantTrackParentEditEligible(originals, chosenTrack, null) ? [{ value: parentValue(null), parent: null, label: 'Top level · append to captured root order' }] : []),
    ...Object.values(originals.tracks).filter(row => isHumanVariantTrackParentEditEligible(originals, chosenTrack, row)).map(row => ({ value: parentValue(row), parent: row, label: row.name + ' · ' + row.id })),
  ] : [];
  const destinationChoice = draft ? parentValue(draft.parent) : parents.some(row => row.value === parentChoice) ? parentChoice : '';
  const selectedParent = parents.find(row => row.value === destinationChoice);
  const selectedParentId = selectedParent ? selectedParent.parent?.id ?? null : undefined;
  const fresh = useMemo(() => { try { return choice && selectedParentId !== undefined ? captureVariantTrackParentEditDraft(review, project, variant, choice, selectedParentId) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedParentId]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track)
    || JSON.stringify(draft.parent) !== JSON.stringify(fresh.parent) || reviewChanged(draft, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setTrackId(fresh.track.id); setParentChoice(parentValue(fresh.parent)); setDraft(fresh); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setParentChoice(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, parent destination, hierarchy/routing originals or comparison changed. Reload the complete originals before moving this track.'); return; }
    let request: ParentRequest;
    try { request = variantTrackParentEditRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete track, parent destination and hierarchy/routing originals before moving it.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant parent move was not confirmed. Compare again before drafting another proposal.');
  };
  const oldParent = draft?.track.parentId ? draft.context.tracks[draft.track.parentId] : undefined;
  const children = draft ? draft.track.childTrackIds.map(id => draft.context.tracks[id]) : [];
  const destinationOrder = draft ? draft.parent?.childTrackIds ?? draft.context.trackOrder : [];
  return <>
    <small>Choose a recorded track and a different folder or Top level. Review its complete original, old parent, destination and children. This proposal appends the track with its subtree to the captured destination order. Compare again after saving; Undo restores its previous membership and order.</small>
    <label>Compared variant track for parent editing<select aria-label="Compared variant track for parent editing" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setParentChoice(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared track.' : available.supported ? 'Compared variant has no movable recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant parent destination<select aria-label="Compared variant parent destination" value={destinationChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !parents.length} onChange={event => { setParentChoice(event.target.value); setMessage(''); }}>
      <option value="">{parents.length ? 'Choose another folder or explicit Top level.' : choice ? 'No different eligible parent is recorded.' : 'Choose a compared track first.'}</option>
      {parents.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track parent edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track parent edit</button>}
      <small>Reload recaptures the same track and destination with complete originals. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track parent edit draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div>
        <div><dt>Old parent</dt><dd>{oldParent?.name ?? 'Top level'}</dd><dd>{oldParent?.id ?? 'No recorded parent'}</dd></div>
        <div><dt>Destination</dt><dd>{draft.parent?.name ?? 'Top level'}</dd><dd>{draft.parent?.id ?? 'Explicit captured root order'}</dd></div>
        <div><dt>Append index</dt><dd>{destinationOrder.length}</dd></div><div><dt>Children retained</dt><dd>{draft.track.childTrackIds.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant track parent edit originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded parent move track" open />
        <RecordedOriginal row={oldParent ?? null} label="Chosen recorded parent move old parent" />
        <RecordedOriginal row={draft.parent} label="Chosen recorded parent move destination" />
        <RecordedOriginal row={children} label="Chosen recorded parent move children" />
      </div>
      <details className="variants-text-detail"><summary>Captured destination order</summary><RecordedOriginal row={destinationOrder} label="Captured parent move destination order" /></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured track parent edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured hierarchy and routing originals</summary><div aria-label="Captured variant track parent edit content">
        <RecordedOriginal row={draft.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured track parent edit availability">This comparison cannot recapture the chosen track and a different eligible parent with complete valid originals. Compare again, or Cancel to choose another destination.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant track parent proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant track parent edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track parent edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
