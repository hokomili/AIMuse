import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { humanVariantAutomationPointGroupRemovalPreview, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointGroupRemovalDraft, variantAutomationPointGroupRemovalDraftContext, variantAutomationPointGroupRemovalRequest, type VariantAutomationPointGroupRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

type GroupRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-points' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointGroupRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point group removal proposal draft" summary="Remove variant automation points"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointGroupRemovalDraftCapture>(), [laneId, setLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0);
  const removeButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) removeButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointGroupRemovalDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals, lane) || isHumanVariantSamplerZonePointEditEligible(originals, lane)) : [];
  const choice = draft?.lane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice ? captureVariantAutomationPointGroupRemovalDraft(review, project, variant, choice, selectedIds, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try { return draft ? humanVariantAutomationPointGroupRemovalPreview(draft.lane, draft.pointIds) : undefined; } catch { return undefined; } }, [draft]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.lane.id); setPointIds([...fresh.pointIds]); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.removedCount) return;
    if (changed) { setMessage('The recorded lane, points, target, owner, device descriptors or comparison changed. Reload the full originals and same selected points before removing.'); return; }
    let request: GroupRemovalRequest;
    try { request = variantAutomationPointGroupRemovalRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload complete recorded points with safe timing, order, ownership and the full lane revision budget.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); },
      'Variant automation point removal was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
  };
  const owner = draft?.context.tracks.find(track => track.id === draft.lane.trackId), target = draft?.lane.target;
  const device = target?.kind === 'device' ? draft?.context.devices.find(row => row.id === target.deviceId) : undefined;
  const parameter = target?.kind === 'device' ? device?.parameters.find(row => row.key === target.parameterId) : undefined;
  const scoped = Boolean(target?.kind === 'device' && target.samplerZoneId !== undefined);
  const scopedParameter = draft && humanVariantSamplerZoneGainParameter(draft.context, draft.lane.trackId, draft.lane.target);
  const ownerLanes = draft?.context.lanes.filter(lane => lane.trackId === draft.lane.trackId) ?? [];
  const targetLabel = (lane: HumanVariantAutomationLaneOriginal) => {
    if (lane.target.kind === 'track') return 'Track ' + lane.target.parameter;
    if (lane.target.samplerZoneId !== undefined) return (originals && humanVariantSamplerZoneGainParameter(originals, lane.trackId, lane.target)?.label) || 'Unavailable Sampler zone ' + lane.target.samplerZoneId;
    const target = lane.target, targetDevice = originals?.devices.find(row => row.id === target.deviceId), targetParameter = targetDevice?.parameters.find(row => row.key === target.parameterId);
    return (targetDevice?.name ?? target.deviceId) + ' · ' + (targetParameter?.parameter.name ?? target.parameterId);
  };
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose one recorded automation lane and 1–512 explicit point IDs. One atomic proposal removes those identities in the lane's recorded point order. Every surviving point and its order, lane flags, target, owners, devices and static parameters stay recorded. The lane receives one revision step per removed point; point metadata receives no update. Undo restores previous points.</small>
    <small role="note" aria-label="Automation point group removal playback scope">Removing points changes held or interpolated playback. Removing the last point keeps the lane and uses its existing static target behavior. Finite raw stored values, curves and optional tension remain literal originals.</small>
    <label>Compared variant automation lane for point group removal<select aria-label="Compared variant automation lane for point group removal" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded automation lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{originals?.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source points for variant automation point group removal" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source automation points · {pointIds.length} selected</legend>
      <small>Caller selection order is retained for review; removal follows the lane's recorded point order. At most 512 points may be removed in one proposal.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setPointPage(page - 1)}>Previous source automation points</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setPointPage(page + 1)}>Next source automation points</button>
        <button type="button" disabled={busy || !pointIds.length} onClick={clearPoints}>Clear source automation point selection</button>
      </div>
      <small aria-label="Source automation point page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded points</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownPoints.map(({ point, index }) => <label key={point.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source automation point ' + point.id} checked={pointIds.includes(point.id)} disabled={busy || pointIds.length >= 512 && !pointIds.includes(point.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={event => { const checked = event.target.checked; setPointIds(ids => checked ? ids.includes(point.id) ? ids : [...ids, point.id] : ids.filter(id => id !== point.id)); setMessage(''); }} />
          <span>{point.id} · tick {point.tick} · {sourceNative ? 'level ' + (sourceNative.min + point.value * (sourceNative.max - sourceNative.min)) + ' dB' : 'value ' + point.value} · curve {point.curve} · tension {point.tension ?? 'not recorded'}</span>
        </label>)}
      </div>
    </fieldset>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point group removal draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point group removal</button>}
      <small>Begin captures explicit IDs and focuses Remove. Invalid originals, orders, ownership or the complete lane revision budget withhold capture. Maximum point revisions are allowed because removed records receive no metadata update. Reload keeps the same IDs. Cancel clears every choice; any removal attempt retires the draft and clears selected points.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant automation point group removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen lane</dt><dd>{draft.lane.id}</dd><dd>revision {draft.lane.revision}</dd></div><div><dt>Recorded owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded target</dt><dd>{targetLabel(draft.lane)}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Source point start</dt><dd>{preview?.sourceStartTick ?? 'Unavailable'}</dd></div><div><dt>Source point end</dt><dd>{preview?.sourceEndTick ?? 'Unavailable'}</dd></div><div><dt>Records selected for removal</dt><dd>{preview?.removedCount ?? 'Unavailable'}</dd></div><div><dt>Remaining recorded points</dt><dd>{preview?.remainingPointCount ?? 'Unavailable'}</dd></div><div><dt>Point metadata updates</dt><dd>{preview?.canonicalTouchedPointCount ?? 'Unavailable'}</dd></div><div><dt>Canonical lane revision steps when saved</dt><dd>{preview?.canonicalLaneRevisionIncrement ?? 'Unavailable'}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point group removal originals">
        <RecordedOriginal row={draft.lane} label="Chosen recorded automation removal lane" open />
        <RecordedOriginal row={owner} label="Chosen recorded automation removal owner" />
        <RecordedOriginal row={target} label="Recorded automation removal target" />
        <RecordedOriginal row={device ?? null} label="Recorded automation removal device or none" />
        <RecordedOriginal row={scoped ? null : parameter ?? null} label="Recorded automation removal parameter descriptor or none" />
        <RecordedOriginal row={ownerLanes} label="Recorded automation removal owner lane set" />
        <RecordedOriginal row={draft.pointIds} label="Captured removal source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured removal selected automation point originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded automation points selected for removal</summary><div aria-label="Captured automation point group removal preview">
        {preview ? <RecordedOriginal row={preview} label="Derived automation point group removal scope" /> : <small>Capture valid complete recorded points to review their removal.</small>}
        <small>Linked tick, value, curve and optional tension rows retain full original identities. The canonical removal IDs follow recorded point order; caller order remains explicit. Full remaining point records/order/count stay recorded. Point metadata updates remain zero; lane revision steps equal the removal count.</small>
      </div></details>
      {draft.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point group removal originals">{draft.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Removing the last zone point keeps the empty lane and static zone level. Shared Sampler gain still adds; abrupt level changes may click. Complete normalized stored originals remain in the recorded details.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point group removal proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point group removal originals</summary><div aria-label="Captured variant automation point group removal content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context[kind].length} originals</summary>
          {draft.context[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={{ trackOrder: draft.context.trackOrder, masterId: draft.context.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point group removal availability">This comparison cannot recapture the same lane and point IDs with valid complete originals and target ownership. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={removeButton} type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.removedCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Remove captured variant automation points</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point group removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point group removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
