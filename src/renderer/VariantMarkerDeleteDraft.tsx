import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMarker, HumanVariantRequest } from '../common/human-variants';
import { captureVariantMarkerDeleteDraft, variantMarkerDeleteRequest, variantMarkerDraftOptions, type VariantMarkerDeleteDraftCapture, type VariantReview } from './variant-dialog-model';

type MarkerDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-marker' }>;
const kindLabels: Record<HumanVariantMarker['kind'], string> = { marker: 'Marker', region: 'Region', cue: 'Cue' };

export function VariantMarkerDeleteDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant marker removal review" summary="Remove variant marker"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MarkerDeleteRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantMarkerDeleteDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const scope = useRef<HTMLDListElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft;
  useLayoutEffect(() => { if (focusCapture) scope.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { markers: variantMarkerDraftOptions(review, project, variant), supported: true }; }
    catch { return { markers: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.review.comparison.variantMarkers ?? available.markers;
  const choice = draft?.expectedMarker.markerId ?? (available.markers.some(marker => marker.markerId === selectedId) ? selectedId : available.markers[0]?.markerId ?? '');
  const fresh = useDraftCapture(captureVariantMarkerDeleteDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedMarker.markerId); setDraft(fresh); setMessage('');
  };
  const remove = async () => {
    if (busy || pending.current || !draft) return;
    let request: MarkerDeleteRequest;
    try { request = variantMarkerDeleteRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the chosen marker before removing it. Your review is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Compare again before reviewing another marker.');
  };
  return <>
    <small>Main markers and other markers stay. Undo restores the removed marker.</small>
    <label>Compared variant marker to remove<select aria-label="Compared variant marker to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no markers.' : 'Compare to obtain complete variant markers.'}</option>}
      {options.map((marker, index) => <option key={marker.markerId} value={marker.markerId}>{index + 1}. {marker.name} · {marker.markerId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Review variant marker removal</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant marker for removal</button>}
      <small>Reload reviews all current values of the chosen marker. Cancel to choose another marker. Compare again after removal.</small>
    </div>
    {draft && <dl ref={scope} tabIndex={-1} className="variants-meter-scope" aria-label="Variant marker removal scope">
      <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
      <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
      <div><dt>Compared marker name and identifier</dt><dd>{draft.marker.name}</dd><dd>{draft.expectedMarker.markerId}</dd></div>
      <div><dt>Type</dt><dd>{kindLabels[draft.marker.kind]}</dd></div>
      <div><dt>Color</dt><dd>{draft.marker.color === '' ? 'Empty' : draft.marker.color}</dd></div>
      <div><dt>Start</dt><dd>{draft.marker.tick} ticks</dd></div>
      <div><dt>End</dt><dd>{draft.marker.endTick === undefined ? 'Not set' : String(draft.marker.endTick) + ' ticks'}</dd></div>
      <div><dt>Creation</dt><dd>{draft.expectedMarker.createdAt}</dd></div>
      <div><dt>Revision</dt><dd>{draft.expectedMarker.revision}</dd></div>
    </dl>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft} onClick={() => { void remove(); }}>Remove reviewed variant marker</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant marker removal</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Marker removal review feedback" aria-live="polite">{message}</p>}
  </>;
}
