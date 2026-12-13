import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantReturnSendCreationEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantReturnSendCreationDraft, variantReturnSendCreationDraftContext, variantReturnSendCreationRequest, type VariantReturnSendCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type ReturnSendCreationRequest = Extract<HumanVariantRequest, { action: 'add-return-send' }>;
interface Draft { capture: VariantReturnSendCreationDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantReturnSendCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant return and send creation proposal draft" summary="Add a variant return and send"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ReturnSendCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [sourceId, setSourceId] = useState('');
  const add = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) add.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantReturnSendCreationDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const sources = originals ? Object.values(originals.tracks).filter(row => isHumanVariantReturnSendCreationEligible(originals, row)) : [];
  const sourceChoice = draft?.capture.source.id ?? (sources.some(row => row.id === sourceId) ? sourceId : '');
  const fresh = useDraftCapture(captureVariantReturnSendCreationDraft, review, project, variant, sourceChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.defaults) !== JSON.stringify(fresh.defaults)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSourceId(fresh.source.id); setDraft({ capture: fresh }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setSourceId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The source, Master, return defaults or comparison changed. Reload the complete routing originals before adding this return and send.'); return; }
    let request: ReturnSendCreationRequest;
    try { request = variantReturnSendCreationRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before adding this return and send.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant return and send creation was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose a source from this compared variant. Review its complete original, the recorded Master and the generated return defaults. The new return routes to that Master; its send starts at -12 dB, post-fader and enabled. Compare again after adding the pair; Undo removes both together.</small>
    <label>Compared variant return send source<select aria-label="Compared variant return send source" value={sourceChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sources.length} onChange={event => { setSourceId(event.target.value); setMessage(''); }}>
      <option value="">{sources.length ? 'Choose a compared source.' : available.supported ? 'Compared variant has no eligible return send sources.' : 'Compare to obtain complete routing and Master originals.'}</option>
      {sources.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant return and send creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant return and send creation</button>}
      <small>Reload recaptures the same source, recorded Master and generated defaults. Cancel clears the source selection.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant return and send creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen source</dt><dd>{draft.capture.source.name}</dd><dd>{draft.capture.source.id}</dd><dd>{draft.capture.source.kind} · revision {draft.capture.source.revision}</dd></div>
        <div><dt>Recorded Master</dt><dd>{draft.capture.defaults.master.name}</dd><dd>{draft.capture.defaults.master.id}</dd><dd>Revision {draft.capture.defaults.master.revision}</dd></div>
        <div><dt>New return name</dt><dd>{draft.capture.defaults.name}</dd></div><div><dt>New return colour</dt><dd>{draft.capture.defaults.color}</dd></div>
        <div><dt>New return position</dt><dd>Append after {draft.capture.context.trackOrder.length} top-level tracks</dd></div><div><dt>New return output</dt><dd>{draft.capture.defaults.master.id}</dd></div>
        <div><dt>New send gain dB</dt><dd>-12</dd></div><div><dt>New send enabled</dt><dd>On</dd></div><div><dt>New send pre-fader</dt><dd>Off</dd></div>
      </dl>
      <div aria-label="Chosen variant return and send originals">
        <RecordedOriginal row={draft.capture.source} label="Chosen recorded return send source" open />
        <RecordedOriginal row={draft.capture.defaults.master} label="Chosen recorded return Master" open />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured return and send creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant return and send creation content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured return and send creation availability">This comparison cannot recapture the chosen source, recorded Master and complete valid routing originals. Compare again, or Cancel to choose another source.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={add} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Add captured variant return and send proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant return and send creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Return and send creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
