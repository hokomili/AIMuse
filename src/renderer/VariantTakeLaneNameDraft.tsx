import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneNameDraft, variantTakeLaneNameDraftOptions, variantTakeLaneNameEditRequest, validVariantName, type VariantTakeLaneNameDraftCapture, type VariantReview } from './variant-dialog-model';

type TakeLaneNameRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-name' }>;
interface Draft { capture: VariantTakeLaneNameDraftCapture; text: string }

export function VariantTakeLaneNameDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant take lane name proposal draft" summary="Edit variant take lane name"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TakeLaneNameRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { lanes: variantTakeLaneNameDraftOptions(review, project, variant), supported: true }; }
    catch { return { lanes: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantTakeLaneNames ?? available.lanes;
  const choice = draft?.capture.expectedTakeLane.takeLaneId ?? (available.lanes.some(lane => lane.takeLaneId === selectedId) ? selectedId : available.lanes[0]?.takeLaneId ?? '');
  const fresh = useDraftCapture(captureVariantTakeLaneNameDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedTakeLane.takeLaneId); setDraft({ capture: fresh, text: draft?.text ?? fresh.lane.name }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validVariantName(draft.text) || draft.text === draft.capture.lane.name || draft.text.trim() === draft.capture.lane.name) return;
    let request: TakeLaneNameRequest;
    try { request = variantTakeLaneNameEditRequest(draft.capture, project, variant, draft.text); }
    catch { setMessage('Compare this active variant again and reload the compared take lane before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Rename this take lane in the variant proposal. Rename keeps the active state and clip membership. Undo restores the prior proposal.</small>
    <label>Compared variant take lane to rename<select aria-label="Compared variant take lane to rename" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no lane-name choices.' : 'Compare to obtain complete variant take lane names.'}</option>}
      {options.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.name} · {lane.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant take lane name draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant take lane name</button>}
      <small>Reload updates the captured take lane values and keeps your name draft. Cancel to choose another take lane. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant take lane name draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared take lane name and identifier</dt><dd>{draft.capture.lane.name}</dd><dd>{draft.capture.expectedTakeLane.takeLaneId}</dd></div>
        <div><dt>Creation</dt><dd>{draft.capture.expectedTakeLane.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.capture.expectedTakeLane.revision}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.lane.trackId}</dd></div>
        <div><dt>Active lane</dt><dd>{draft.capture.lane.active ? 'On' : 'Off'}</dd></div>
        <div><dt>Compared clip membership</dt><dd>{draft.capture.lane.clipIds.length} clips</dd><dd>{draft.capture.lane.clipIds.length ? draft.capture.lane.clipIds.join(', ') : 'No clips'}</dd></div>
      </dl>
      <label>Variant take lane name<textarea ref={field} aria-label="Variant take lane name draft text" maxLength={200} value={draft.text} disabled={busy} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
      <small aria-label="Variant take lane name draft character count">{draft.text.length} / 200</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validVariantName(draft.text) || draft.text === draft.capture.lane.name || draft.text.trim() === draft.capture.lane.name} onClick={() => { void save(); }}>Save variant take lane name proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant take lane name draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Take lane name draft feedback" aria-live="polite">{message}</p>}
  </>;
}
