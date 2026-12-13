import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { HumanVariantAutomationPointGroupPropertyChangeSchema, humanVariantAutomationPointGroupPropertyPreview, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointGroupPropertyDraft, variantAutomationPointGroupPropertyDraftContext, variantAutomationPointGroupPropertyRequest, type VariantAutomationPointGroupPropertyDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

type SettingsText = { kind: 'curve' | 'tension' | ''; value: string };
const blankSettings = (): SettingsText => ({ kind: '', value: '' });
type GroupPropertyRequest = Extract<HumanVariantRequest, { action: 'edit-automation-point-group' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointGroupPropertyDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point group property proposal draft" summary="Edit variant automation point group properties"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupPropertyRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointGroupPropertyDraftCapture>(), [laneId, setLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0), [primaryPointId, setPrimaryPointId] = useState('');
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const propertySelect = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) propertySelect.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointGroupPropertyDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals, lane) || isHumanVariantSamplerZonePointEditEligible(originals, lane)) : [];
  const choice = draft?.lane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const primaryChoice = draft?.primaryPointId ?? (selectedIds.includes(primaryPointId) && sourcePoints.has(primaryPointId) ? primaryPointId : '');
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice ? captureVariantAutomationPointGroupPropertyDraft(review, project, variant, choice, selectedIds, primaryChoice, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedIds, primaryChoice]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || draft.primaryPointId !== fresh.primaryPointId || JSON.stringify(draft.primaryPoint) !== JSON.stringify(fresh.primaryPoint)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || !settings.kind || !settings.value.trim()) return undefined;
    const change = HumanVariantAutomationPointGroupPropertyChangeSchema.parse({ kind: settings.kind, value: settings.kind === 'curve' ? settings.value : Number(settings.value) });
    return humanVariantAutomationPointGroupPropertyPreview(draft.context, draft.lane, draft.pointIds, draft.primaryPointId, change, true);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.lane.id); setPointIds([...fresh.pointIds]); setPrimaryPointId(fresh.primaryPointId); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setPrimaryPointId(''); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedPointCount) return;
    if (changed) { setMessage('The recorded lane, points, target, owner, device descriptors or comparison changed. Reload the full originals and same selected points before editing the group property.'); return; }
    let request: GroupPropertyRequest;
    try { request = variantAutomationPointGroupPropertyRequest(draft, project, variant, preview.change); }
    catch { setMessage('Compare this active variant again and reload complete recorded points with safe timing, order, normalized source values, ownership and complete changed-point/lane revision budgets.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); setPrimaryPointId(''); setSettings(blankSettings()); },
      'Variant automation point property was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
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
    <small>Choose one recorded automation lane, 1–512 explicit point IDs and one selected primary point. Begin captures those originals; then choose and author one curve or tension property. The primary determines whether tension is available. Only changed points receive one metadata update, and the lane receives one revision step per changed point. Undo restores previous points.</small>
    <small role="note" aria-label="Automation point group property playback scope">Curve and tension can change held or interpolated playback. Selected source values must be from 0 to 1 and selected ticks must be distinct. Tension is available for a captured Bézier primary and preserves every selected curve; curve changes preserve optional tension. Explicit zero tension may materialize a previously absent value. Timing, static parameters, owners and unselected point records remain.</small>
    <label>Compared variant automation lane for point group property<select aria-label="Compared variant automation lane for point group property" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded automation lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{originals?.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source points for variant automation point group property" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source automation points · {pointIds.length} selected</legend>
      <small>Caller selection order is retained for review. Changed records update in ascending tick order; saved points use tick order. At most 512 points may be selected in one proposal. A primary must be chosen explicitly, even for one point.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setPointPage(page - 1)}>Previous source automation points</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setPointPage(page + 1)}>Next source automation points</button>
        <button type="button" disabled={busy || !pointIds.length} onClick={clearPoints}>Clear source automation point selection</button>
      </div>
      <small aria-label="Source automation point page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded points</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownPoints.map(({ point, index }) => <label key={point.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source automation point ' + point.id} checked={pointIds.includes(point.id)} disabled={busy || pointIds.length >= 512 && !pointIds.includes(point.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={event => { const checked = event.target.checked; setPointIds(ids => checked ? ids.includes(point.id) ? ids : [...ids, point.id] : ids.filter(id => id !== point.id)); if (!checked && primaryPointId === point.id) setPrimaryPointId(''); setMessage(''); }} />
          <span>{point.id} · tick {point.tick} · {sourceNative ? 'level ' + (sourceNative.min + point.value * (sourceNative.max - sourceNative.min)) + ' dB' : 'value ' + point.value} · curve {point.curve} · tension {point.tension ?? 'not recorded'}</span>
        </label>)}
      </div>
    </fieldset>}
    <label>Compared variant primary automation point for group property<select aria-label="Compared variant primary automation point for group property" value={primaryChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !selectedIds.length} onChange={event => { setPrimaryPointId(event.target.value); setMessage(''); }}>
      <option value="">Choose one selected primary point.</option>
      {selectedIds.flatMap(id => { const point = sourcePoints.get(id); return point ? [<option key={id} value={id}>{id} · tick {point.tick} · {point.curve} · tension {point.tension ?? 'not recorded'}</option>] : []; })}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point group property draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point group property</button>}
      <small>Begin captures explicit IDs and your chosen primary, then focuses a blank property choice. Choose a property and enter its value before saving. Complete changed-point and lane budgets must remain safe; unchanged selected points consume no revision. Reload keeps the same IDs, primary and authored property. Cancel clears every choice; each submitted request retires the capture and clears selection and settings.</small>
    </div>
    {draft && <>
      <label>Variant automation point group property kind<select ref={propertySelect} aria-label="Variant automation point group property kind" value={settings.kind} disabled={busy} onChange={event => { const kind = event.target.value; setSettings({ kind: kind === 'curve' || kind === 'tension' ? kind : '', value: '' }); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>
        <option value="">Choose curve or tension.</option><option value="curve">Curve</option><option value="tension" disabled={draft.primaryPoint.curve !== 'bezier'}>Bézier tension</option>
      </select></label>
      {settings.kind === 'curve' && <label>Variant automation point group curve<select aria-label="Variant automation point group curve" value={settings.value} disabled={busy} onChange={event => { setSettings(previous => ({ ...previous, value: event.target.value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>
        <option value="">Choose an explicit curve.</option><option value="hold">Hold</option><option value="linear">Linear</option><option value="bezier">Bézier</option>
      </select></label>}
      {settings.kind === 'tension' && <label>Variant automation point group tension<input aria-label="Variant automation point group tension" type="number" min={-1} max={1} step="any" value={settings.value} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>}
      {settings.kind && !preview && <small role="status" aria-label="Automation point group property settings feedback">Choose an explicit curve or a finite tension from −1 to 1. Tension requires a captured Bézier primary. Collisions and exhausted changed-point or lane revision budgets prevent saving.</small>}
      {preview && !preview.changedPointCount && <small role="status" aria-label="Automation point group property no changes">Every selected record already has this property. Choose another value to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant automation point group property draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen lane</dt><dd>{draft.lane.id}</dd><dd>revision {draft.lane.revision}</dd></div><div><dt>Recorded owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded target</dt><dd>{targetLabel(draft.lane)}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Primary point</dt><dd>{draft.primaryPointId}</dd><dd>{draft.primaryPoint.curve} · tension {draft.primaryPoint.tension ?? 'not recorded'}</dd></div>
        <div><dt>Source point start</dt><dd>{preview?.sourceStartTick ?? 'Choose a property and value'}</dd></div><div><dt>Source point end</dt><dd>{preview?.sourceEndTick ?? 'Choose a property and value'}</dd></div>
        <div><dt>Authored property</dt><dd>{preview?.change.kind ?? 'Choose a property'}</dd></div><div><dt>Authored value</dt><dd>{preview?.change.value ?? 'Enter a value'}</dd></div>
        <div><dt>Changed points</dt><dd>{preview?.changedPointCount ?? 'Choose a property and value'}</dd></div><div><dt>Unchanged recorded points</dt><dd>{preview?.unchangedPointCount ?? 'Choose a property and value'}</dd></div>
        <div><dt>Point metadata updates</dt><dd>{preview?.canonicalTouchedPointCount ?? 'Unavailable'}</dd></div><div><dt>Canonical lane revision steps when saved</dt><dd>{preview?.canonicalLaneRevisionIncrement ?? 'Unavailable'}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point group property originals">
        <RecordedOriginal row={draft.lane} label="Chosen recorded automation property lane" open />
        <RecordedOriginal row={owner} label="Chosen recorded automation property owner" />
        <RecordedOriginal row={target} label="Recorded automation property target" />
        <RecordedOriginal row={device ?? null} label="Recorded automation property device or none" />
        <RecordedOriginal row={scoped ? null : parameter ?? null} label="Recorded automation property parameter descriptor or none" />
        <RecordedOriginal row={ownerLanes} label="Recorded automation property owner lane set" />
        <RecordedOriginal row={draft.pointIds} label="Captured property source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured property selected automation point originals" />
        <RecordedOriginal row={draft.primaryPoint} label="Captured property primary automation point original" />
      </div>
      <details className="variants-text-detail"><summary>Recorded source and proposed automation point property</summary><div aria-label="Captured automation point group property preview">
        {preview ? <><RecordedOriginal row={preview} label="Derived automation point group property scope" />
          {preview.proposedPoints.map(point => <RecordedOriginal key={point.sourcePointId} row={{ sourcePointId: point.sourcePointId, source: draft.points.find(row => row.id === point.sourcePointId), proposed: point }} label={'Linked automation property point ' + point.sourcePointId} />)}</> : <small>Choose a property and value to review exact source and proposed points.</small>}
        <small>Linked source and proposed tick, value, curve and optional tension rows retain full original identities. Curve applies to all selected points; tension follows the captured primary and leaves all selected curves intact. Caller IDs, ascending changed update IDs and saved point order remain explicit. Only changed points consume metadata; every unselected point record stays recorded.</small>
      </div></details>
      {draft.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point group property originals">{draft.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Curve and tension proposals keep recorded ticks and zone levels. Shared Sampler gain still adds; abrupt level changes may click. Complete normalized stored originals remain in the recorded details.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point group property proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point group property originals</summary><div aria-label="Captured variant automation point group property content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context[kind].length} originals</summary>
          {draft.context[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={{ trackOrder: draft.context.trackOrder, masterId: draft.context.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point group property availability">This comparison cannot recapture the same lane, point IDs and primary with valid complete originals and target ownership. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedPointCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant automation point property proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point group property draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point group property draft feedback" aria-live="polite">{message}</p>}
  </>;
}
