import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantAudioCompPlaybackEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantAudioCompPlaybackEditDraft, variantAudioCompPlaybackEditDraftContext, variantAudioCompPlaybackEditRequest, type VariantAudioCompPlaybackEditDraftCapture, type VariantReview } from './variant-dialog-model';

type PlaybackRequest = Extract<HumanVariantRequest, { action: 'edit-audio-comp-playback' }>;
type PlaybackMode = 'comp' | 'legacy';
type PlaybackDraft = VariantAudioCompPlaybackEditDraftCapture & { mode: PlaybackMode };
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantAudioCompPlaybackEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant audio comp playback edit proposal draft" summary="Choose variant audio Comp or Legacy playback"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: PlaybackRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<PlaybackDraft>(), [trackId, setTrackId] = useState(''), [mode, setMode] = useState<PlaybackMode | ''>('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAudioCompPlaybackEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'audio') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const chosenMode = draft?.mode ?? mode;
  const fresh = useMemo(() => {
    try {
      if (!choice || !chosenMode) return undefined;
      const captured = captureVariantAudioCompPlaybackEditDraft(review, project, variant, choice);
      return isHumanVariantAudioCompPlaybackEditEligible(captured.context, captured.track, chosenMode === 'comp') ? { ...captured, mode: chosenMode } : undefined;
    } catch { return undefined; }
  }, [review, project, variant, choice, chosenMode]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || draft.mode !== fresh.mode
    || reviewChanged(draft, fresh)));
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setMode(fresh.mode); setDraft(fresh); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setMode(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, clips, takes, comp ranges or comparison changed. Reload the complete originals before choosing playback mode.'); return; }
    let request: PlaybackRequest;
    try { request = variantAudioCompPlaybackEditRequest(draft, project, variant, draft.mode === 'comp'); }
    catch { setMessage('Compare this active variant again and reload its complete audio track, clip, lane and comp originals before choosing a changed playback mode.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant audio comp mode was not confirmed. Compare again before drafting another proposal.');
  };
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const segments = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  return <>
    <small>Choose a recorded audio track and a different playback mode. Review the complete track, clips, takes and comp ranges. Comp follows validated non-overlapping ranges; gaps and empty comps silence assigned clips, while unlaned clips still play. Legacy restores ordinary take playback and retains the recorded comp ranges. Compare again after saving; Undo restores the previous mode.</small>
    <label>Compared variant audio track for comp playback<select aria-label="Compared variant audio track for comp playback" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setMode(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared audio track.' : available.supported ? 'Compared variant has no recorded audio tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <label>Variant audio comp playback mode<select aria-label="Variant audio comp playback mode" value={chosenMode} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice} onChange={event => { const value = event.target.value; setMode(value === 'comp' || value === 'legacy' ? value : ''); setMessage(''); }}>
      <option value="">Choose Comp or Legacy explicitly.</option><option value="comp">Comp · follow recorded ranges</option><option value="legacy">Legacy · ordinary take playback</option>
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant audio comp playback draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant audio comp playback</button>}
      <small>Reload recaptures the same audio track and mode with complete originals. A changed valid mode is required; enabling Comp validates the whole take structure. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant audio comp playback draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen audio track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>revision {draft.track.revision}</dd></div>
        <div><dt>Recorded playback mode</dt><dd>{draft.track.compPlaybackEnabled === true ? 'Comp' : 'Legacy'}</dd><dd>{draft.track.compPlaybackEnabled === undefined ? 'Saved mode absent' : draft.track.compPlaybackEnabled ? 'Saved true' : 'Saved false'}</dd></div>
        <div><dt>Proposed playback mode</dt><dd>{draft.mode === 'comp' ? 'Comp' : 'Legacy'}</dd></div><div><dt>Clips retained</dt><dd>{clips.length}</dd></div><div><dt>Takes retained</dt><dd>{lanes.length}</dd></div><div><dt>Comp ranges retained</dt><dd>{segments.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant audio comp playback originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded comp playback track" open />
        <RecordedOriginal row={clips} label="Recorded comp playback clips" />
        <RecordedOriginal row={lanes} label="Recorded comp playback take lanes" />
        <RecordedOriginal row={segments} label="Recorded comp playback ranges" />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured audio comp playback proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete comp playback originals</summary><div aria-label="Captured variant audio comp playback content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured audio comp playback availability">This comparison cannot recapture the chosen audio track and a changed valid mode from complete originals. Compare again, or Cancel to choose another track or mode.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant audio comp playback proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant audio comp playback draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Audio comp playback draft feedback" aria-live="polite">{message}</p>}
  </>;
}
