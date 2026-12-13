import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { humanVariantAutomationPointGroupScalePreview, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointGroupScaleDraft, variantAutomationPointGroupScaleDraftContext, variantAutomationPointGroupScaleRequest, type VariantAutomationPointGroupScaleDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

const nativeLevelText = (value: number, range: { min: number; max: number }) => String(Number((range.min + value * (range.max - range.min)).toPrecision(12)));

type SettingsText = { startTick: string; timeScale: string; valueScale: string; valueCenter: string };
const blankSettings = (): SettingsText => ({ startTick: '', timeScale: '', valueScale: '', valueCenter: '' });
type GroupScaleRequest = Extract<HumanVariantRequest, { action: 'scale-automation-points' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointGroupScaleDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point group scaling proposal draft" summary="Scale variant automation points"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupScaleRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointGroupScaleDraftCapture>(), [laneId, setLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0);
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) tickInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointGroupScaleDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals, lane) || isHumanVariantSamplerZonePointEditEligible(originals, lane)) : [];
  const choice = draft?.lane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice ? captureVariantAutomationPointGroupScaleDraft(review, project, variant, choice, selectedIds, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.range) !== JSON.stringify(fresh.range) || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return humanVariantAutomationPointGroupScalePreview(draft.context, draft.lane, draft.pointIds, { startTick: Number(settings.startTick), timeScale: Number(settings.timeScale), valueScale: Number(settings.valueScale), valueCenter: Number(settings.valueCenter) }, true);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.lane.id); setPointIds([...fresh.pointIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedPointCount) return;
    if (changed) { setMessage('The recorded lane, points, target, owner, device descriptors or comparison changed. Reload the full originals and same selected points before scaling.'); return; }
    let request: GroupScaleRequest;
    try { request = variantAutomationPointGroupScaleRequest(draft, project, variant, preview.settings); }
    catch { setMessage('Compare this active variant again and reload complete recorded points with safe timing, order, normalized source values, ownership and complete changed-point/lane revision budgets.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); setSettings(blankSettings()); },
      'Variant automation point scaling was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
  };
  const owner = draft?.context.tracks.find(track => track.id === draft.lane.trackId), target = draft?.lane.target;
  const device = target?.kind === 'device' ? draft?.context.devices.find(row => row.id === target.deviceId) : undefined;
  const parameter = target?.kind === 'device' ? device?.parameters.find(row => row.key === target.parameterId) : undefined;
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
    <small>Choose one recorded automation lane and 1–512 explicit point IDs. Begin captures full originals and their native value range. Then author an absolute start tick, positive time multiplier, value multiplier and native value center. Relative timing rounds to whole ticks. Zero value multiplication flattens values; negative multiplication inverts them around the chosen center.</small>
    <small role="note" aria-label="Automation point group scaling playback scope">Scaling changes held or interpolated playback. Source values must be from 0 to 1 with distinct source ticks. Values outside the captured range and tick collisions reject the whole edit. A value multiplier of 1 and fixed ranges preserve exact stored values. Curves, optional tension, creation identity, static parameters, owners and unselected records remain.</small>
    <label>Compared variant automation lane for point group scaling<select aria-label="Compared variant automation lane for point group scaling" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded automation lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{originals?.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source points for variant automation point group scaling" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source automation points · {pointIds.length} selected</legend>
      <small>Caller selection order and recorded source order remain distinct. Changed updates use collision-safe proposed tick order; saved points use tick order. At most 512 points may be selected in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point group scaling draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point group scaling</button>}
      <small>Begin captures explicit IDs and focuses a blank absolute start. All four settings must be authored. Reload keeps the same IDs and all entered settings, including the center if the range changes. Cancel clears every choice; each submitted attempt retires the capture and clears selected points and settings.</small>
    </div>
    {draft && <>
      <RecordedOriginal row={draft.range} label="Captured automation scaling native value range" />
      <label>Variant automation point scaling start tick<input ref={tickInput} aria-label="Variant automation point scaling start tick" type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={settings.startTick} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, startTick: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <label>Variant automation point scaling time multiplier<input aria-label="Variant automation point scaling time multiplier" type="number" min={Number.MIN_VALUE} max={Number.MAX_VALUE} step="any" value={settings.timeScale} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, timeScale: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <label>Variant automation point scaling value multiplier<input aria-label="Variant automation point scaling value multiplier" type="number" min={-Number.MAX_VALUE} max={Number.MAX_VALUE} step="any" value={settings.valueScale} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, valueScale: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <label>{scopedParameter ? 'Zone level center (dB)' : 'Variant automation point scaling native value center'}<input aria-label={scopedParameter ? 'Variant automation point scaling level center dB' : 'Variant automation point scaling native value center'} type="number" min={draft.range.min} max={draft.range.max} step="any" value={settings.valueCenter} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, valueCenter: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <small>Native center range: {draft.range.min} to {draft.range.max} {draft.range.unit || 'native units'}. Values are never clamped.</small>
      {draft.range.min === draft.range.max && <small role="note" aria-label="Fixed automation scaling range">This fixed target range preserves every selected value. Author all four settings explicitly; timing can still change.</small>}
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="Automation point group scaling settings feedback">Author all four fields: a safe whole absolute start, a finite positive time multiplier, a finite value multiplier and a center inside the captured native range. Complete rounded timing, normalized values, collisions and changed-point/lane budgets must remain valid.</small>}
      {preview && !preview.changedPointCount && <small role="status" aria-label="Automation point group scaling no changes">These settings leave every selected point unchanged. Choose effectful settings to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant automation point group scaling draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen lane</dt><dd>{draft.lane.id}</dd><dd>revision {draft.lane.revision}</dd></div><div><dt>Recorded owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded target</dt><dd>{targetLabel(draft.lane)}</dd></div>
        {scopedParameter && <><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Source point start</dt><dd>{Math.min(...draft.points.map(point => point.tick))}</dd></div><div><dt>Source point end</dt><dd>{Math.max(...draft.points.map(point => point.tick))}</dd></div>
        <div><dt>Captured native minimum</dt><dd>{draft.range.min}</dd></div><div><dt>Captured native maximum</dt><dd>{draft.range.max}</dd></div><div><dt>Native unit</dt><dd>{draft.range.unit || 'Not recorded'}</dd></div>
        <div><dt>Authored absolute start</dt><dd>{preview?.settings.startTick ?? 'Author all four settings'}</dd></div><div><dt>Authored time multiplier</dt><dd>{preview?.settings.timeScale ?? 'Author all four settings'}</dd></div>
        <div><dt>Authored value multiplier</dt><dd>{preview?.settings.valueScale ?? 'Author all four settings'}</dd></div><div><dt>Authored native value center</dt><dd>{preview ? scopedParameter ? preview.settings.valueCenter + ' dB' : preview.settings.valueCenter : 'Author all four settings'}</dd></div>
        <div><dt>Proposed point start</dt><dd>{preview?.proposedStartTick ?? 'Author all four settings'}</dd></div><div><dt>Proposed point end</dt><dd>{preview?.proposedEndTick ?? 'Author all four settings'}</dd></div>
        <div><dt>Changed points</dt><dd>{preview?.changedPointCount ?? 'Author all four settings'}</dd></div><div><dt>Unchanged recorded points</dt><dd>{preview?.unchangedPointCount ?? 'Author all four settings'}</dd></div>
        <div><dt>Point metadata updates</dt><dd>{preview?.canonicalTouchedPointCount ?? 'Unavailable'}</dd></div><div><dt>Canonical lane revision steps when saved</dt><dd>{preview?.canonicalLaneRevisionIncrement ?? 'Unavailable'}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point group scaling originals">
        <RecordedOriginal row={draft.lane} label="Chosen recorded automation scaling lane" open />
        <RecordedOriginal row={owner} label="Chosen recorded automation scaling owner" />
        <RecordedOriginal row={target} label="Recorded automation scaling target" />
        <RecordedOriginal row={device ?? null} label="Recorded automation scaling device or none" />
        <RecordedOriginal row={scopedParameter ? null : parameter ?? null} label="Recorded automation scaling parameter descriptor or none" />
        <RecordedOriginal row={ownerLanes} label="Recorded automation scaling owner lane set" />
        <RecordedOriginal row={draft.pointIds} label="Captured scaling source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured scaling selected automation point originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded source and proposed automation point scaling</summary><div aria-label="Captured automation point group scaling preview">
        {preview ? <><RecordedOriginal row={preview} label="Derived automation point group scaling scope" />
          {preview.proposedPoints.map(point => <Fragment key={point.sourcePointId}>{scopedParameter && <small aria-label={'Source and proposed zone scaling levels ' + point.sourcePointId}>Source tick {draft.points.find(row => row.id === point.sourcePointId)!.tick} · level {nativeLevelText(draft.points.find(row => row.id === point.sourcePointId)!.value, scopedParameter)} dB → proposed tick {point.tick} · level {nativeLevelText(point.value, scopedParameter)} dB</small>}<RecordedOriginal row={{ sourcePointId: point.sourcePointId, source: draft.points.find(row => row.id === point.sourcePointId), proposed: point }} label={'Linked automation scaling point ' + point.sourcePointId} /></Fragment>)}</> : <small>Author all four settings to review exact source and proposed scaled points.</small>}
        <small>Linked source and proposed tick, value, curve and optional tension rows retain full original identities. Caller IDs, recorded source order, canonical changed update IDs and saved point order remain explicit. Only changed points consume metadata; lane revision steps equal that count. Existing creators, untouched selected points and every unselected record stay recorded.</small>
      </div></details>
      {draft.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point group scaling originals">{draft.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scopedParameter && <small>The value multiplier acts around the explicit native dB center. Source and proposed dB rows use 12 significant digits for display only; stored point and preview data keep their full precision. Values outside the fixed zone range reject the whole edit without clamping. Shared Sampler gain still adds; abrupt level changes may click.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point group scaling proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point group scaling originals</summary><div aria-label="Captured variant automation point group scaling content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context[kind].length} originals</summary>
          {draft.context[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={{ trackOrder: draft.context.trackOrder, masterId: draft.context.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point group scaling availability">This comparison cannot recapture the same lane and point IDs with valid complete originals and target ownership. Compare again, or Cancel to choose another lane.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedPointCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant automation point scaling proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point group scaling draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point group scaling draft feedback" aria-live="polite">{message}</p>}
  </>;
}
