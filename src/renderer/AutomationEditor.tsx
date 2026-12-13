import { useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent } from 'react';
import type { AIMuseProject, AutomationLane, AutomationPoint, ProjectTransaction, Track } from '@aimuse/core';
import { automationReader, orderedAutomationPoints } from '../../packages/core/src/automation';
import type { TimelineSelection } from '../common/contracts';
import { entity, makeTrackAutomation, SNAP_OPTIONS, transaction, type UiEditOptions } from './editor-helpers';
import { CommitNumberInput } from './CommitControls';
import { useAutomationGesture, type AutomationEditGate } from './use-automation-gesture';
import type { HumanEditLease } from './human-edit-lease';
import { automationExtent, automationWindowPlot, boundAutomationWindow, centerAutomationWindow, zoomAutomationWindow, type AutomationWindow } from './automation-view';
import { useAutomationSelection } from './use-automation-selection';
import { useAutomationClipboard } from './use-automation-clipboard';
import { automationGridLines, automationPointerTick } from './automation-grid';
import { AutomationDuplication } from './AutomationDuplication';
import { AutomationScaling } from './AutomationScaling';
import { captureAutomationScale, type AutomationScaleSource } from './automation-scaling';
import { captureAutomationPhrase, type AutomationPhrase } from './automation-duplication';
import { automationPointsDelete, automationPointsEdit } from './automation-groups';
import { automationPointEdit, automationPointUpsert, type AutomationPointValues } from './automation-edits';
import { automationParameter, automationDisplayValue, automationNormalizedValue, guardAutomationDevice, makeDeviceAutomation, deviceAutomationTargets, type AutomationParameter } from './automation-parameter';

interface Props {
  project: AIMuseProject;
  selection?: TimelineSelection;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  notify(message: string): void;
}

export function AutomationEditor(props: Props) {
  return <AutomationEditorContents key={props.project.id} {...props} />;
}

const name = (lane: AutomationLane, project: AIMuseProject) => automationParameter(project, lane.trackId, lane.target)?.label ?? (lane.target.kind === 'device' ? `Unavailable: ${lane.target.samplerZoneId !== undefined ? 'Sampler zone ' + lane.target.samplerZoneId + ' · ' : ''}${lane.target.parameterId}` : 'Automation');

function AutomationEditorContents({ project, selection, onApply, notify }: Props) {
  const [chosenTrack, setChosenTrack] = useState<string>();
  const tracks = Object.values(project.tracks).filter(track => track.kind !== 'folder');
  const track = tracks.find(track => track.id === (chosenTrack ?? selection?.trackIds[0])) ?? tracks[0];
  return track ? <AutomationTrackEditor key={track.id} project={project} selection={selection} onApply={onApply} notify={notify} track={track} tracks={tracks} onChooseTrack={setChosenTrack} /> : <div className="automation-editor">No track available for automation.</div>;
}

