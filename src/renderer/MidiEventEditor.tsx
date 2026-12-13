import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { captureMidiEventPhrase, deleteMidiEvents } from './midi-event-phrase';
import { MidiEventPhrase, type MidiEventPhraseDraft } from './MidiEventPhrase';
import { MidiEventTransform } from './MidiEventTransform';
import { captureMidiEventTransform, type MidiEventTransformSource } from './midi-event-transform';
import { useMidiEventClipboard } from './use-midi-event-clipboard';
import type { AIMuseProject, MidiClip, MidiControlEvent, ProjectTransaction } from '@aimuse/core';
import { SOUNDFONT_CONTROLLERS } from '../common/soundfont-library';
import { CommitNumberInput } from './CommitControls';
import { entity, SNAP_OPTIONS, transaction, type UiEditOptions } from './editor-helpers';
import { timeGridLines } from './time-grid';
import { useMidiEventGesture } from './use-midi-event-gesture';
import { midiEventPointerPosition } from './midi-event-gesture';
import { useGraphSelection } from './use-graph-selection';
import { boundMidiEventWindow, centerMidiEventWindow, midiEventExtent, midiEventWindowPlot, zoomMidiEventWindow, type MidiEventWindow } from './midi-event-view';

type EventValues = Pick<MidiControlEvent, 'tick' | 'controller' | 'value' | 'channel'>;
const controllerNames: Record<number, string> = { 1: 'Modulation', 7: 'Volume', 10: 'Pan', 11: 'Expression', 64: 'Sustain' };
interface EventEditorProps { project: AIMuseProject; clip: MidiClip; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }

export function MidiEventEditor(props: EventEditorProps) {
  const [kind, setKind] = useState<'control' | 'bend'>('control');
  const pending = useRef(false); const owner = useRef<object | undefined>(undefined); const [busy, setBusy] = useState(false);
  return <div className="midi-event-editor">
    <EventProperties key={`${props.project.id}:${props.clip.id}:${kind}`} {...props} kind={kind} pending={pending} owner={owner} busy={busy} onBusy={setBusy} onKindChange={setKind} />
  </div>;
}

