import { useDraftSubmission } from './draft-lifecycle';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import type { VariantMergeSelection } from '../common/variant-selective-merge';
import type { VariantReview } from './variant-dialog-model';
import { captureSelectiveVariantMergeDraft, currentSelectiveVariantMergeDraft, selectiveVariantMergeDraft, type SelectiveVariantMergeDraftCapture } from './variant-selective-merge-model';

type MergeRequest = Extract<HumanVariantRequest, { action: 'merge' }>;
const rootLabels = { name: 'Project name', settings: 'Project settings', lyrics: 'Lyrics', tempoOrder: 'Tempo order', timeSignatureOrder: 'Meter order', markerOrder: 'Marker order', sectionOrder: 'Section order', trackOrder: 'Track order' };
const mapLabels = { tempoEvents: 'Tempo events', timeSignatureEvents: 'Meter events', markers: 'Markers', sections: 'Sections', tracks: 'Tracks', clips: 'Clips', takeLanes: 'Take lanes', compSegments: 'Comp segments', devices: 'Devices', sends: 'Sends', sidechains: 'Sidechains', automationLanes: 'Automation lanes', sfxDeliverables: 'SFX deliverables' };
const emptySelection = (): VariantMergeSelection => ({ roots: [], entities: [] });
const sameEntity = (left: VariantMergeSelection['entities'][number], right: VariantMergeSelection['entities'][number]) => left.map === right.map && left.id === right.id;

export function SelectiveVariantMergeDraft({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MergeRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<SelectiveVariantMergeDraftCapture>(), [selection, setSelection] = useState(emptySelection);
  const [inactiveObserved, setInactiveObserved] = useState(false);
  const firstChoice = useRef<HTMLInputElement>(null), begin = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) (firstChoice.current ?? begin.current)?.focus(); }, [draft]);
  const inactive = variant?.status === 'merged' || variant?.status === 'discarded';
  if (draft && inactive && !inactiveObserved) setInactiveObserved(true);
  const fresh = captureSelectiveVariantMergeDraft(review, project, variant), current = !inactiveObserved && !inactive && currentSelectiveVariantMergeDraft(draft, review, project, variant), busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(fresh); setSelection(emptySelection()); setInactiveObserved(false); setMessage('');
  };
  const chooseRoot = (field: VariantMergeSelection['roots'][number], checked: boolean) => {
    if (!draft || !current || busy || pending.current) return;
    setSelection(previous => ({ ...previous, roots: draft.choices.roots.filter(root => root === field ? checked : previous.roots.includes(root)) }));
  };
  const chooseEntity = (row: VariantMergeSelection['entities'][number], checked: boolean) => {
    if (!draft || !current || busy || pending.current) return;
    setSelection(previous => ({ ...previous, entities: draft.choices.entities.filter(choice => sameEntity(choice, row) ? checked : previous.entities.some(entity => sameEntity(entity, choice))).map(({ map, id }) => ({ map, id })) }));
  };
  const save = async () => {
    if (!draft || inactive || inactiveObserved || busy || pending.current) return;
    let request: MergeRequest;
    try { request = selectiveVariantMergeDraft(draft, review, project, variant, selection); }
    catch { setMessage('This selection is not current. Compare again and Begin a new review before merging.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setSelection(emptySelection()); },
      'Selected merge was not confirmed. Compare the current variant before starting again.');
  };
  const selectedCount = selection.roots.length + selection.entities.length;
  if (inactive && !draft) return null;
  return <details className="variants-lyric-draft" aria-label="Selective variant merge draft">
    <summary>Choose changes to merge</summary>
    <small>Compare an active variant, then Begin to choose clean pending changes. Each item keeps its complete project value or record. Related changes may need to be chosen together. Conflicting and already merged changes are excluded.</small>
    <div className="variants-lyric-load">
      <button ref={begin} type="button" disabled={busy || !fresh} onClick={load}>{draft ? 'Reload selective merge choices' : 'Begin selective merge'}</button>
      <small>Begin and Reload clear every choice. Review and select each change deliberately.</small>
    </div>
    {!fresh && <small role="status" aria-label="Selective merge availability">Choose an active variant and compare its current changes before Begin.</small>}
    {draft && <>
      {inactive && <p role="status" aria-label="Selective merge inactive">This variant is now {variant.status}. These retained local choices were not applied and are read-only. Inspect retained proposal is a separate snapshot view.</p>}
      <dl className="variants-meter-scope" aria-label="Selective merge reviewed scope">
        <div><dt>Project</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.projectName}</dd></div>
        <div><dt>Variant</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.variantName}</dd></div>
      </dl>
      {draft.choices.roots.length === 0 && draft.choices.entities.length === 0 ? <p role="status" aria-label="Selective merge empty">This comparison has no clean pending changes to select.</p> : <>
        <fieldset disabled={busy || !current} style={{ minWidth: 0 }} aria-label="Selective merge project choices">
          <legend>Project changes</legend>
          {draft.choices.roots.map((field, index) => <label key={field} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, overflowWrap: 'anywhere' }}>
            <input ref={index === 0 ? firstChoice : undefined} type="checkbox" style={{ width: 'auto', flexShrink: 0 }} checked={selection.roots.includes(field)} onChange={event => chooseRoot(field, event.target.checked)} />
            <span>{rootLabels[field]}</span>
          </label>)}
          {draft.choices.roots.length === 0 && <small>No pending project values.</small>}
        </fieldset>
        <fieldset disabled={busy || !current} style={{ minWidth: 0 }} aria-label="Selective merge record choices">
          <legend>Record changes</legend>
          {draft.choices.entities.map((row, index) => <label key={JSON.stringify([row.map, row.id])} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0, overflowWrap: 'anywhere' }}>
            <input ref={draft.choices.roots.length === 0 && index === 0 ? firstChoice : undefined} type="checkbox" style={{ width: 'auto', flexShrink: 0 }} aria-label={mapLabels[row.map] + ': ' + row.label + ' · ' + row.change + ' · ' + row.id} checked={selection.entities.some(entity => sameEntity(entity, row))} onChange={event => chooseEntity(row, event.target.checked)} />
            <span style={{ minWidth: 0 }}><span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{row.label}</span><small>{mapLabels[row.map]} · {row.change} · {row.id}</small></span>
          </label>)}
          {draft.choices.entities.length === 0 && <small>No pending records.</small>}
        </fieldset>
      </>}
      <p role="status" aria-label="Selective merge selection count">{selectedCount} selected. The variant and its snapshots remain available after a selective merge.</p>
      {!current && <p role="status" aria-label="Selective merge changed">This project or comparison changed. Compare again, then Reload and choose current changes.</p>}
    </>}
    <div className="variants-meter-actions">
      <button className="primary" type="button" disabled={busy || !draft || !current || selectedCount === 0} onClick={() => { void save(); }}>Merge selected changes</button>
      <button type="button" disabled={busy || !draft} onClick={() => { if (busy || pending.current) return; setDraft(undefined); setSelection(emptySelection()); setInactiveObserved(false); setMessage(''); }}>Cancel selective merge</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Selective merge feedback" aria-live="polite">{message}</p>}
  </details>;
}