function AutomationTrackEditor({ project, selection, onApply, notify, track, tracks, onChooseTrack }: Props & { track: Track; tracks: Track[]; onChooseTrack(id: string): void }) {
  const [chosenLane, setChosenLane] = useState<string>(); const [pointId, setPointId] = useState<string>();
  const commandPending = useRef(false); const selectionPending = useRef(false); const clipboardOwner = useRef<object | undefined>(undefined); const gestureOwner = useRef<HumanEditLease | undefined>(undefined);
  const [commandBusy, setCommandBusy] = useState(false); const [gestureBusy, setGestureBusy] = useState(false); const [resetKey, setResetKey] = useState(0);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [clipboardBusy, setClipboardBusy] = useState(false);
  const busy = commandBusy || gestureBusy || clipboardBusy; const blocked = () => commandPending.current || selectionPending.current || Boolean(clipboardOwner.current) || Boolean(gestureOwner.current);
  const gate: AutomationEditGate = { commandPending, gestureOwner, selectionPending, clipboardOwner, onClipboardBusy: setClipboardBusy, onBusy: setGestureBusy };
  const apply = async (edit: ProjectTransaction, fromGesture = false, fromClipboard?: object) => {
    if (fromClipboard && clipboardOwner.current !== fromClipboard) return false;
    if (commandPending.current || selectionPending.current || clipboardOwner.current && clipboardOwner.current !== fromClipboard || !fromGesture && gestureOwner.current) return false;
    commandPending.current = true; setCommandBusy(true);
    try { return await onApply(edit, { preserveRevisions: true }); }
    catch (cause) { if (alive.current) notify(cause instanceof Error ? cause.message : String(cause)); return false; }
    finally { commandPending.current = false; if (alive.current) { setCommandBusy(false); setResetKey(key => key + 1); } }
  };
  const lanes = Object.values(project.automationLanes).filter(lane => lane.trackId === track?.id);
  const lane = lanes.find(lane => lane.id === chosenLane) ?? lanes[0];
  const parameter = lane && automationParameter(project, lane.trackId, lane.target);
  const deviceTargets = deviceAutomationTargets(project, track.id);
  const addDeviceLane = async (key: string) => {
    if (blocked()) return;
    const selected = deviceTargets.find(candidate => candidate.parameter.key === key); if (!selected) { notify('The device parameter changed. Select it again.'); return; }
    const existing = lanes.find(candidate => candidate.target.kind === 'device' && candidate.target.deviceId === selected.target.deviceId && candidate.target.parameterId === selected.target.parameterId && candidate.target.samplerZoneId === selected.target.samplerZoneId);
    if (existing) { setChosenLane(existing.id); setPointId(undefined); return; }
    const added = makeDeviceAutomation(project, track.id, selected.target), label = `Add ${selected.parameter.label} automation`;
    if (await apply(guardAutomationDevice(transaction(project, label.length <= 500 ? label : 'Add device automation', [{ kind: 'automation.lane.add', lane: added }]), selected.parameter)) && alive.current) { setChosenLane(added.id); setPointId(added.pointOrder[0]); }
  };
  const addLane = async (parameter: 'gainDb' | 'pan') => {
    if (blocked()) return;
    const existing = lanes.find(lane => lane.target.kind === 'track' && lane.target.parameter === parameter);
    const label = parameter === 'gainDb' ? 'volume' : 'pan';
    if (existing) { setChosenLane(existing.id); setPointId(undefined); return; }
    const added = makeTrackAutomation(project, track.id, parameter);
    if (await apply(transaction(project, `Add track ${label} automation`, [{ kind: 'automation.lane.add', lane: added }])) && alive.current) {
      setChosenLane(added.id); setPointId(added.pointOrder[0]);
      if (parameter === 'gainDb' && (track.gainDb < -60 || track.gainDb > 12)) notify('Volume automation spans −60 to +12 dB; the first point was placed at the nearest limit.');
    }
  };
  return <div className="automation-editor">
    <div className={`automation-toolbar${deviceTargets.length ? ' with-devices' : ''}`}>
      <label>Track <select aria-label="Automation track" value={track.id} disabled={commandBusy} onChange={event => { if (!commandPending.current) onChooseTrack(event.target.value); }}>{tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}</select></label>
      <button aria-label="Add track volume automation" disabled={busy} onClick={() => void addLane('gainDb')}>＋ Volume</button>
      <button aria-label="Add track pan automation" disabled={busy} onClick={() => void addLane('pan')}>＋ Pan</button>
      {deviceTargets.length > 0 && <select className="automation-device-add" aria-label="Add device automation" title="Create or select Utility, EQ, Saturator, Limiter, Gate, Compressor, Delay, Chorus, Reverb, SoundFont, Sampler, Drum Rack or Muse Synth automation" value="" disabled={busy} onChange={event => void addDeviceLane(event.target.value)}><option value="" disabled>＋ Device</option>{deviceTargets.map(({ parameter }) => <option key={parameter.key} value={parameter.key}>{parameter.label}</option>)}</select>}
      {lane && <label>{!deviceTargets.length && 'Lane'}<select className={deviceTargets.length ? 'automation-device-lane' : undefined} aria-label="Automation lane" title={name(lane, project)} value={lane.id} disabled={commandBusy} onChange={event => { if (!commandPending.current) { setChosenLane(event.target.value); setPointId(undefined); } }}>{lanes.map(lane => <option key={lane.id} value={lane.id}>{name(lane, project)}</option>)}</select></label>}
      {lane && <button aria-label="Bypass automation lane" aria-pressed={lane.bypassed === true} title="Skip this lane during playback while keeping its points" disabled={busy} onClick={() => void apply(transaction(project, lane.bypassed ? 'Enable automation playback' : 'Bypass automation playback', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: !lane.bypassed }, expectedRevision: lane.revision }]))}>{lane.bypassed ? 'Bypassed' : 'Bypass'}</button>}
      {lane && <button disabled={busy} onClick={() => void apply(transaction(project, 'Toggle automation visibility', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { visible: !lane.visible }, expectedRevision: lane.revision }]))}>{lane.visible ? 'Hide in timeline' : 'Show in timeline'}</button>}
      {lane && <button aria-label="Delete lane" title="Delete this automation lane" disabled={busy} onClick={() => void apply(transaction(project, 'Delete automation lane', [{ kind: 'automation.lane.delete', laneId: lane.id, expectedRevision: lane.revision }]))}>{deviceTargets.length ? 'Delete' : 'Delete lane'}</button>}
    </div>
    {!lane ? <p className="automation-hint">Add volume, pan or an available device parameter to shape this track over time.</p> : !parameter ? <p className="automation-hint">This device parameter is unavailable for audible editing. Select a track volume/pan lane or an available Utility, EQ, Saturator, Limiter, Gate, Compressor, Delay, Chorus, Reverb, SoundFont, Sampler, Drum Rack or Muse Synth parameter.</p> : <AutomationLaneEditor key={`${lane.id}:${parameter.key}`} project={project} lane={lane} parameter={parameter} selection={selection} pointId={pointId} onSelectPoint={setPointId} onApply={edit => apply(edit)} onGestureApply={edit => apply(edit, true)} onClipboardApply={(edit, owner) => apply(edit, false, owner)} notify={notify} gate={gate} busy={busy} resetKey={resetKey} />}
  </div>;
}

