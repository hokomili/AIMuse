import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneActiveDraft, variantTakeLaneActiveDraftOptions, variantTakeLaneActiveEditRequest, type VariantTakeLaneActiveDraftCapture, type VariantReview } from './variant-dialog-model';

type TakeLaneActiveRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-active' }>;
interface Draft { capture: VariantTakeLaneActiveDraftCapture; value: boolean }

export function VariantTakeLaneActiveDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant take lane active state proposal draft" summary="Edit variant take lane active state"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TakeLaneActiveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { lanes: variantTakeLaneActiveDraftOptions(review, project, variant), supported: true }; }
    catch { return { lanes: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantTakeLaneNames ?? available.lanes;
  const choice = draft?.capture.expectedTakeLane.takeLaneId ?? (available.lanes.some(lane => lane.takeLaneId === selectedId) ? selectedId : available.lanes[0]?.takeLaneId ?? '');
  const fresh = useDraftCapture(captureVariantTakeLaneActiveDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedTakeLane.takeLaneId); setDraft({ capture: fresh, value: draft?.value ?? fresh.lane.active }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || draft.value === draft.capture.lane.active) return;
    let request: TakeLaneActiveRequest;
    try { request = variantTakeLaneActiveEditRequest(draft.capture, project, variant, draft.value); }
    catch { setMessage('Compare this active variant again and reload the compared take lane before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose whether this take lane is active in the variant proposal. Other lanes keep their current active states. Undo restores the prior proposal.</small>
    <label>Compared variant take lane to set active state<select aria-label="Compared variant take lane to set active state" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no lane-active choices.' : 'Compare to obtain complete variant take lanes.'}</option>}
      {options.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.name} · {lane.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant take lane active state draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant take lane active state</button>}
      <small>Reload updates the captured take lane values and keeps your active state draft. Cancel to choose another take lane. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant take lane active state draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared take lane name and identifier</dt><dd>{draft.capture.lane.name}</dd><dd>{draft.capture.expectedTakeLane.takeLaneId}</dd></div>
        <div><dt>Creation</dt><dd>{draft.capture.expectedTakeLane.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.capture.expectedTakeLane.revision}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.lane.trackId}</dd></div>
        <div><dt>Compared active state</dt><dd aria-label="Compared variant take lane original active state">{draft.capture.lane.active ? 'Active' : 'Inactive'}</dd></div>
        <div><dt>Compared clip membership</dt><dd>{draft.capture.lane.clipIds.length} clips</dd><dd>{draft.capture.lane.clipIds.length ? draft.capture.lane.clipIds.join(', ') : 'No clips'}</dd></div>
      </dl>
      <label>Variant take lane active state<select ref={field} aria-label="Variant take lane active state draft value" value={draft.value ? 'active' : 'inactive'} disabled={busy} onChange={event => { const value = event.target.value; if (value === 'active' || value === 'inactive') setDraft({ ...draft, value: value === 'active' }); }}>
        <option value="inactive">Inactive</option><option value="active">Active</option>
      </select></label>
      <small>Save becomes available when the choice differs from the compared active state. Clip membership stays the same.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || draft.value === draft.capture.lane.active} onClick={() => { void save(); }}>Save variant take lane active state proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant take lane active state draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Take lane active state draft feedback" aria-live="polite">{message}</p>}
  </>;
}
