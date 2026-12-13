import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneClipOrderDraft, variantTakeLaneClipOrderDraftOptions, variantTakeLaneClipOrderEditRequest, type VariantTakeLaneClipOrderDraftCapture, type VariantReview } from './variant-dialog-model';

type TakeLaneClipOrderRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-clip-order' }>;
interface Draft { capture: VariantTakeLaneClipOrderDraftCapture; value: string[]; index: number }
const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

export function VariantTakeLaneClipOrderDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant take lane clip order proposal draft" summary="Edit variant take lane clip order"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TakeLaneClipOrderRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { lanes: variantTakeLaneClipOrderDraftOptions(review, project, variant), supported: true }; }
    catch { return { lanes: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantTakeLaneNames ?? available.lanes;
  const choice = draft?.capture.expectedTakeLane.takeLaneId ?? (available.lanes.some(lane => lane.takeLaneId === selectedId) ? selectedId : available.lanes[0]?.takeLaneId ?? '');
  const fresh = useDraftCapture(captureVariantTakeLaneClipOrderDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const changed = draft && !sameOrder(draft.value, draft.capture.lane.clipIds);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    const value = [...(draft?.value ?? fresh.lane.clipIds)];
    setSelectedId(fresh.expectedTakeLane.takeLaneId); setDraft({ capture: fresh, value, index: Math.min(draft?.index ?? 0, Math.max(0, value.length - 1)) }); setMessage('');
  };
  const move = (direction: -1 | 1) => {
    if (busy || pending.current || !draft) return;
    const next = draft.index + direction; if (next < 0 || next >= draft.value.length) return;
    const value = [...draft.value]; [value[draft.index], value[next]] = [value[next], value[draft.index]];
    setDraft({ ...draft, value, index: next }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !changed) return;
    let request: TakeLaneClipOrderRequest;
    try { request = variantTakeLaneClipOrderEditRequest(draft.capture, project, variant, draft.value); }
    catch { setMessage('Compare this active variant again and reload the compared take lane before saving. Your clip order draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  const clipLabel = (id: string) => {
    const rows = draft?.capture.review.comparison.variantClipNames;
    const matches = Array.isArray(rows) ? rows.filter(row => row?.clipId === id && row.trackId === draft?.capture.lane.trackId && typeof row.name === 'string') : [];
    return matches.length === 1 ? matches[0].name + ' · ' + id : id;
  };
  return <>
    <small>Reorder this lane's existing clips in the variant proposal. Names, active states, clip assignments and timeline positions stay the same. Undo restores the prior proposal.</small>
    <label>Compared variant take lane to reorder clips<select aria-label="Compared variant take lane to reorder clips" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no lane-order choices.' : 'Compare to obtain complete variant take lanes.'}</option>}
      {options.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.name} · {lane.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant take lane clip order draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant take lane clip order</button>}
      <small>Reload updates the capture and keeps your clip order draft. Cancel to start from a new member list or choose another lane. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant take lane clip order draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared take lane name and identifier</dt><dd>{draft.capture.lane.name}</dd><dd>{draft.capture.expectedTakeLane.takeLaneId}</dd></div>
        <div><dt>Creation</dt><dd>{draft.capture.expectedTakeLane.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.capture.expectedTakeLane.revision}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.lane.trackId}</dd></div>
        <div><dt>Compared active state</dt><dd>{draft.capture.lane.active ? 'Active' : 'Inactive'}</dd></div>
        <div><dt>Compared clip order</dt><dd aria-label="Compared variant take lane original clip order">{draft.capture.lane.clipIds.length ? draft.capture.lane.clipIds.join(', ') : 'No clips'}</dd></div>
      </dl>
      <label>Clip to move<select ref={field} aria-label="Variant take lane clip to move" value={draft.value.length ? String(draft.index) : ''} disabled={busy || !draft.value.length} onChange={event => {
        const value = event.target.value, index = Number(value);
        if (/^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(index) && index < draft.value.length) setDraft({ ...draft, index });
      }}>
        {!draft.value.length && <option value="">No clips to reorder</option>}
        {draft.value.map((id, index) => <option key={index} value={String(index)}>{index + 1}. {clipLabel(id)}</option>)}
      </select></label>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || draft.index <= 0 || !draft.value.length} onClick={() => move(-1)}>Move selected clip earlier</button>
        <button type="button" disabled={busy || draft.index >= draft.value.length - 1} onClick={() => move(1)}>Move selected clip later</button>
      </div>
      <ol aria-label="Variant take lane clip order draft value" style={{ overflowWrap: 'anywhere', paddingInlineStart: '1.5rem' }}>{draft.value.map((id, index) => <li key={index}>{clipLabel(id)}</li>)}</ol>
      <small>Save becomes available when the order differs. Every existing member stays in the lane. Empty and single-clip lanes have no different order.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !changed} onClick={() => { void save(); }}>Save variant take lane clip order proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant take lane clip order draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Take lane clip order draft feedback" aria-live="polite">{message}</p>}
  </>;
}