function AutomationLaneEditor({ project, lane, parameter, selection, pointId, onSelectPoint, onApply: rawApply, onGestureApply: rawGestureApply, onClipboardApply: rawClipboardApply, notify, gate, busy, resetKey }: Props & {
  lane: AutomationLane; parameter: AutomationParameter; pointId?: string; onSelectPoint(id?: string): void;
  gate: AutomationEditGate; busy: boolean; resetKey: number; onGestureApply: Props['onApply']; onClipboardApply(edit: ProjectTransaction, owner: object): Promise<boolean>;
}) {
  const onApply: Props['onApply'] = (edit, options) => rawApply(guardAutomationDevice(edit, parameter), options);
  const onGestureApply: Props['onApply'] = (edit, options) => rawGestureApply(guardAutomationDevice(edit, parameter), options);
  const onClipboardApply = (edit: ProjectTransaction, owner: object) => rawClipboardApply(guardAutomationDevice(edit, parameter), owner);
  const [snapTicks, setSnapTicks] = useState(240);
  const [timeView, setTimeView] = useState<AutomationWindow>();
  const [duplication, setDuplication] = useState<{ lane: AutomationLane; phrase: AutomationPhrase; mode?: 'duplicate' | 'paste'; destination?: number }>();
  const [scaling, setScaling] = useState<AutomationScaleSource>();
  const pasteButton = useRef<HTMLButtonElement>(null); const duplicateButton = useRef<HTMLButtonElement>(null); const scaleButton = useRef<HTMLButtonElement>(null); const graphElement = useRef<HTMLDivElement>(null); const restoreFocus = useRef<'duplicate' | 'paste' | 'scale' | 'graph' | undefined>(undefined);
  useEffect(() => { if (!duplication && !scaling && restoreFocus.current) { (restoreFocus.current === 'duplicate' ? duplicateButton : restoreFocus.current === 'paste' ? pasteButton : restoreFocus.current === 'scale' ? scaleButton : graphElement).current?.focus(); restoreFocus.current = undefined; } }, [duplication, scaling]);
  const [selectionIds, setSelectionIds] = useState<string[]>();
  const selectedIds = (selectionIds ?? (pointId ? [pointId] : [])).filter(id => Boolean(lane.points[id]));
  const focusedId = selectedIds.includes(pointId ?? '') ? pointId : selectedIds.at(-1);
  const selectPoint = (id?: string, preserve = false) => {
    base.current = undefined;
    setSelectionIds(previous => { const ids = previous ?? selectedIds; return preserve && id && ids.includes(id) ? ids : id ? [id] : []; });
    onSelectPoint(id);
  };
  const points = orderedAutomationPoints(lane);
  const extent = automationExtent(project.settings.ppq, Object.values(project.clips), points);
  const pointGesture = useAutomationGesture({ project, lane, selectedIds, snapTicks, valueEditable: parameter.max > parameter.min, onApply: onGestureApply, onSelectPoint: id => selectPoint(id, true), notify, gate, onMoved: (moved, capturedView) => {
    if (timeView && (moved.tick < capturedView.startTick || moved.tick > capturedView.startTick + capturedView.durationTicks)) setTimeView(centerAutomationWindow(Math.max(extent, moved.tick), capturedView.durationTicks, moved.tick));
  } });
  const base = useRef<{ lane: AutomationLane; pointId: string; ids: string[] } | undefined>(undefined);
  const [fieldReset, setFieldReset] = useState(0);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const blocked = () => gate.commandPending.current || gate.selectionPending.current || Boolean(gate.clipboardOwner.current) || Boolean(gate.gestureOwner.current) || Boolean(duplication) || Boolean(scaling);
  const gesture = pointGesture.gesture;
  const point = lane.points[focusedId ?? ''];
  const view = gesture?.view ?? boundAutomationWindow(extent, timeView);
  const endTick = view.startTick + view.durationTicks;
  const gridLines = automationGridLines(view, snapTicks);
  const shownLane = gesture ? { ...lane, points: { ...lane.points, ...Object.fromEntries(gesture.previewPoints.map(point => [point.id, point])) } } : lane;
  const visible = points.filter(point => point.tick >= view.startTick && point.tick <= endTick);
  const visibleIds = new Set(visible.map(point => point.id));
  const shownPoints = points.filter(point => { const shown = shownLane.points[point.id]; return shown.tick >= view.startTick && shown.tick <= endTick || gesture?.original.id === point.id; });
  const plot = automationWindowPlot(shownLane, view).map(({ tick, value }) => `${(tick - view.startTick) / view.durationTicks * 1000},${(1 - value) * 100}`).join(' ');
  const navigate = (next?: AutomationWindow) => { if (!blocked()) setTimeView(next); };
  const capture = () => { base.current = point ? { lane, pointId: point.id, ids: [...selectedIds] } : undefined; };
  const update = async (changes: Partial<AutomationPointValues>) => {
    if (blocked()) return;
    const snapshot = base.current ?? (point ? { lane, pointId: point.id, ids: [...selectedIds] } : undefined); if (!snapshot) return;
    try { const operations = snapshot.ids.length > 1 ? automationPointsEdit(snapshot.lane, snapshot.ids, snapshot.pointId, changes) : [automationPointEdit(snapshot.lane, snapshot.pointId, changes)]; if (operations.length) await onApply(transaction(project, snapshot.ids.length > 1 ? 'Edit automation points' : 'Edit automation point', operations)); }
    catch (cause) { if (alive.current) notify(cause instanceof Error ? cause.message : String(cause)); }
    finally { base.current = undefined; if (alive.current) setFieldReset(key => key + 1); }
  };
  const upsert = async (updated: AutomationPoint) => {
    if (blocked()) return;
    try { if (await onApply(transaction(project, 'Edit automation point', [automationPointUpsert(lane, updated)])) && alive.current) selectPoint(updated.id); }
    catch (cause) { if (alive.current) notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const addPoint = (tick: number, value?: number) => {
    if (blocked()) return;
    const rounded = Math.max(0, Math.round(tick));
    const existing = points.find(point => point.tick === rounded);
    if (existing && value === undefined) { selectPoint(existing.id); return; }
    void upsert({ ...(existing ?? { ...entity('automation-point'), curve: 'linear' as const }), tick: rounded, value: parameter.max === parameter.min ? existing?.value ?? 0 : Math.max(0, Math.min(1, value ?? automationReader(lane)(rounded) ?? automationNormalizedValue(parameter, parameter.current))) });
  };
  const selectMany = (ids: string[], focus = ids.at(-1)) => { if (!blocked()) { base.current = undefined; setSelectionIds(ids); onSelectPoint(focus); } };
  const rectangle = useAutomationSelection(`${project.id}:${lane.id}:${lane.revision}:${view.startTick}:${view.durationTicks}:${Boolean(duplication)}:${Boolean(scaling)}`, selectedIds, ids => selectMany(ids), gate);
  const previewIds = rectangle.gesture?.preview ?? selectedIds;
  const selectClick = (id: string, mode: 'range' | 'toggle' | 'preserve') => {
    if (blocked()) return;
    if (mode === 'toggle') selectMany(selectedIds.includes(id) ? selectedIds.filter(selected => selected !== id) : [...selectedIds, id], selectedIds.includes(id) ? selectedIds.filter(selected => selected !== id).at(-1) : id);
    else if (mode === 'range' && focusedId) { const from = points.findIndex(point => point.id === focusedId); const to = points.findIndex(point => point.id === id); selectMany([...new Set([...selectedIds, ...points.slice(Math.min(from, to), Math.max(from, to) + 1).map(point => point.id)])], id); }
    else selectPoint(id, true);
  };
  const remove = async () => {
    if (blocked() || !selectedIds.length) return;
    try { if (await onApply(transaction(project, selectedIds.length > 1 ? 'Delete automation points' : 'Delete automation point', automationPointsDelete(lane, selectedIds))) && alive.current) selectPoint(); }
    catch (cause) { if (alive.current) notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const openDuplicate = () => {
    if (blocked() || duplication) return;
    try { setDuplication({ lane, phrase: captureAutomationPhrase(lane, selectedIds) }); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const openScaling = () => {
    if (blocked()) return;
    try { setScaling(captureAutomationScale(lane, selectedIds, parameter)); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const clipboard = useAutomationClipboard({ project, lane, ids: selectedIds, blocked, gate, notify, onCutApply: onClipboardApply, onCut: ids => { base.current = undefined; setSelectionIds(previous => (previous ?? selectedIds).filter(id => !ids.includes(id))); onSelectPoint(undefined); graphElement.current?.focus(); }, onPaste: (capturedLane, phrase) => setDuplication({ lane: capturedLane, phrase, mode: 'paste', destination: selection?.startTick ?? view.startTick }) });
  const clipboardEvent = (event: ReactClipboardEvent<HTMLDivElement>, action: 'copy' | 'paste' | 'cut') => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches('.automation-graph, .automation-point')) return;
    event.preventDefault(); event.stopPropagation(); void clipboard.action(action);
  };
  const navigationBusy = busy || Boolean(duplication) || Boolean(scaling) || Boolean(rectangle.gesture);
  const { lockStatus } = pointGesture;
  const protection = <div className="automation-lock-row">
        {lockStatus && <span className="automation-lock-status" role="status" aria-label="Automation edit protection">
          {lockStatus.phase === 'grace' ? `Automation edit protected · ${lockStatus.secondsRemaining}s` : lockStatus.phase === 'acquiring' ? 'Acquiring automation edit lock…' : lockStatus.phase === 'committing' ? 'Saving protected automation edit…' : 'Automation edit lock active'}
          <button aria-label="Release automation edit lock now" disabled={lockStatus.phase === 'committing'} onClick={pointGesture.releaseLock}>{lockStatus.phase === 'grace' ? 'Release now' : 'Cancel'}</button>
        </span>}
        <span className="automation-time-range" role="status" aria-label="Automation time range">Ticks {view.startTick}–{endTick}</span>
      </div>;
  return <>
      <div className="automation-navigation">
        <button aria-label="Previous automation page" disabled={navigationBusy || view.startTick === 0} onClick={() => navigate(boundAutomationWindow(extent, { ...view, startTick: view.startTick - view.durationTicks }))}>‹</button>
        <button aria-label="Next automation page" disabled={navigationBusy || endTick >= extent} onClick={() => navigate(boundAutomationWindow(extent, { ...view, startTick: Math.min(extent, endTick) }))}>›</button>
        <button aria-label="Zoom out automation" disabled={navigationBusy || view.durationTicks >= extent} onClick={() => navigate(zoomAutomationWindow(extent, view, 2, project.settings.ppq, point?.tick))}>−</button>
        <button aria-label="Zoom in automation" disabled={navigationBusy || view.durationTicks <= Math.max(1, Math.round(project.settings.ppq / 4))} onClick={() => navigate(zoomAutomationWindow(extent, view, 0.5, project.settings.ppq, point?.tick))}>+</button>
        <button aria-label={selectedIds.length > 1 ? "Focus selected automation points" : "Focus selected automation point"} disabled={navigationBusy || !point} onClick={() => { if (point) { const ticks = selectedIds.map(id => lane.points[id].tick); const first = ticks.reduce((first, tick) => Math.min(first, tick), Number.MAX_SAFE_INTEGER); const last = ticks.reduce((last, tick) => Math.max(last, tick), 0); navigate(centerAutomationWindow(extent, selectedIds.length > 1 ? Math.min(extent, last - first + project.settings.ppq) : Math.min(view.durationTicks, project.settings.ppq), first + (last - first) / 2)); } }}>Focus</button>
        <button aria-label="Fit automation" disabled={navigationBusy} onClick={() => navigate()}>Fit</button>
        <button aria-label="Select all automation points" disabled={navigationBusy || !points.length} onClick={() => selectMany(points.map(point => point.id), point?.id ?? points[0]?.id)}>All</button>
        <button aria-label="Clear automation point selection" disabled={navigationBusy || !selectedIds.length} onClick={() => selectMany([])}>Clear</button>
        <button ref={duplicateButton} aria-label="Duplicate selected automation points" aria-expanded={Boolean(duplication && duplication.mode !== 'paste')} disabled={navigationBusy || !selectedIds.length} onClick={openDuplicate}>Duplicate</button>
        <button ref={scaleButton} aria-label="Scale selected automation points" aria-expanded={Boolean(scaling)} disabled={navigationBusy || !selectedIds.length} onClick={openScaling}>Scale</button>
        <label className="automation-snap" title="Placement snaps to project tick zero; dragging snaps the change, shortened at bounds. Shift-arrows move one tick. Dense views omit intermediate lines; Off uses exact ticks without grid lines.">Snap <select aria-label="Automation snap" value={snapTicks} disabled={navigationBusy} onChange={event => { const next = Number(event.target.value); if (!blocked() && SNAP_OPTIONS.some(([ticks]) => ticks === next)) setSnapTicks(next); }}>{SNAP_OPTIONS.map(([ticks, label]) => <option key={ticks} value={ticks}>{label}</option>)}</select></label>
        <button aria-label="Copy selected automation points" title="Copy selected points · Ctrl/⌘ C" disabled={navigationBusy || !selectedIds.length} onClick={() => void clipboard.action('copy')}>{clipboard.busy === 'copy' ? 'Copying…' : 'Copy'}</button>
        <button ref={pasteButton} aria-label="Paste automation points" title="Paste into a matching parameter; device values retain their units · Ctrl/⌘ V" aria-expanded={duplication?.mode === 'paste'} disabled={navigationBusy} onClick={() => void clipboard.action('paste')}>{clipboard.busy === 'paste' ? 'Reading…' : 'Paste'}</button>
        <button aria-label="Cut selected automation points" title="Copy, then remove selected points · Ctrl/⌘ X" disabled={navigationBusy || !selectedIds.length} onClick={() => void clipboard.action('cut')}>{clipboard.busy === 'cut' ? 'Cutting…' : 'Cut'}</button>
      </div>
      {scaling ? <><AutomationScaling project={project} lane={lane} source={scaling} externalBusy={busy} onApply={onApply} onCancel={() => { restoreFocus.current = 'scale'; setScaling(undefined); }} onScaled={scaled => {
        setSelectionIds(scaled.map(point => point.id)); onSelectPoint(scaled[0].id);
        const first = Math.min(...scaled.map(point => point.tick)); const last = Math.max(...scaled.map(point => point.tick));
        const nextExtent = automationExtent(project.settings.ppq, Object.values(project.clips), points.map(point => scaled.find(updated => updated.id === point.id) ?? point));
        setTimeView(centerAutomationWindow(nextExtent, Math.min(nextExtent, Math.max(Math.min(view.durationTicks, project.settings.ppq * 4), last - first + project.settings.ppq)), first + (last - first) / 2));
        restoreFocus.current = 'graph'; setScaling(undefined);
      }} />{protection}</> : duplication ? <><AutomationDuplication project={project} lane={lane} capturedLane={duplication.lane} phrase={duplication.phrase} mode={duplication.mode} initialDestination={duplication.destination} onApply={onApply} onCancel={() => { restoreFocus.current = duplication.mode === 'paste' ? 'paste' : 'duplicate'; setDuplication(undefined); }} onAdded={copied => {
        setSelectionIds(copied.map(point => point.id)); onSelectPoint(copied[0].id);
        const first = copied.reduce((tick, point) => Math.min(tick, point.tick), Number.MAX_SAFE_INTEGER); const last = copied.reduce((tick, point) => Math.max(tick, point.tick), 0);
        const nextExtent = automationExtent(project.settings.ppq, Object.values(project.clips), [...points, ...copied]);
        setTimeView(centerAutomationWindow(nextExtent, Math.min(nextExtent, Math.max(Math.min(view.durationTicks, project.settings.ppq * 4), last - first + project.settings.ppq)), first + (last - first) / 2));
        restoreFocus.current = 'graph'; setDuplication(undefined);
      }} />{protection}</> : <><p className="automation-hint" role="status" aria-label="Automation playback state">{lane.bypassed ? 'Lane playback bypassed. Points stay editable.' : parameter.deviceBypassed ? 'Device playback bypassed. Points stay editable.' : parameter.min === parameter.max ? 'This parameter has a fixed value. Timing and curves stay editable.' : 'Drag blank area: select · Double-click: add · Shift-click: range · Ctrl/⌘-click: toggle · arrows: move · Shift-arrows: fine time / larger value'}</p>{parameter.hint && <p className="automation-hint" aria-label="Automation parameter behavior">{parameter.hint}</p>}
      <div ref={graphElement} className={`automation-graph${lane.bypassed || parameter.deviceBypassed ? ' bypassed' : ''}`} role="group" aria-label={`${parameter.label} automation curve`} tabIndex={0} onCopy={event => clipboardEvent(event, 'copy')} onPaste={event => clipboardEvent(event, 'paste')} onCut={event => clipboardEvent(event, 'cut')} onPointerDownCapture={rectangle.pointerDownCapture} onPointerDown={rectangle.begin} onPointerMove={rectangle.move} onPointerUp={rectangle.end} onPointerCancel={rectangle.cancelPointer} onLostPointerCapture={rectangle.cancelPointer} onClickCapture={rectangle.click} onKeyDown={key => {
        if (key.defaultPrevented || key.nativeEvent.isComposing || key.altKey) return;
        if ((key.ctrlKey || key.metaKey) && !key.shiftKey && ['c', 'v', 'x'].includes(key.key.toLowerCase())) { key.preventDefault(); key.stopPropagation(); if (!key.repeat) void clipboard.action(key.key.toLowerCase() === 'c' ? 'copy' : key.key.toLowerCase() === 'x' ? 'cut' : 'paste'); return; }
        if (blocked()) return;
        if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === 'a') { key.preventDefault(); key.stopPropagation(); if (!key.repeat) selectMany(points.map(point => point.id), point?.id ?? points[0]?.id); }
        else if (!key.ctrlKey && !key.metaKey && ['Delete', 'Backspace', 'Escape'].includes(key.key)) { key.preventDefault(); key.stopPropagation(); if (!key.repeat) { if (key.key === 'Escape') selectMany([]); else void remove(); } }
      }} onDoubleClick={event => {
        if (blocked() || !rectangle.canDraw()) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        try { addPoint(automationPointerTick(view, (event.clientX - bounds.left) / bounds.width, snapTicks), Math.max(0, Math.min(1, 1 - (event.clientY - bounds.top) / bounds.height))); }
        catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
      }}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">{gridLines.map(line => <line key={line.tick} data-grid-tick={line.tick} className={`automation-grid-line${line.tick % (project.settings.ppq * 4) === 0 ? ' major' : ''}`} x1={line.x} x2={line.x} y1="0" y2="100" />)}<polyline points={plot} /></svg>
        {shownPoints.map(point => {
          const shown = shownLane.points[point.id];
          return <button key={point.id} data-automation-point-id={point.id} className={`automation-point${previewIds.includes(point.id) ? ' selected' : ''}${gesture?.originals.some(original => original.id === point.id) ? ' dragging' : ''}`} style={{ left: `${Math.max(0, Math.min(100, (shown.tick - view.startTick) / view.durationTicks * 100))}%`, bottom: `${shown.value * 100}%` }} aria-label={`Point at tick ${point.tick}`} aria-pressed={previewIds.includes(point.id)} aria-current={point.id === focusedId ? 'true' : undefined} aria-disabled={busy && gesture?.original.id !== point.id} title={`${shown.tick}: ${automationDisplayValue(parameter, shown.value)} ${parameter.unit}`} onPointerDown={event => pointGesture.begin(event, point, view)} onPointerMove={pointGesture.move} onPointerUp={pointGesture.end} onPointerCancel={pointGesture.cancel} onLostPointerCapture={pointGesture.cancel} onDoubleClick={event => event.stopPropagation()} onClick={event => selectClick(point.id, event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'range' : 'preserve')} onKeyDown={key => {
            if (key.altKey || key.ctrlKey || key.metaKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key.key)) return;
            key.preventDefault(); key.stopPropagation(); if (key.repeat) return;
            const ticks = (key.key === 'ArrowLeft' ? -1 : key.key === 'ArrowRight' ? 1 : 0) * (key.shiftKey ? 1 : snapTicks);
            const value = (key.key === 'ArrowUp' ? 1 : key.key === 'ArrowDown' ? -1 : 0) * (parameter.max > parameter.min ? parameter.step / (parameter.max - parameter.min) : 0) * (key.shiftKey ? 10 : 1);
            pointGesture.nudge(key.currentTarget, point, ticks, value, view);
          }} />;
        })}
        {rectangle.gesture?.moved && <div className="automation-selection-rectangle" aria-hidden="true" style={{ left: rectangle.gesture.rect.left, top: rectangle.gesture.rect.top, width: rectangle.gesture.rect.right - rectangle.gesture.rect.left, height: rectangle.gesture.rect.bottom - rectangle.gesture.rect.top }} />}
      </div>
      {protection}
      <div className="automation-point-controls" key={selectedIds.join(',') || 'none'}>
        {gesture?.phase === 'preview' ? <span role="status" aria-label="Automation drag preview">Preview: tick {gesture.preview.tick} · {automationDisplayValue(parameter, gesture.preview.value)} {parameter.unit === 'Pan' ? 'pan' : parameter.unit}. {gesture.originals.length > 1 ? `${gesture.originals.length} points. ` : ''}Release to apply; Escape to cancel.</span> : <><button disabled={busy} onClick={() => {
          if (blocked()) return;
          let tick = selection?.startTick !== undefined && selection.startTick >= view.startTick && selection.startTick <= endTick ? selection.startTick : (visible.at(-1)?.tick ?? view.startTick - project.settings.ppq) + project.settings.ppq;
          while (Number.isSafeInteger(tick) && points.some(point => point.tick === tick)) tick += project.settings.ppq;
          addPoint(tick);
        }}>Add point</button>
        {point ? <>
          <label>Tick <CommitNumberInput aria-label="Automation point tick" value={point.tick} min={0} max={Number.MAX_SAFE_INTEGER} step={1} disabled={busy} resetKey={resetKey + fieldReset} onFocus={capture} onCommit={tick => void update({ tick: Math.round(tick) })} /></label>
          <label>{parameter.unit} <CommitNumberInput aria-label="Automation point value" value={automationDisplayValue(parameter, point.value)} min={parameter.min} max={parameter.max} step={parameter.step} disabled={busy || parameter.min === parameter.max} resetKey={resetKey + fieldReset} onFocus={capture} onCommit={value => void update({ value: automationNormalizedValue(parameter, value) })} /></label>
          <label>Curve <select aria-label="Automation point curve" value={point.curve} disabled={busy} onFocus={capture} onChange={event => void update({ curve: event.target.value as AutomationPoint['curve'] })}><option value="hold">Hold</option><option value="linear">Linear</option><option value="bezier">Bezier</option></select></label>
          {point.curve === 'bezier' && <label>Tension <CommitNumberInput aria-label="Automation tension" value={point.tension ?? 0} min={-1} max={1} step={0.1} disabled={busy} resetKey={resetKey + fieldReset} onFocus={capture} onCommit={tension => void update({ tension })} /></label>}
          <button disabled={busy} onClick={() => void remove()}>{selectedIds.length > 1 ? 'Delete points' : 'Delete point'}</button>
        </> : <span>Select a point for exact values.</span>}</>}
      </div>
      <p className="automation-hint" role="status" aria-label="Automation point visibility">{selectedIds.length > 1 ? `${selectedIds.length} selected (${selectedIds.filter(id => !visibleIds.has(id)).length} offscreen). ${selectedIds.length > 512 ? 'Select up to 512 points for one edit.' : 'Fields show focus; time/value share limits; curve/tension apply to all.'}` : <>{visible.length} of {points.length} points shown. {point && (point.tick < view.startTick || point.tick > endTick) ? 'Selected point is outside this view; Focus reveals it.' : lane.target.kind === 'device' ? 'Before the first point, playback uses the static parameter.' : 'Before the first point, playback uses the static fader.'}</>}</p></>}
  </>;
}
