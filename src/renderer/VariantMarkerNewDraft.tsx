import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMarker, HumanVariantRequest } from '../common/human-variants';
import { captureVariantMarkerNewDraft, validVariantName, variantMarkerAddRequest, variantTempoDraftTick, type VariantMarkerNewDraftCapture, type VariantReview } from './variant-dialog-model';

type MarkerAddRequest = Extract<HumanVariantRequest, { action: 'add-marker' }>;
interface Draft { capture: VariantMarkerNewDraftCapture; name: string; kind: HumanVariantMarker['kind']; color: string; tick: string; endTick: string }
const draftRange = (draft: Draft | undefined) => {
  if (!draft) return undefined;
  const tick = variantTempoDraftTick(draft.tick), endTick = draft.endTick.trim() === '' ? null : variantTempoDraftTick(draft.endTick);
  return tick !== undefined && endTick !== undefined && (endTick === null || endTick > tick) ? { tick, endTick } : undefined;
};

export function VariantMarkerNewDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant marker creation draft" summary="New variant marker"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MarkerAddRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantMarkerNewDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving, range = draftRange(draft), valid = Boolean(draft && validVariantName(draft.name) && draft.color.length <= 40 && range);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(draft ? { ...draft, capture: fresh } : { capture: fresh, name: '', kind: 'marker', color: '', tick: '', endTick: '' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !range || !valid) return;
    let request: MarkerAddRequest;
    try { request = variantMarkerAddRequest(draft.capture, project, variant, draft.name, draft.kind, draft.color, range.tick, range.endTick); }
    catch { setMessage('Compare this active variant again and reload the compared scope before adding. Your new marker values are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another marker.');
  };
  return <>
    <small>Main markers and existing proposal markers stay. The new marker is listed last. Undo restores the prior proposal.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin new variant marker draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload new variant marker scope</button>}
      <small>Reload uses the current compared scope and keeps your new marker values. Compare again after adding.</small>
      {!draft && !fresh && <small>Compare to obtain complete variant markers.</small>}
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="New variant marker draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Existing proposal markers</dt><dd>{draft.capture.markers.length}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="New variant marker draft fields">
        <label>New marker name<input ref={field} type="text" maxLength={200} aria-label="New variant marker name" value={draft.name} disabled={busy} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>New marker type<select aria-label="New variant marker type" value={draft.kind} disabled={busy} onChange={event => { const kind = event.target.value; if (kind === 'marker' || kind === 'region' || kind === 'cue') setDraft({ ...draft, kind }); }}><option value="marker">Marker</option><option value="region">Region</option><option value="cue">Cue</option></select></label>
        <label>New marker color<input type="text" maxLength={40} aria-label="New variant marker color" value={draft.color} disabled={busy} onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
        <label>New marker start (ticks)<input type="text" inputMode="numeric" aria-label="New variant marker start ticks" value={draft.tick} disabled={busy} onChange={event => setDraft({ ...draft, tick: event.target.value })} /></label>
        <label>New marker end (empty means none)<input type="text" inputMode="numeric" aria-label="New variant marker end ticks" value={draft.endTick} disabled={busy} onChange={event => setDraft({ ...draft, endTick: event.target.value })} /></label>
      </div>
      <small>Enter a name and whole start ticks. Leave the end empty for no end; otherwise it must follow the start. Type does not create an end.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !valid} onClick={() => { void save(); }}>Add new variant marker proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel new variant marker draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="New marker draft feedback" aria-live="polite">{message}</p>}
  </>;
}