function EventProperties({ project, clip, kind, onApply, pending, owner, busy, onBusy, onKindChange }: EventEditorProps & { kind: 'control' | 'bend'; pending: { current: boolean }; owner: { current: object | undefined }; busy: boolean; onBusy(value: boolean): void; onKindChange(kind: 'control' | 'bend'): void }) {
  const [selectedId, setSelectedId] = useState(''); const [selectionIds, setSelectionIds] = useState<string[]>([]);
  const [phraseDraft, setPhraseDraft] = useState<MidiEventPhraseDraft>(); const [transformSource, setTransformSource] = useState<MidiEventTransformSource>();
  const formOpen = Boolean(phraseDraft || transformSource); const graphElement = useRef<HTMLDivElement>(null); const restoreGraph = useRef(false);
  useEffect(() => { if (!formOpen && restoreGraph.current) { restoreGraph.current = false; graphElement.current?.focus(); } }, [formOpen]);
  const selectionPending = useRef(false);
  const blocked = () => pending.current || selectionPending.current || formOpen;
  const select = (ids: string[], focus = ids.at(-1)) => { setSelectionIds(ids); setSelectedId(focus ?? ''); };
  const [timeView, setTimeView] = useState<MidiEventWindow>();
  const [snapTicks, setSnapTicks] = useState(240);
  const [draft, setDraft] = useState<EventValues>({ tick: 0, controller: 11, value: kind === 'control' ? 1 : 0, channel: 0 });
  const [resetKey, setResetKey] = useState(0); const [error, setError] = useState('');
  const base = useRef<{ clip: MidiClip; eventId?: string } | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const isControl = kind === 'control';
  const events = isControl ? clip.controlOrder.map(id => clip.controls[id]) : clip.pitchBendOrder.map(id => clip.pitchBends[id]);
  const selectedIds = selectionIds.filter(id => Boolean(isControl ? clip.controls[id] : clip.pitchBends[id]));
  const primaryId = selectedIds.includes(selectedId) ? selectedId : selectedIds.at(-1);
  const selected = primaryId ? (isControl ? clip.controls[primaryId] : clip.pitchBends[primaryId]) : undefined;
  const value: EventValues = selected ? { tick: selected.tick, value: selected.value, channel: selected.channel, controller: isControl ? clip.controls[selected.id].controller : 11 } : draft;
  const soundfont = project.tracks[clip.trackId]?.deviceIds.some(id => { const device = project.devices[id]; return device?.builtinKind === 'soundfont' && !device.bypassed; });
  const drumRack = project.tracks[clip.trackId]?.deviceIds.some(id => { const device = project.devices[id]; return device?.builtinKind === 'drum-rack' && !device.bypassed; });
  const controllers: readonly number[] = drumRack ? [7, 11] : soundfont ? SOUNDFONT_CONTROLLERS : [7, 11, 64];
  const supported = !isControl || controllers.includes(value.controller);
  const capture = () => { base.current = { clip, eventId: selected?.id }; };
  const choose = (id: string, toggle = false, preserve = false) => { if (!blocked()) { base.current = undefined; setError(''); const ids = toggle ? selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id] : preserve && selectedIds.includes(id) ? selectedIds : id ? [id] : []; select(ids, ids.includes(id) ? id : ids.at(-1)); } };
  const apply = async (edit: ProjectTransaction, completed?: () => void) => {
    if (pending.current || selectionPending.current) return false;
    const request = {}; owner.current = request; pending.current = true; onBusy(true); setError('');
    try {
      const done = await onApply(edit, { preserveRevisions: true });
      if (alive.current) { if (done) completed?.(); else setError('MIDI event edit was not saved. Review the current values and try again.'); }
      return done;
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)); return false; }
    finally {
      if (owner.current === request) { owner.current = undefined; pending.current = false; onBusy(false); }
      base.current = undefined; if (alive.current) setResetKey(previous => previous + 1);
    }
  };
  const update = (changes: Partial<EventValues>) => {
    if (blocked()) return;
    const snapshot = base.current ?? { clip, eventId: selected?.id };
    if (!snapshot.eventId) { setDraft(previous => ({ ...previous, ...changes })); base.current = undefined; return; }
    void apply(transaction(project, isControl ? 'Edit MIDI controller' : 'Edit pitch bend', [isControl
      ? { kind: 'midi.control.update', clipId: snapshot.clip.id, eventId: snapshot.eventId, changes, expectedRevision: snapshot.clip.revision }
      : { kind: 'midi.pitch-bend.update', clipId: snapshot.clip.id, eventId: snapshot.eventId, changes, expectedRevision: snapshot.clip.revision }]));
  };
  const insert = (values: EventValues, focusGraph = false) => {
    if (blocked() || !supported) return;
    const event = entity(isControl ? 'control' : 'bend');
    void apply(transaction(project, isControl ? 'Add MIDI controller' : 'Add pitch bend', [isControl
      ? { kind: 'midi.control.add', clipId: clip.id, event: { ...event, ...values }, expectedRevision: clip.revision }
      : { kind: 'midi.pitch-bend.add', clipId: clip.id, event: { ...event, tick: values.tick, value: values.value, channel: values.channel }, expectedRevision: clip.revision }]), () => { select([event.id]); if (focusGraph) graphElement.current?.focus(); });
  };
  const add = () => { if (!selected) insert(value); };
  const remove = () => {
    if (blocked() || !selectedIds.length) return;
    try { void apply(transaction(project, selectedIds.length === 1 ? 'Delete MIDI event' : 'Delete MIDI events', deleteMidiEvents(clip, kind, selectedIds)), () => select([])); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  // Sort by time only after applying a gesture preview, so newly tied ticks
  // still follow saved order rather than the points' previous chronological order.
  const storedPoints = (isControl ? clip.controlOrder.map(id => clip.controls[id]).filter(event => event.controller === value.controller) : clip.pitchBendOrder.map(id => clip.pitchBends[id])).filter(event => event.channel === value.channel);
  const extent = midiEventExtent(clip.durationTicks, storedPoints);
  const pointGesture = useMidiEventGesture({ project, clip, kind, selectedIds, snapTicks, pending, onBusy, onApply, onSelect: id => choose(id, false, true), notify: setError, onMoved: (position, capturedView) => {
    if (timeView && (position.tick < capturedView.startTick || position.tick > capturedView.startTick + capturedView.durationTicks)) setTimeView(centerMidiEventWindow(Math.max(extent, Math.min(Number.MAX_SAFE_INTEGER, position.tick + 1)), capturedView.durationTicks, position.tick));
  } });
  const { gesture, lockStatus } = pointGesture;
  const view = gesture?.view ?? boundMidiEventWindow(extent, timeView);
  const rectangle = useGraphSelection(JSON.stringify([project.id, clip.id, clip.revision, kind, value.channel, isControl ? value.controller : null, view.startTick, view.durationTicks, formOpen]), selectedIds, ids => { base.current = undefined; setError(''); select(ids); }, { selectionPending, blocked: () => pending.current || formOpen }, 'data-midi-event-id');
  const previewIds = rectangle.gesture?.preview ?? selectedIds;
  const locked = busy || formOpen || Boolean(rectangle.gesture);
  const endTick = view.startTick + view.durationTicks;
  const gridLines = timeGridLines(view, snapTicks);
  const movingEvents = new Map(gesture?.previews.map(event => [event.id, event]));
  const previewPoints = storedPoints.map(event => movingEvents.has(event.id) ? { ...event, ...movingEvents.get(event.id)! } : event);
  const windowPlot = midiEventWindowPlot(previewPoints, view);
  // Keep the keyboard target mounted at the edge until a saved off-page nudge is revealed.
  const activePoint = gesture && previewPoints.find(event => event.id === gesture.eventId);
  const points = activePoint && !windowPlot.visible.includes(activePoint) ? [...windowPlot.visible, activePoint] : windowPlot.visible;
  const y = (level: number) => isControl ? (1 - level) * 100 : (1 - level) * 50;
  const plot = windowPlot.plot.map(point => `${point.x},${y(point.value)}`);
  const navigate = (next?: MidiEventWindow) => { if (!blocked()) setTimeView(next); };
  const audibleLength = clip.loopEnabled ? clip.loopLengthTicks ?? clip.durationTicks : clip.durationTicks;
  const clipboard = useMidiEventClipboard({ project, clip, kind, ids: selectedIds, pending, owner, blocked, onBusy, onApply, notify: setError,
    onPaste: (captured, phrase) => { setError(''); setPhraseDraft({ clip: captured, phrase, mode: 'paste', destination: view.startTick }); },
    onCut: ids => { base.current = undefined; select(selectedIds.filter(id => !ids.includes(id))); graphElement.current?.focus(); },
  });
  const duplicate = () => {
    if (blocked()) return;
    try { const phrase = captureMidiEventPhrase(clip, kind, selectedIds); const end = Math.max(...selectedIds.map(id => (isControl ? clip.controls[id] : clip.pitchBends[id]).tick)); setError(''); setPhraseDraft({ clip: structuredClone(clip), phrase, mode: 'duplicate', destination: end + project.settings.ppq }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const transform = () => {
    if (blocked()) return;
    try { setTransformSource(captureMidiEventTransform(clip, kind, selectedIds)); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const selectGroup = (ids: string[]) => { if (!blocked()) { base.current = undefined; setError(''); select(ids); } };
  const textTarget = (target: EventTarget) => target instanceof HTMLElement && Boolean(target.closest('input,textarea,select,[contenteditable="true"]'));
  const clipboardEvent = (event: ClipboardEvent<HTMLDivElement>, action: 'copy' | 'cut' | 'paste') => { if (textTarget(event.target)) return; event.preventDefault(); event.stopPropagation(); void clipboard.action(action); };
  const shortcuts = (event: KeyboardEvent<HTMLDivElement>) => {
    if (textTarget(event.target) || event.nativeEvent.isComposing || event.altKey) return;
    const key = event.key.toLowerCase(); if (event.ctrlKey || event.metaKey) {
      if (!['a', 'c', 'v', 'x', 'd'].includes(key)) return; event.preventDefault(); event.stopPropagation(); if (event.repeat) return;
      if (key === 'a') selectGroup(events.map(event => event.id)); else if (key === 'd') duplicate(); else void clipboard.action(key === 'c' ? 'copy' : key === 'x' ? 'cut' : 'paste');
    } else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) remove(); }
  };

  const eventHelp = `${isControl ? drumRack ? 'Drum Rack renders CC7/11; one-shots ignore note-off and do not support CC64.' : soundfont ? 'SoundFont renders CC1, 7, 10, 11 and 64.' : 'Muse Synth, Sampler and the guide voice render CC7/11/64.' : soundfont ? 'Bend −1 to +1; 0 centers pitch. SoundFont follows its preset response.' : 'Bend −1 to +1; 0 centers pitch. Synth, Sampler, Drum Rack and guide use ±2 semitones.'} Values hold on the same channel; ticks are clip-relative.${isControl && value.controller === 64 && !drumRack ? ' Pedal: 64–127 down, 0–63 up. Clip/loop ends cut held voices.' : ''}`;
  const eventNotices = [...(!supported ? ['This controller is unsupported. Choose another controller or delete the event.'] : []), ...(value.tick >= audibleLength ? ['This event is outside the clip or loop playback range.'] : [])];

  return <>
    <div className="midi-event-toolbar">
      <label className="midi-event-type">Event type<select aria-label="MIDI event type" value={kind} disabled={locked} onChange={event => { if (!blocked()) onKindChange(event.target.value as typeof kind); }}><option value="control">Controller (CC)</option><option value="bend">Pitch bend</option></select></label>
      <button aria-label="Previous MIDI event page" disabled={locked || view.startTick === 0} onClick={() => navigate(boundMidiEventWindow(extent, { ...view, startTick: view.startTick - view.durationTicks }))}>‹</button>
      <button aria-label="Next MIDI event page" disabled={locked || endTick >= extent} onClick={() => navigate(boundMidiEventWindow(extent, { ...view, startTick: Math.min(extent, view.startTick + view.durationTicks) }))}>›</button>
      <button aria-label="Zoom out MIDI events" disabled={locked || view.durationTicks >= extent} onClick={() => navigate(zoomMidiEventWindow(extent, view, 2, selected?.tick))}>−</button>
      <button aria-label="Zoom in MIDI events" disabled={locked || view.durationTicks <= Math.min(240, extent)} onClick={() => navigate(zoomMidiEventWindow(extent, view, 0.5, selected?.tick))}>+</button>
      <button aria-label="Focus selected MIDI event" disabled={locked || !selected} onClick={() => { if (selected) navigate(centerMidiEventWindow(extent, Math.min(view.durationTicks, 960), selected.tick)); }}>Focus</button>
      <button aria-label="Fit MIDI events" disabled={locked} onClick={() => navigate()}>Fit</button>
      <label className="midi-event-snap" title="Drag and arrow movement follows this step, preserving event offsets; bounds may shorten it. Shift-arrows move one tick. Exact fields and phrase destinations stay literal. Dense views omit intermediate lines; Off uses one tick without grid lines.">Snap <select aria-label="MIDI event snap" value={snapTicks} disabled={locked} onChange={event => { const next = Number(event.target.value); if (!blocked() && SNAP_OPTIONS.some(([ticks]) => ticks === next)) setSnapTicks(next); }}>{SNAP_OPTIONS.map(([ticks, label]) => <option key={ticks} value={ticks}>{label}</option>)}</select></label>
      <span role="status" aria-label="MIDI event time range" title={`Ticks ${view.startTick}–${endTick}`}>Ticks {view.startTick}–{endTick}</span>
    </div>
    <div className="midi-event-toolbar" role="group" aria-label="MIDI event phrase actions">
      <button aria-label="Select all MIDI events of this type" disabled={locked || !events.length} onClick={() => selectGroup(events.map(event => event.id))}>All</button>
      <button aria-label="Select MIDI events in this lane" disabled={locked || !storedPoints.length} onClick={() => selectGroup(storedPoints.map(event => event.id))}>Lane</button>
      <button aria-label="Clear MIDI event selection" disabled={locked || !selectedIds.length} onClick={() => selectGroup([])}>Clear</button>
      <button aria-label="Transform selected MIDI events" disabled={locked || !selectedIds.length} onClick={transform}>Transform</button>
      <button aria-label="Duplicate selected MIDI events" disabled={locked || !selectedIds.length} onClick={duplicate}>Duplicate</button>
      <button aria-label="Copy selected MIDI events" disabled={locked || !selectedIds.length} onClick={() => void clipboard.action('copy')}>{clipboard.busy === 'copy' ? 'Copying…' : 'Copy'}</button>
      <button aria-label="Cut selected MIDI events" disabled={locked || !selectedIds.length} onClick={() => void clipboard.action('cut')}>{clipboard.busy === 'cut' ? 'Cutting…' : 'Cut'}</button>
      <button aria-label="Paste MIDI events" disabled={locked} onClick={() => void clipboard.action('paste')}>{clipboard.busy === 'paste' ? 'Reading…' : 'Paste'}</button>
      <span aria-label="MIDI event selection">{previewIds.length} selected{rectangle.gesture ? ' · preview' : selectedIds.length > 1 ? ' · fields edit focused event' : ''}</span>
    </div>
    {!formOpen && <>
    <div className="midi-note-properties midi-event-properties" role="group" aria-label="MIDI event properties" key={selected?.id ?? 'new'}>
      <label>Event<select aria-label="Selected MIDI event" value={selected?.id ?? ''} disabled={locked} onChange={event => choose(event.target.value)}><option value="">New event</option>{events.filter(Boolean).map(event => <option key={event.id} value={event.id}>{'controller' in event ? `CC${event.controller}` : 'Bend'} · tick {event.tick} · ch {event.channel + 1}</option>)}</select></label>
      {isControl && <label>Controller<select aria-label="MIDI controller" value={value.controller} disabled={locked} onFocus={capture} onChange={event => update({ controller: Number(event.target.value) })}>{!supported && <option value={value.controller}>CC{value.controller} · unsupported</option>}{controllers.map(controller => <option key={controller} value={controller}>CC{controller} · {controllerNames[controller]}</option>)}</select></label>}
      <label>Tick<CommitNumberInput aria-label="MIDI event tick" min={0} max={Number.MAX_SAFE_INTEGER} value={value.tick} disabled={locked} resetKey={resetKey} onFocus={capture} onCommit={tick => update({ tick: Math.round(tick) })} /></label>
      <label>{isControl ? 'Value (0–127)' : 'Bend (−1…1)'}<CommitNumberInput aria-label="MIDI event value" min={isControl ? 0 : -1} max={isControl ? 127 : 1} step={isControl ? 1 : 0.01} value={isControl ? Math.round(value.value * 127) : value.value} disabled={locked} resetKey={resetKey} onFocus={capture} onCommit={level => update({ value: isControl ? Math.round(level) / 127 : level })} /></label>
      <label>Channel<CommitNumberInput aria-label="MIDI event channel" min={1} max={16} value={value.channel + 1} disabled={locked} resetKey={resetKey} onFocus={capture} onCommit={channel => update({ channel: Math.round(channel) - 1 })} /></label>
      <button aria-label="Add MIDI event" disabled={Boolean(selected) || locked || !supported} onClick={add}>Add</button>
      <button aria-label="Delete MIDI event" disabled={!selectedIds.length || locked} onClick={remove}>Delete</button>
    </div>
    <p className="midi-event-description" title={eventHelp}>{eventNotices.length ? eventNotices.map(notice => <span className="midi-event-notice" key={notice}>{notice}</span>) : eventHelp}</p>
    <div className="midi-event-feedback">
      {error ? <span className="midi-event-message" role="alert" title={error}>{error}</span> : <span role="status" aria-label="MIDI event movement">{gesture ? `${gesture.phase === 'preview' ? 'Preview' : gesture.phase === 'waiting' ? 'Waiting' : 'Saving'}: tick ${gesture.preview.tick} · ${isControl ? `CC ${Math.round(gesture.preview.value * 127)}` : `Bend ${gesture.preview.value.toFixed(3)}`}${gesture.originals.length > 1 ? ` · ${gesture.originals.length} events` : ''}` : 'Drag blank: select · Double-click: add · Shift adds · Ctrl/⌘ toggles · drag/arrows: move'}</span>}
      {lockStatus && <span role="status" aria-label="MIDI event edit protection">{lockStatus.phase === 'grace' ? `MIDI event protected · ${lockStatus.secondsRemaining}s` : lockStatus.phase === 'acquiring' ? 'Acquiring event lock…' : lockStatus.phase === 'committing' ? 'Saving protected event…' : 'MIDI event lock active'}</span>}
      {(lockStatus || gesture) && <button aria-label="Release MIDI event edit lock now" disabled={gesture?.phase === 'sent'} onClick={pointGesture.releaseLock}>{lockStatus?.phase === 'grace' ? 'Release now' : 'Cancel'}</button>}
    </div>
    </>}
    {transformSource ? <MidiEventTransform project={project} clip={clip} source={transformSource} externalBusy={busy} onApply={edit => apply(edit)} onCancel={() => { restoreGraph.current = true; setTransformSource(undefined); }} onTransformed={ids => { select(ids); restoreGraph.current = true; setTransformSource(undefined); setTimeView(undefined); }} /> : null}
    {phraseDraft ? <MidiEventPhrase project={project} clip={clip} draft={phraseDraft} onApply={edit => apply(edit)} onCancel={() => { restoreGraph.current = true; setPhraseDraft(undefined); }} onAdded={ids => { select(ids); restoreGraph.current = true; setPhraseDraft(undefined); setTimeView(undefined); }} /> : null}
    <div ref={graphElement} className="midi-event-graph" role="group" aria-label="MIDI event step preview" tabIndex={0} onPointerDownCapture={rectangle.pointerDownCapture} onPointerDown={rectangle.begin} onPointerMove={rectangle.move} onPointerUp={rectangle.end} onPointerCancel={rectangle.cancelPointer} onLostPointerCapture={rectangle.cancelPointer} onClickCapture={rectangle.click} onDoubleClick={event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target !== event.currentTarget || blocked() || !rectangle.canDraw() || !supported) return;
      const target = event.currentTarget; target.focus();
      if (blocked() || document.activeElement !== target) return;
      event.preventDefault(); event.stopPropagation();
      const bounds = target.getBoundingClientRect();
      try { insert({ ...value, ...midiEventPointerPosition(kind, view, snapTicks, event.clientX - bounds.left, event.clientY - bounds.top, bounds.width, bounds.height) }, true); }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    }} onKeyDown={shortcuts} onCopy={event => clipboardEvent(event, 'copy')} onCut={event => clipboardEvent(event, 'cut')} onPaste={event => clipboardEvent(event, 'paste')} hidden={formOpen}>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">{gridLines.map(line => <line key={line.tick} data-grid-tick={line.tick} className={`midi-event-grid-line${line.tick % (project.settings.ppq * 4) === 0 ? ' major' : ''}`} x1={line.x} x2={line.x} y1="0" y2="100" />)}<polyline points={plot.join(' ')} /></svg>
      {points.map(event => <button key={event.id} data-midi-event-id={event.id} className={previewIds.includes(event.id) ? 'selected' : ''} aria-label={`Select MIDI event at tick ${(isControl ? clip.controls[event.id] : clip.pitchBends[event.id]).tick}`} aria-pressed={previewIds.includes(event.id)} aria-disabled={locked && !gesture?.originals.some(original => original.id === event.id)} title={`Tick ${event.tick} · ${isControl ? Math.round(event.value * 127) : event.value}. Shift-click or Shift+Space toggles selection. Drag or arrows move the selected group; fields edit the focused event. Escape cancels before saving.`} style={{ left: `${Math.max(0, Math.min(100, (event.tick - view.startTick) / view.durationTicks * 100))}%`, top: `${y(event.value)}%` }} onClick={click => choose(event.id, click.shiftKey || click.ctrlKey || click.metaKey, true)}
        onPointerDown={pointer => { if (!blocked() && !pointer.shiftKey) pointGesture.begin(pointer, event.id, view); }} onPointerMove={pointGesture.move} onPointerUp={pointGesture.end} onPointerCancel={pointGesture.pointerCancel} onLostPointerCapture={pointGesture.pointerCancel}
        onKeyDown={key => {
          if (key.shiftKey && [' ', 'Enter'].includes(key.key) && !key.nativeEvent.isComposing) { key.preventDefault(); key.stopPropagation(); if (!key.repeat) choose(event.id, true); return; }
          if (blocked() || key.altKey || key.ctrlKey || key.metaKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key.key)) return;
          key.preventDefault(); key.stopPropagation(); if (key.repeat) return;
          const ticks = (key.key === 'ArrowLeft' ? -1 : key.key === 'ArrowRight' ? 1 : 0) * (key.shiftKey ? 1 : snapTicks);
          const delta = (key.key === 'ArrowUp' ? 1 : key.key === 'ArrowDown' ? -1 : 0) * (isControl ? 1 / 127 : 0.01) * (key.shiftKey ? 10 : 1);
          pointGesture.nudge(key.currentTarget, event.id, ticks, delta, view);
        }} />)}
      {rectangle.gesture?.moved && <div className="midi-event-selection-rectangle" aria-hidden="true" style={{ left: rectangle.gesture.rect.left, top: rectangle.gesture.rect.top, width: rectangle.gesture.rect.right - rectangle.gesture.rect.left, height: rectangle.gesture.rect.bottom - rectangle.gesture.rect.top }} />}
    </div>
    <p className="midi-event-description" role="status" aria-label="MIDI event visibility">{windowPlot.visible.length} of {storedPoints.length} events shown · channel {value.channel + 1}{isControl ? ` · CC${value.controller}` : ''}. {windowPlot.heldAtStart !== undefined ? `Held at page start: ${isControl ? Math.round(windowPlot.heldAtStart * 127) : windowPlot.heldAtStart.toFixed(3)}.` : 'No earlier stored value.'} {selected && (selected.tick < view.startTick || selected.tick > endTick) ? 'Selected event is outside this view; Focus reveals it.' : ''}</p>
  </>;
}
