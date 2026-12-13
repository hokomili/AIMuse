import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantTrackCollapsedEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantTrackCollapsedEditDraft, variantTrackCollapsedEditDraftContext, variantTrackCollapsedEditRequest, type VariantTrackCollapsedEditDraftCapture, type VariantReview } from './variant-dialog-model';

type TrackCollapsedRequest = Extract<HumanVariantRequest, { action: 'edit-track-collapsed' }>;
interface Draft { capture: VariantTrackCollapsedEditDraftCapture; collapsed: boolean }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantTrackCollapsedEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track collapsed edit proposal draft" summary="Change a variant track collapse state"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TrackCollapsedRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [trackId, setTrackId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantTrackCollapsedEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => isHumanVariantTrackCollapsedEditEligible(originals, row)) : [];
  const choice = draft?.capture.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const fresh = useDraftCapture(captureVariantTrackCollapsedEditDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), noChange = Boolean(draft && draft.collapsed === draft.capture.track.collapsed);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.capture.track) !== JSON.stringify(fresh.track)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    const collapsed = draft?.collapsed ?? fresh.track.collapsed;
    setTrackId(fresh.track.id); setDraft({ capture: fresh, collapsed }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || noChange) return;
    if (changed) { setMessage('The recorded track, hierarchy/routing originals or comparison changed. Reload the complete originals before changing this saved collapse state.'); return; }
    let request: TrackCollapsedRequest;
    try { request = variantTrackCollapsedEditRequest(draft.capture, project, variant, draft.collapsed); }
    catch { setMessage('Compare this active variant again and reload its complete originals before changing the saved track collapse state.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant track collapse edit was not confirmed. Compare again before drafting another proposal.');
  };
  const parent = draft?.capture.track.parentId ? draft.capture.context.tracks[draft.capture.track.parentId] : undefined;
  const children = draft ? draft.capture.track.childTrackIds.map(id => draft.capture.context.tracks[id]) : [];
  return <>
    <small>Choose a recorded track and review its complete original, parent, children and hierarchy/routing records. This proposal changes only its saved collapse or expand flag. Track membership, order, music, routing and transport stay recorded. Compare again after saving; Undo restores the previous flag.</small>
    <label>Compared variant track for collapsed editing<select aria-label="Compared variant track for collapsed editing" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared track.' : available.supported ? 'Compared variant has no complete recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track collapsed edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track collapsed edit</button>}
      <small>Reload keeps the authored Boolean and recaptures the same track and complete originals. Cancel clears the choice.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track collapsed edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.capture.track.name}</dd><dd>{draft.capture.track.id}</dd><dd>{draft.capture.track.kind} · revision {draft.capture.track.revision}</dd></div>
        <div><dt>Parent</dt><dd>{parent?.name ?? 'Top level'}</dd><dd>{parent?.id ?? 'No recorded parent'}</dd></div>
        <div><dt>Children</dt><dd>{draft.capture.track.childTrackIds.length}</dd></div><div><dt>Recorded collapsed</dt><dd>{draft.capture.track.collapsed ? 'On' : 'Off'}</dd></div>
      </dl>
      <div aria-label="Chosen variant track collapsed edit originals">
        <RecordedOriginal row={draft.capture.track} label="Chosen recorded collapsed track" open />
        <RecordedOriginal row={parent ?? null} label="Chosen recorded collapsed track parent" />
        <RecordedOriginal row={children} label="Chosen recorded collapsed track children" />
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input ref={field} type="checkbox" aria-label="Variant track collapsed" checked={draft.collapsed} disabled={busy || unavailable} style={{ width: 'auto', justifySelf: 'start', margin: 0 }} onChange={event => { const collapsed = event.target.checked; setDraft(current => current ? { ...current, collapsed } : current); setMessage(''); }} />Collapsed</label>
      <small>Checked saves Collapsed; unchecked saves Expanded. An unchanged flag cannot submit.</small>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured track collapsed edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured hierarchy and routing originals</summary><div aria-label="Captured variant track collapsed edit content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured track collapsed edit availability">This comparison cannot recapture the chosen track and complete valid originals. Compare again, or Cancel to choose another track.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || noChange} onClick={() => { void save(); }}>Save captured variant track collapsed proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant track collapsed edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track collapsed edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
