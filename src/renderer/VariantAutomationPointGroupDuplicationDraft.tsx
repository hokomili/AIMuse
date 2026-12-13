import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { humanVariantAutomationPointGroupDuplicationPreview, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointGroupDuplicationDraft, variantAutomationPointGroupDuplicationDraftContext, variantAutomationPointGroupDuplicationRequest, type VariantAutomationPointGroupDuplicationDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

type SettingsText = { destinationTick: string };
const blankSettings = (): SettingsText => ({ destinationTick: '' });
type GroupDuplicationRequest = Extract<HumanVariantRequest, { action: 'duplicate-automation-points' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointGroupDuplicationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point group duplication proposal draft" summary="Duplicate variant automation points"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupDuplicationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointGroupDuplicationDraftCapture>(), [laneId, setLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0);
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) tickInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointGroupDuplicationDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals, lane) || isHumanVariantSamplerZonePointEditEligible(originals, lane)) : [];
  const choice = draft?.lane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice ? captureVariantAutomationPointGroupDuplicationDraft(review, project, variant, choice, selectedIds, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return humanVariantAutomationPointGroupDuplicationPreview(draft.context, draft.lane, draft.pointIds, Number(settings.destinationTick), true);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.lane.id); setPointIds([...fresh.pointIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.duplicatedPointCount) return;
    if (changed) { setMessage('The recorded lane, points, target, owner, device descriptors or comparison changed. Reload the full originals and same selected points before duplicating.'); return; }
    let request: GroupDuplicationRequest;
    try { request = variantAutomationPointGroupDuplicationRequest(draft, project, variant, preview.destinationTick); }
    catch { setMessage('Compare this active variant again and reload complete recorded points with safe timing, order, normalized source values, ownership and a complete lane revision budget.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); setSettings(blankSettings()); },
      'Variant automation point duplication was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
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
    <small>Choose one recorded automation lane and 1–512 explicit source point IDs. Begin captures those originals; then enter an absolute destination tick. Copies keep exact relative timing, values, curves and optional tension. Every existing point remains recorded. New identities are created only when saving; Undo removes the saved copies.</small>
    <small role="note" aria-label="Automation point group duplication playback scope">Adding points can change held or interpolated playback. Selected source values must be from 0 to 1, with distinct source ticks. Every copied tick must be free, including ticks occupied by source points. Source and destination spans may overlap when their exact ticks are free. Static parameters and owners remain recorded.</small>
    <label>Compared variant automation lane for point group duplication<select aria-label="Compared variant automation lane for point group duplication" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded automation lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{originals?.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source points for variant automation point group duplication" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source automation points · {pointIds.length} selected</legend>
      <small>Caller selection order is retained for review. Copies follow the recorded source order, while saved points use tick order. At most 512 points may be selected in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point group duplication draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point group duplication</button>}
      <small>Begin captures explicit IDs and focuses a blank absolute destination. Enter one whole tick before reviewing copies. Reload keeps the same IDs and entered destination. Cancel clears every choice; each submitted attempt retires the capture and clears selected points and destination.</small>
    </div>
    {draft && <>
      <label>Variant automation point duplication destination tick<input ref={tickInput} aria-label="Variant automation point duplication destination tick" type="number" min={0} max={Number.MAX_SAFE_INTEGER - (Math.max(...draft.points.map(point => point.tick)) - Math.min(...draft.points.map(point => point.tick)))} step={1} value={settings.destinationTick} disabled={busy} onChange={event => { const value = event.target.value; setSettings({ destinationTick: value }); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {settings.destinationTick.trim() && !preview && <small role="status" aria-label="Automation point group duplication settings feedback">Enter a safe whole absolute destination from zero. The complete copied span must fit, every copied tick must be free and the complete lane revision budget must remain available. Existing source ticks stay occupied.</small>}
      <dl className="variants-meter-scope" aria-label="Variant automation point group duplication draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen lane</dt><dd>{draft.lane.id}</dd><dd>revision {draft.lane.revision}</dd></div><div><dt>Recorded owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded target</dt><dd>{targetLabel(draft.lane)}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Source point start</dt><dd>{Math.min(...draft.points.map(point => point.tick))}</dd></div><div><dt>Source point end</dt><dd>{Math.max(...draft.points.map(point => point.tick))}</dd></div>
        <div><dt>Authored absolute destination</dt><dd>{preview?.destinationTick ?? 'Enter a destination tick'}</dd></div><div><dt>Maximum safe destination</dt><dd>{Number.MAX_SAFE_INTEGER - (Math.max(...draft.points.map(point => point.tick)) - Math.min(...draft.points.map(point => point.tick)))}</dd></div>
        <div><dt>Proposed copy start</dt><dd>{preview?.proposedStartTick ?? 'Enter a destination tick'}</dd></div><div><dt>Proposed copy end</dt><dd>{preview?.proposedEndTick ?? 'Enter a destination tick'}</dd></div>
        <div><dt>New copied points</dt><dd>{draft.pointIds.length}</dd></div><div><dt>Unchanged recorded points</dt><dd>{draft.lane.points.length}</dd></div>
        <div><dt>Existing point metadata updates</dt><dd>0</dd></div><div><dt>New point revision</dt><dd>0 · HUMAN when saved</dd></div>
        <div><dt>Canonical lane revision steps when saved</dt><dd>{draft.pointIds.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point group duplication originals">
        <RecordedOriginal row={draft.lane} label="Chosen recorded automation duplication lane" open />
        <RecordedOriginal row={owner} label="Chosen recorded automation duplication owner" />
        <RecordedOriginal row={target} label="Recorded automation duplication target" />
        <RecordedOriginal row={device ?? null} label="Recorded automation duplication device or none" />
        <RecordedOriginal row={scoped ? null : parameter ?? null} label="Recorded automation duplication parameter descriptor or none" />
        <RecordedOriginal row={ownerLanes} label="Recorded automation duplication owner lane set" />
        <RecordedOriginal row={draft.pointIds} label="Captured duplication source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured duplication selected automation point originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded source and proposed automation point duplication</summary><div aria-label="Captured automation point group duplication preview">
        {preview ? <><RecordedOriginal row={preview} label="Derived automation point group duplication scope" />
          {preview.proposedPoints.map(point => <RecordedOriginal key={point.sourcePointId} row={{ sourcePointId: point.sourcePointId, source: draft.points.find(row => row.id === point.sourcePointId), proposed: point }} label={'Linked automation duplication point ' + point.sourcePointId} />)}</> : <small>Enter an absolute destination to review exact source and proposed copy values.</small>}
        <small>Linked rows retain full source originals and exact proposed tick, value, curve and optional tension. Source IDs identify recorded originals; new copy identities are created on save. Caller IDs, canonical saved source order and recorded/copy result-order roles remain distinct. Existing point metadata stays unchanged; each copy uses one lane revision step.</small>
      </div></details>
      {draft.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point group duplication originals">{draft.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Copies keep the recorded zone levels and relative spacing. Shared Sampler gain still adds; abrupt level changes may click. Complete normalized stored originals remain in the recorded details.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point group duplication proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point group duplication originals</summary><div aria-label="Captured variant automation point group duplication content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context[kind].length} originals</summary>
          {draft.context[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={{ trackOrder: draft.context.trackOrder, masterId: draft.context.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point group duplication availability">This comparison cannot recapture the same lane and point IDs with valid complete originals and target ownership. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.duplicatedPointCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant automation point duplication proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point group duplication draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point group duplication draft feedback" aria-live="polite">{message}</p>}
  </>;
}
