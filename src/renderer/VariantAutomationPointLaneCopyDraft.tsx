import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantAutomationLaneOriginal } from '../common/human-variants';
import { humanVariantAutomationPointLaneCopyPreview, humanVariantAutomationPointLaneCopyPhrase, humanVariantSamplerZoneGainParameter, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationPointEditEligible } from '../common/human-variants';
import { captureVariantAutomationPointLaneCopyDraft, variantAutomationPointLaneCopyDraftContext, variantAutomationPointLaneCopyRequest, type VariantAutomationPointLaneCopyDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

const nativeText = (value: number) => String(Number(value.toPrecision(12)));

type SettingsText = { destinationTick: string };
const blankSettings = (): SettingsText => ({ destinationTick: '' });
type LaneCopyRequest = Extract<HumanVariantRequest, { action: 'copy-automation-points-to-lane' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantAutomationPointLaneCopyDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point lane copy proposal draft" summary="Copy variant automation points to another lane"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: LaneCopyRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantAutomationPointLaneCopyDraftCapture>(), [laneId, setLaneId] = useState(''), [destinationLaneId, setDestinationLaneId] = useState('');
  const [pointIds, setPointIds] = useState<string[]>([]), [pointPage, setPointPage] = useState(0);
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) tickInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: variantAutomationPointLaneCopyDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const lanes = originals ? originals.automation.lanes.filter(lane => isHumanVariantAutomationPointEditEligible(originals.automation, lane) || isHumanVariantSamplerZonePointEditEligible(originals.automation, lane)) : [];
  const choice = draft?.sourceLane.id ?? (lanes.some(lane => lane.id === laneId) ? laneId : '');
  const targetChoice = draft?.destinationLane.id ?? (lanes.some(lane => lane.id === destinationLaneId) ? destinationLaneId : '');
  const capability = (id: string) => originals?.transferTargets.find(row => row.laneId === id)?.parameter;
  const selectedIds = draft?.pointIds ?? pointIds, sourceLane = originals?.automation.lanes.find(lane => lane.id === choice);
  const sourcePoints = useMemo(() => new Map(sourceLane?.points.map(point => [point.id, point]) ?? []), [sourceLane]);
  const sourceNative = sourceLane && originals && humanVariantSamplerZoneGainParameter(originals.automation, sourceLane.trackId, sourceLane.target);
  const sourceOrder = sourceLane?.pointOrder ?? [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(pointPage, maxPage);
  const shownPoints = sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => { const point = sourcePoints.get(id); return point ? [{ point, index: page * 128 + index }] : []; });
  const fresh = useMemo(() => { try { return choice && targetChoice ? captureVariantAutomationPointLaneCopyDraft(review, project, variant, choice, targetChoice, selectedIds, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, targetChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.sourceLane) !== JSON.stringify(fresh.sourceLane) || JSON.stringify(draft.destinationLane) !== JSON.stringify(fresh.destinationLane)
    || JSON.stringify(draft.pointIds) !== JSON.stringify(fresh.pointIds) || JSON.stringify(draft.points) !== JSON.stringify(fresh.points)
    || reviewChanged(draft, fresh)));
  const transfer = useMemo(() => { try { return draft ? humanVariantAutomationPointLaneCopyPhrase(draft.context, draft.sourceLane, draft.destinationLane, draft.pointIds, true) : undefined; } catch { return undefined; } }, [draft]);
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return humanVariantAutomationPointLaneCopyPreview(draft.context, draft.sourceLane, draft.destinationLane, draft.pointIds, Number(settings.destinationTick), true);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setLaneId(fresh.sourceLane.id); setDestinationLaneId(fresh.destinationLane.id); setPointIds([...fresh.pointIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearPoints = () => { setPointIds([]); setPointPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setLaneId(''); setDestinationLaneId(''); clearPoints(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.copiedPointCount) return;
    if (changed) { setMessage('The source or destination lane, points, owner, device descriptors, transfer capability or comparison changed. Reload the full originals and same selected sources before copying.'); return; }
    let request: LaneCopyRequest;
    try { request = variantAutomationPointLaneCopyRequest(draft, project, variant, preview.destinationTick); }
    catch { setMessage('Compare this active variant again and reload the complete lane pair and selected sources with compatible transfer parameters, fitting native values, safe timing and a complete destination lane revision budget.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setPointIds([]); setPointPage(0); setSettings(blankSettings()); },
      'Variant automation point lane copy was not confirmed. Compare again and explicitly choose recorded points before another proposal.');
  };
  const sourceOwner = draft?.context.automation.tracks.find(track => track.id === draft.sourceLane.trackId), destinationOwner = draft?.context.automation.tracks.find(track => track.id === draft.destinationLane.trackId);
  const sourceTarget = draft?.sourceLane.target, destinationTarget = draft?.destinationLane.target;
  const sourceDevice = sourceTarget?.kind === 'device' ? draft?.context.automation.devices.find(row => row.id === sourceTarget.deviceId) : undefined;
  const destinationDevice = destinationTarget?.kind === 'device' ? draft?.context.automation.devices.find(row => row.id === destinationTarget.deviceId) : undefined;
  const sourceParameter = sourceTarget?.kind === 'device' ? sourceDevice?.parameters.find(row => row.key === sourceTarget.parameterId) : undefined;
  const destinationParameter = destinationTarget?.kind === 'device' ? destinationDevice?.parameters.find(row => row.key === destinationTarget.parameterId) : undefined;
  const capturedSourceNative = draft && humanVariantSamplerZoneGainParameter(draft.context.automation, draft.sourceLane.trackId, draft.sourceLane.target), capturedDestinationNative = draft && humanVariantSamplerZoneGainParameter(draft.context.automation, draft.destinationLane.trackId, draft.destinationLane.target);
  const scoped = Boolean(capturedSourceNative || capturedDestinationNative);
  const targetLabel = (lane: HumanVariantAutomationLaneOriginal) => {
    if (lane.target.kind === 'track') return 'Track ' + lane.target.parameter;
    if (lane.target.samplerZoneId !== undefined) return (originals && humanVariantSamplerZoneGainParameter(originals.automation, lane.trackId, lane.target)?.label) || 'Unavailable Sampler zone ' + lane.target.samplerZoneId;
    const target = lane.target, targetDevice = originals?.automation.devices.find(row => row.id === target.deviceId), targetParameter = targetDevice?.parameters.find(row => row.key === target.parameterId);
    return (targetDevice?.name ?? target.deviceId) + ' · ' + (targetParameter?.parameter.name ?? target.parameterId);
  };
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose distinct recorded source and destination lanes and 1–512 explicit source point IDs. Begin captures the full pair and transfer parameters; then enter an absolute destination tick. Copies retain relative timing, curves and optional tension. Matching device parameters use native-value conversion when their ranges differ. Every source and existing destination point remains recorded; new identities are created on save.</small>
    <small role="note" aria-label="Automation point lane copy playback scope">Adding points changes held or interpolated playback. Track parameters must match; devices need the same parameter and units, including compatible different device kinds. All copied native values must fit the destination range and every destination tick must be free. No OS clipboard is used. Static parameters and owners remain recorded.</small>
    <label>Compared source automation lane for point lane copy<select aria-label="Compared source automation lane for point lane copy" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a compared recorded source lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id} disabled={!capability(lane.id)}>{originals?.automation.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}{!capability(lane.id) ? ' · Transfer unavailable' : ''}</option>)}
    </select></label>
    <label>Compared destination automation lane for point lane copy<select aria-label="Compared destination automation lane for point lane copy" value={targetChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !lanes.length} onChange={event => { setDestinationLaneId(event.target.value); clearPoints(); }}>
      <option value="">{lanes.length ? 'Choose a distinct compared destination lane.' : available.supported ? 'Compared variant has no supported recorded automation lanes.' : 'Compare to obtain complete originals.'}</option>
      {lanes.map(lane => <option key={lane.id} value={lane.id} disabled={!capability(lane.id)}>{originals?.automation.tracks.find(track => track.id === lane.trackId)?.name} · {targetLabel(lane)} · {lane.id}{!capability(lane.id) ? ' · Transfer unavailable' : ''}</option>)}
    </select></label>
    {!draft && choice && targetChoice && selectedIds.length > 0 && !fresh && <small role="status" aria-label="Automation point lane copy lane compatibility">Choose distinct supported lanes with matching track parameters or device parameters and units. Every selected native value must fit the destination; selected sources need normalized values and distinct ticks, with a complete safe destination lane revision budget.</small>}
    {!draft && <fieldset aria-label="Recorded source points for variant automation point lane copy" disabled={busy || !choice} style={{ minWidth: 0, margin: 0 }}>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point lane copy draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point lane copy</button>}
      <small>Begin captures explicit IDs and focuses a blank absolute destination. Enter one whole tick before reviewing copies. Reload keeps the same source IDs, destination lane and entered destination tick. Cancel clears every choice; each submitted attempt retires the capture and clears selected points and destination.</small>
    </div>
    {draft && <>
      <label>Variant automation point lane copy destination tick<input ref={tickInput} aria-label="Variant automation point lane copy destination tick" type="number" min={0} max={Number.MAX_SAFE_INTEGER - (Math.max(...draft.points.map(point => point.tick)) - Math.min(...draft.points.map(point => point.tick)))} step={1} value={settings.destinationTick} disabled={busy} onChange={event => { const value = event.target.value; setSettings({ destinationTick: value }); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {settings.destinationTick.trim() && !preview && <small role="status" aria-label="Automation point lane copy settings feedback">Enter a safe whole absolute destination from zero. The complete copied span must fit, every copied destination tick must be free, converted native values must fit and the complete destination lane revision budget must remain available. Source ticks in the other lane do not occupy destination ticks.</small>}
      <dl className="variants-meter-scope" aria-label="Variant automation point lane copy draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Source lane</dt><dd>{draft.sourceLane.id}</dd><dd>revision {draft.sourceLane.revision}</dd></div><div><dt>Source owner</dt><dd>{sourceOwner?.name}</dd><dd>{sourceOwner?.id}</dd><dd>{sourceOwner?.kind} · revision {sourceOwner?.revision}</dd></div>
        <div><dt>Destination lane</dt><dd>{draft.destinationLane.id}</dd><dd>revision {draft.destinationLane.revision}</dd></div><div><dt>Destination owner</dt><dd>{destinationOwner?.name}</dd><dd>{destinationOwner?.id}</dd><dd>{destinationOwner?.kind} · revision {destinationOwner?.revision}</dd></div>
        <div><dt>Source target</dt><dd>{targetLabel(draft.sourceLane)}</dd></div><div><dt>Destination target</dt><dd>{targetLabel(draft.destinationLane)}</dd></div>
        {capturedSourceNative && <><div><dt>Source zone static level</dt><dd>{capturedSourceNative.current} dB</dd></div><div><dt>Source zone binding</dt><dd>{capturedSourceNative.label}</dd><dd>{capturedSourceNative.zone.automation!.id}</dd></div></>}
        {capturedDestinationNative && <><div><dt>Destination zone static level</dt><dd>{capturedDestinationNative.current} dB</dd></div><div><dt>Destination zone binding</dt><dd>{capturedDestinationNative.label}</dd><dd>{capturedDestinationNative.zone.automation!.id}</dd></div></>}
        <div><dt>Selected points</dt><dd>{draft.pointIds.length}</dd></div>
        <div><dt>Source native range</dt><dd>{transfer?.sourceRange.min} to {transfer?.sourceRange.max} {transfer?.sourceRange.unit}</dd></div><div><dt>Destination native range</dt><dd>{transfer?.destinationRange.min} to {transfer?.destinationRange.max} {transfer?.destinationRange.unit}</dd></div>
        <div><dt>Source point start</dt><dd>{Math.min(...draft.points.map(point => point.tick))}</dd></div><div><dt>Source point end</dt><dd>{Math.max(...draft.points.map(point => point.tick))}</dd></div>
        <div><dt>Authored absolute destination</dt><dd>{preview?.destinationTick ?? 'Enter a destination tick'}</dd></div><div><dt>Maximum safe destination</dt><dd>{Number.MAX_SAFE_INTEGER - (Math.max(...draft.points.map(point => point.tick)) - Math.min(...draft.points.map(point => point.tick)))}</dd></div>
        <div><dt>Proposed copy start</dt><dd>{preview?.proposedStartTick ?? 'Enter a destination tick'}</dd></div><div><dt>Proposed copy end</dt><dd>{preview?.proposedEndTick ?? 'Enter a destination tick'}</dd></div>
        <div><dt>New copied points</dt><dd>{draft.pointIds.length}</dd></div><div><dt>Unchanged source points</dt><dd>{draft.sourceLane.points.length}</dd></div><div><dt>Unchanged destination points</dt><dd>{draft.destinationLane.points.length}</dd></div>
        <div><dt>Existing point metadata updates</dt><dd>0</dd></div><div><dt>New point revision</dt><dd>0 · HUMAN when saved</dd></div>
        <div><dt>Canonical destination lane revision steps when saved</dt><dd>{draft.pointIds.length}</dd></div>
      </dl>
      <div aria-label="Chosen variant automation point lane copy originals">
        <RecordedOriginal row={draft.sourceLane} label="Chosen recorded automation lane copy source lane" open />
        <RecordedOriginal row={draft.destinationLane} label="Chosen recorded automation lane copy destination lane" />
        <RecordedOriginal row={{ source: sourceOwner, destination: destinationOwner }} label="Chosen recorded automation lane copy owners" />
        <RecordedOriginal row={{ source: sourceTarget, destination: destinationTarget }} label="Recorded automation lane copy targets" />
        <RecordedOriginal row={{ source: sourceDevice ?? null, destination: destinationDevice ?? null }} label="Recorded automation lane copy devices or none" />
        <RecordedOriginal row={{ source: capturedSourceNative ? null : sourceParameter ?? null, destination: capturedDestinationNative ? null : destinationParameter ?? null }} label="Recorded automation lane copy parameter descriptors or none" />
        <RecordedOriginal row={draft.pointIds} label="Captured lane copy source automation point IDs" />
        <RecordedOriginal row={draft.points} label="Captured lane copy selected automation point originals" />
      </div>
      <RecordedOriginal row={{ source: transfer?.sourceParameter, destination: transfer?.destinationParameter, sourceRange: transfer?.sourceRange, destinationRange: transfer?.destinationRange }} label="Captured automation lane copy native transfer ranges" />
      <details className="variants-text-detail"><summary>Recorded source and proposed automation point lane copy</summary><div aria-label="Captured automation point lane copy preview">
        {preview ? <><RecordedOriginal row={preview} label="Derived automation point lane copy scope" />
          {preview.proposedPoints.map(point => { const values = preview.linkedValues.find(row => row.sourcePointId === point.sourcePointId)!; return <Fragment key={point.sourcePointId}>{scoped && <small aria-label={'Native lane copy values ' + point.sourcePointId}>Source {nativeText(values.sourceNativeValue)} {preview.sourceRange.unit} → destination {nativeText(values.destinationNativeValue)} {preview.destinationRange.unit}</small>}<RecordedOriginal row={{ sourcePointId: point.sourcePointId, source: draft.points.find(row => row.id === point.sourcePointId), proposed: point, values }} label={'Linked automation lane copy point ' + point.sourcePointId} /></Fragment>; })}</> : <small>Enter an absolute destination to review exact source and proposed copy values.</small>}
        <small>Linked rows retain full source originals, exact proposed tick/curve/optional tension and both source/destination normalized and native values. Differing device ranges convert native values without clamping; equal ranges preserve normalized values exactly. Source IDs identify recorded originals; new copy identities are created on save. Caller IDs, canonical saved source order and recorded/copy result-order roles remain distinct. Source and existing destination point metadata stays unchanged; each copy uses one destination lane revision step.</small>
      </div></details>
      {draft.context.automation.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.context.automation.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone lane copy originals">{draft.context.automation.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Source and destination native rows use 12 significant digits for display only; stored point and preview data keep their full precision. Zone level uses its independent fixed range; shared Sampler gain still adds. Abrupt changes may click.</small>}
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point lane copy proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete automation point lane copy originals</summary><div aria-label="Captured variant automation point lane copy content">
        {(['lanes', 'tracks', 'devices'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {draft.context.automation[kind].length} originals</summary>
          {draft.context.automation[kind].map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
        <RecordedOriginal row={draft.context.transferTargets} label="Captured complete automation lane transfer capabilities" />
        <RecordedOriginal row={{ trackOrder: draft.context.automation.trackOrder, masterId: draft.context.automation.masterId }} label="Captured automation root order and master binding" />
      </div></details>
      {unavailable && <small role="status" aria-label="Captured automation point lane copy availability">This comparison cannot recapture the same lane pair and source IDs with complete ownership, supported transfer parameters and fitting native values. Compare again, or Cancel to choose another pair.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.copiedPointCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant automation point lane copy proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant automation point lane copy draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point lane copy draft feedback" aria-live="polite">{message}</p>}
  </>;
}
