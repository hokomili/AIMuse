import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiClipMidpointSplitDraft, variantMidiClipMidpointSplitDraftContext, variantMidiClipMidpointSplitRequest, type VariantMidiClipMidpointSplitDraftCapture, type VariantReview } from './variant-dialog-model';

type SplitRequest = Extract<HumanVariantRequest, { action: 'split-midi-clip-midpoint' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantMidiClipMidpointSplitDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI midpoint split proposal draft" summary="Split a variant MIDI clip at its midpoint"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SplitRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantMidiClipMidpointSplitDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) saveButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantMidiClipMidpointSplitDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const fresh = useMemo(() => { try { return choice && clipChoice ? captureVariantMidiClipMidpointSplitDraft(review, project, variant, choice, clipChoice) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || reviewChanged(draft, fresh)));
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setDraft(fresh); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, MIDI clip, take memberships, comp ranges or comparison changed. Reload the complete originals before splitting.'); return; }
    let request: SplitRequest;
    try { request = variantMidiClipMidpointSplitRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete MIDI clip and track originals before splitting at the midpoint.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI midpoint split was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const preview = draft ? { clipId: draft.clip.id, splitTick: draft.clip.startTick + Math.floor(draft.clip.durationTicks / 2), leftDurationTicks: Math.floor(draft.clip.durationTicks / 2), rightDurationTicks: draft.clip.durationTicks - Math.floor(draft.clip.durationTicks / 2), rightClipName: draft.clip.name + ' (right)' } : undefined;
  return <>
    <small>Choose a recorded MIDI or instrument track and one compatible MIDI clip. Review its complete originals and the exact midpoint. Saving creates two clips: crossing notes restart in the right clip, and preceding controller and pitch-bend state carries to its beginning. Synth phase may restart. The original clip and memberships return with Undo. Audio splitting is a separate action.</small>
    <label>Compared variant track for MIDI midpoint split<select aria-label="Compared variant track for MIDI midpoint split" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setMessage(''); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for midpoint split<select aria-label="Compared variant MIDI clip for midpoint split" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setMessage(''); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI midpoint split draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI midpoint split</button>}
      <small>Reload recaptures the same track and clip. Looping, unsafe timing, cuts through fades, invalid memberships or an overlong automatic right name withhold the proposal. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI midpoint split draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Derived split tick</dt><dd>{preview?.splitTick}</dd></div><div><dt>Left ticks</dt><dd>{preview?.leftDurationTicks}</dd></div><div><dt>Right ticks</dt><dd>{preview?.rightDurationTicks}</dd></div><div><dt>Automatic right name</dt><dd>{preview?.rightClipName}</dd></div>
        <div><dt>Notes recorded</dt><dd>{Object.keys(draft.clip.notes).length}</dd></div><div><dt>Controls recorded</dt><dd>{Object.keys(draft.clip.controls).length}</dd></div><div><dt>Pitch bends recorded</dt><dd>{Object.keys(draft.clip.pitchBends).length}</dd></div><div><dt>Take lanes retained</dt><dd>{lanes.length}</dd></div><div><dt>Comp ranges retained</dt><dd>{ranges.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant MIDI midpoint split originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI split track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI split clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI split take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI split lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI split track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI split comp ranges" />
      </div>
      <details className="variants-text-detail"><summary>Proposed midpoint and automatic name</summary><div aria-label="Captured MIDI midpoint split preview">
        <RecordedOriginal row={preview} label="Derived MIDI midpoint split timing and name" />
        <small>New right-clip and crossing-note identities are assigned when saved. These derived timing and name values do not replace the full recorded originals.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI midpoint split proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI midpoint split originals</summary><div aria-label="Captured variant MIDI midpoint split content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI midpoint split availability">This comparison cannot recapture the chosen compatible MIDI clip with valid midpoint, naming and memberships. Compare again, or Cancel to choose another clip.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant MIDI midpoint split proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI midpoint split draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI midpoint split draft feedback" aria-live="polite">{message}</p>}
  </>;
}
