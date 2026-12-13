import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SAMPLER_ZONE_GAIN_RANGE, type AIMuseProject, type Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { humanVariantAutomationPointGroupMovePreview, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointGroupMoveDraft, variantAutomationPointGroupMoveDraftContext, variantAutomationPointGroupMoveRequest, type VariantAutomationPointGroupMoveDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

const zoneLevelSpan = SAMPLER_ZONE_GAIN_RANGE.max - SAMPLER_ZONE_GAIN_RANGE.min;
const nativeDeltaText = (value: number) => String(Number((value * zoneLevelSpan).toPrecision(12)));

type SettingsText = { deltaTicks: string; deltaValue: string };
const blankSettings = (): SettingsText => ({ deltaTicks: '', deltaValue: '' });
type GroupMoveRequest = Extract<HumanVariantRequest, { action: 'move-automation-points' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointGroupMoveDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point group movement proposal draft" summary="Move variant automation points"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupMoveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointGroupMoveDraftCapture>(), [laneId, setLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0);
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) tickInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointGroupMoveDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals, lane) || isHumanVariantSamplerZonePointEditEligible(originals, lane)) : [];
  const choice = draft?.lane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice ? captureVariantAutomationPointGroupMoveDraft(review, project, variant, choice, selectedIds, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    const scoped = draft.lane.target.kind === 'device' && draft.lane.target.samplerZoneId !== undefined;
    return humanVariantAutomationPointGroupMovePreview(draft.context, draft.lane, draft.pointIds, Number(settings.deltaTicks), scoped ? Number(settings.deltaValue) / zoneLevelSpan : Number(settings.deltaValue), true);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.lane.id); setPointIds([...fresh.pointIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedPointCount) return;
    if (changed) { setMessage('The recorded lane, points, target, owner, device descriptors or comparison changed. Reload the full originals and same selected points before moving.'); return; }
    let request: GroupMoveRequest;
    try { request = variantAutomationPointGroupMoveRequest(draft, project, variant, preview.requestedDeltaTicks, preview.requestedDeltaValue); }
    catch { setMessage('Compare this active variant again and reload complete recorded points with safe timing, order, normalized source values, ownership and complete changed-point/lane revision budgets.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); setSettings(blankSettings()); },
      'Variant automation point movement was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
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
    <small>Choose one recorded automation lane and 1–512 explicit point IDs. Author both a whole tick shift and a normalized value shift, entering zero for an unused dimension. Common timing and value bounds preserve the group shape. Review entered and applied shifts before saving. Only changed points receive one metadata update, and the lane receives one revision step per changed point. Undo restores previous points.</small>
    <small role="note" aria-label="Automation point group movement playback scope">{sourceNative ? 'Moving points changes held or interpolated playback. Enter an explicit tick shift and finite zone level shift in dB. One common bounded shift keeps the group within its tick and level limits; authored and applied shifts are shown. Stored originals remain normalized and inspectable. Curves, tension, static zone level and unselected points stay recorded.' : 'Moving points changes held or interpolated playback. Selected source values must be from 0 to 1. A fixed declared device range permits time movement only with an explicit zero value shift. Unselected raw values, curves, optional tension, static parameters and owners remain recorded.'}</small>
    <label>Compared variant automation lane for point group movement<select aria-label="Compared variant automation lane for point group movement" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded automation lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{originals?.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source points for variant automation point group movement" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source automation points · {pointIds.length} selected</legend>
      <small>Caller selection order is retained for review. Changed updates use collision-safe proposed tick order; saved points use tick order. At most 512 points may be selected in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point group movement draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point group movement</button>}
      <small>Begin captures explicit IDs and focuses the blank tick shift. Enter both shifts before reviewing a move. Safe complete metadata budgets and collisions are checked for the authored settings; unchanged selected points consume no revision. Reload keeps the same IDs and entered shifts. Cancel clears every choice; any save attempt retires the draft and clears selected points.</small>
    </div>
    {draft && <>
      <label>Variant automation point movement tick delta<input ref={tickInput} aria-label="Variant automation point movement tick delta" type="number" min={-Number.MAX_SAFE_INTEGER} max={Number.MAX_SAFE_INTEGER} step={1} value={settings.deltaTicks} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, deltaTicks: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <label>{scoped ? 'Zone level shift (dB)' : 'Variant automation point movement normalized value delta'}<input aria-label={scoped ? 'Variant automation point movement level delta dB' : 'Variant automation point movement normalized value delta'} type="number" min={-Number.MAX_VALUE} max={Number.MAX_VALUE} step="any" value={settings.deltaValue} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, deltaValue: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="Automation point group movement settings feedback">{scoped ? 'Enter both a signed safe whole tick shift and a finite zone level shift in dB. Point collisions and exhausted changed-point or lane revision budgets prevent saving.' : 'Enter both a signed safe whole tick shift and a finite value shift. Fixed device ranges require a zero value shift; point collisions and exhausted changed-point or lane revision budgets prevent saving.'}</small>}
      {preview && !preview.changedPointCount && <small role="status" aria-label="Automation point group movement no changes">This move leaves every selected point unchanged. Enter another tick or value shift to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant automation point group movement draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen lane</dt><dd>{draft.lane.id}</dd><dd>revision {draft.lane.revision}</dd></div><div><dt>Recorded owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded target</dt><dd>{targetLabel(draft.lane)}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Source point start</dt><dd>{preview?.sourceStartTick ?? 'Enter both shifts'}</dd></div><div><dt>Source point end</dt><dd>{preview?.sourceEndTick ?? 'Enter both shifts'}</dd></div>
        <div><dt>Authored tick shift</dt><dd>{preview?.requestedDeltaTicks ?? 'Enter both shifts'}</dd></div><div><dt>Applied common tick shift</dt><dd>{preview?.appliedDeltaTicks ?? 'Enter both shifts'}</dd></div>
        <div><dt>{scoped ? 'Authored level shift' : 'Authored normalized value shift'}</dt><dd>{preview ? scoped ? Number(settings.deltaValue) + ' dB' : preview.requestedDeltaValue : 'Enter both shifts'}</dd></div><div><dt>{scoped ? 'Applied common level shift' : 'Applied common normalized value shift'}</dt><dd>{preview ? scoped ? nativeDeltaText(preview.appliedDeltaValue) + ' dB' : preview.appliedDeltaValue : 'Enter both shifts'}</dd></div>
        <div><dt>Proposed point start</dt><dd>{preview?.proposedStartTick ?? 'Enter both shifts'}</dd></div><div><dt>Proposed point end</dt><dd>{preview?.proposedEndTick ?? 'Enter both shifts'}</dd></div>
        <div><dt>Changed points</dt><dd>{preview?.changedPointCount ?? 'Enter both shifts'}</dd></div><div><dt>Unchanged recorded points</dt><dd>{preview?.unchangedPointCount ?? 'Enter both shifts'}</dd></div>
        <div><dt>Point metadata updates</dt><dd>{preview?.canonicalTouchedPointCount ?? 'Unavailable'}</dd></div><div><dt>Canonical lane revision steps when saved</dt><dd>{preview?.canonicalLaneRevisionIncrement ?? 'Unavailable'}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point group movement originals">
        <RecordedOriginal row={draft.lane} label="Chosen recorded automation movement lane" open />
        <RecordedOriginal row={owner} label="Chosen recorded automation movement owner" />
        <RecordedOriginal row={target} label="Recorded automation movement target" />
        <RecordedOriginal row={device ?? null} label="Recorded automation movement device or none" />
        <RecordedOriginal row={scoped ? null : parameter ?? null} label="Recorded automation movement parameter descriptor or none" />
        <RecordedOriginal row={ownerLanes} label="Recorded automation movement owner lane set" />
        <RecordedOriginal row={draft.pointIds} label="Captured movement source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured movement selected automation point originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded source and proposed automation point movement</summary><div aria-label="Captured automation point group movement preview">
        {preview ? <><RecordedOriginal row={preview} label="Derived automation point group movement scope" />
          {preview.proposedPoints.map(point => <RecordedOriginal key={point.sourcePointId} row={{ sourcePointId: point.sourcePointId, source: draft.points.find(row => row.id === point.sourcePointId), proposed: point }} label={'Linked automation movement point ' + point.sourcePointId} />)}</> : <small>Enter both shifts to review exact source and proposed points.</small>}
        <small>Linked source and proposed tick, value, curve and optional tension rows retain full original identities. Caller IDs, canonical changed update IDs and saved point order remain explicit. Only changed points consume metadata; lane revision steps equal that count. Every unselected point record stays recorded.</small>
      </div></details>
      {draft.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point group movement originals">{draft.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Shared Sampler gain still adds. Applied level shifts are displayed in dB to 12 significant digits; stored point and preview data keep their full precision. Abrupt level changes may click.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point group movement proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point group movement originals</summary><div aria-label="Captured variant automation point group movement content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context[kind].length} originals</summary>
          {draft.context[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={{ trackOrder: draft.context.trackOrder, masterId: draft.context.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point group movement availability">This comparison cannot recapture the same lane and point IDs with valid complete originals and target ownership. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedPointCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant automation point movement proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point group movement draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point group movement draft feedback" aria-live="polite">{message}</p>}
  </>;
}
