import { createMeterMap } from '../../packages/core/src/meter';
import { AudioClipEditor } from './AudioClipEditor';
import { DockResizer } from './DockResizer';
import { MixerStrip } from './MixerStrip';
import { trackHierarchyRows } from './track-hierarchy';
import { drumNoteLabel, drumNoteLabels } from './drum-note-labels';
import { useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { deleteNoteGroup } from './midi-note-group';
import { performNoteCut, prepareNoteCut } from './midi-note-cut';
import { AudioLines, LayoutGrid, BarChart3, ChevronDown, Gauge, Drum, MousePointer2, Pencil, Maximize2, Minimize2, KeyboardMusic, SlidersHorizontal } from 'lucide-react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import type { TimelineSelection } from '../common/contracts';
import { AutomationEditor } from './AutomationEditor';
import { SendEditor } from './SendEditor';
import type { useProjectInsertion } from './use-project-insertion';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import { MidiNoteEditor } from './MidiNoteEditor';
import { MidiNoteCreation } from './MidiNoteCreation';
import { MidiNoteDuplication } from './MidiNoteDuplication';
import { captureNotePhrase, clipboardFromPhrase, phraseFromClipboard, type NotePhrase } from './midi-note-duplication';
import { MidiEventEditor } from './MidiEventEditor';
import { MidiTransformEditor } from './MidiTransformEditor';
import { useNoteGesture } from './use-note-gesture';
import { useNoteSelection } from './use-note-selection';
import { MixAnalysisPanel, MixMeasurementControls } from './MixAnalysisPanel';
import type { MixAnalysisState } from './use-mix-analysis';
import { makeNote, SNAP_OPTIONS, transaction, type UiEditOptions } from './editor-helpers';

export type DockView = 'piano' | 'audio' | 'automation' | 'mixer' | 'analysis';

type DockSize = 'normal' | 'large' | 'collapsed';
interface BottomDockProps {
  size: DockSize;
  onSize(size: DockSize): void;
  drawClip?: string;
  onStartDrawing(): void;
  onStarters(): void;
  onPhrase(kind: 'chords' | 'drums'): void;
  inserting: boolean;
  sfxActions: { onImport(): void; importing: boolean; create(): void; creating: boolean };
  playhead: number;
  measurements: MixAnalysisState;
  trackCommands: ReturnType<typeof useProjectEntityCommands>;
  cueCommands: ReturnType<typeof useProjectEntityCommands>;
  sendInsertion: ReturnType<typeof useProjectInsertion>;
  sendCommands: ReturnType<typeof useProjectEntityCommands>;
  project: AIMuseProject;
  selection?: TimelineSelection;
  view: DockView;
  height: number;
  onView(view: DockView): void;
  onHeight(height: number): void;
  onApply: (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>;
  onBrowseDevices(trackId: string): void;
  notify(message: string): void;
}

const dockViews: Array<{ id: DockView; label: string; icon: typeof KeyboardMusic }> = [
  { id: 'piano', label: 'Piano roll', icon: KeyboardMusic },
  { id: 'audio', label: 'Audio editor', icon: AudioLines },
  { id: 'automation', label: 'Automation', icon: SlidersHorizontal },
  { id: 'mixer', label: 'Mixer', icon: Gauge },
  { id: 'analysis', label: 'Analysis', icon: BarChart3 },
];

const pitchName = (note: number) => ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][note % 12] + (Math.floor(note / 12) - 1);

function PianoRoll({ project, clip, onApply, notify, startInDraw, playhead }: { startInDraw: boolean; playhead: number; project: AIMuseProject; clip: MidiClip; onApply: BottomDockProps['onApply']; notify(message: string): void }) {
  const [drawing, setDrawing] = useState(startInDraw);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedNoteIds = selectedIds.filter(id => Boolean(clip?.notes[id]));
  const selectedNoteId = selectedNoteIds.at(-1);
  const onSelectNote = (id?: string, preserve = false) => setSelectedIds(previous => id ? preserve && previous.includes(id) ? [...previous.filter(value => value !== id), id] : [id] : []);
  const toggleNote = (id: string) => setSelectedIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
  const deleting = useRef(false); const [deletePending, setDeletePending] = useState(false);
  const [velocityOpen, setVelocityOpen] = useState(!startInDraw);
  const [editorView, setEditorView] = useState<'notes' | 'events' | 'transform'>('notes');
  const [snapTicks, setSnapTicks] = useState(240);
  const [creating, setCreating] = useState(false);
  const [duplication, setDuplication] = useState<{ clip: MidiClip; phrase: NotePhrase; mode: 'duplicate' | 'paste'; destination?: number }>();
  const authoring = creating || Boolean(duplication);
  const [clipboardBusy, setClipboardBusy] = useState<'copy' | 'paste' | 'cut'>(); const clipboardPending = useRef(false);
  const pendingCut = useRef<{ cancelled: boolean; dispatched: boolean } | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      const cut = pendingCut.current;
      if (event.key === 'Escape' && cut && !cut.dispatched && !cut.cancelled) {
        event.preventDefault(); cut.cancelled = true; setClipboardBusy('copy');
        notify('Cut cancelled; the pending clipboard copy may still finish.');
      }
    };
    window.addEventListener('keydown', cancel, true);
    return () => { window.removeEventListener('keydown', cancel, true); };
  }, [notify]);
  const commandPending = useRef(false); const [pendingCommand, setPendingCommand] = useState(false);
  const applyNoteEdit: BottomDockProps['onApply'] = async (edit, options) => {
    if (commandPending.current) return false;
    commandPending.current = true; setPendingCommand(true);
    try { return await onApply(edit, options); }
    finally { commandPending.current = false; setPendingCommand(false); }
  };
  const duplicateButton = useRef<HTMLButtonElement>(null); const pasteButton = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null); const gridElement = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<'create' | 'duplicate' | 'paste' | 'grid' | undefined>(undefined);
  useEffect(() => {
    if (!authoring && restoreFocus.current) {
      (restoreFocus.current === 'create' ? createButton.current : restoreFocus.current === 'duplicate' ? duplicateButton.current : restoreFocus.current === 'paste' ? pasteButton.current : gridElement.current)?.focus(); restoreFocus.current = undefined;
    }
  }, [authoring]);
  const [timeView, setTimeView] = useState<{ startTick: number; durationTicks: number }>();
  const [pitchView, setPitchView] = useState<number>();
  const noteGesture = useNoteGesture({ project, clip, selectedNoteIds, onApply: applyNoteEdit, onSelectNote, notify });
  const editBusy = noteGesture.busy || pendingCommand || Boolean(clipboardBusy);
  const openDuplicate = () => {
    if (!clip || authoring || editBusy || commandPending.current || deletePending) return;
    try { setDuplication({ clip, phrase: captureNotePhrase(clip, selectedNoteIds), mode: 'duplicate' }); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const noteSelection = useNoteSelection(`${project.id}:${clip?.id}:${clip?.revision}`, selectedNoteIds, (ids, view) => {
    setSelectedIds(ids); setPitchView(view.topPitch); setTimeView({ startTick: view.viewStartTick, durationTicks: view.gridTicks });
  });
  const draft = noteGesture.gesture?.mode === 'draw' ? noteGesture.gesture.notes[0] : undefined;
  const selectionBusy = Boolean(noteSelection.gesture);
  const shownSelection = noteSelection.gesture?.preview ?? selectedNoteIds;
  const selectedSet = new Set(shownSelection);
  const notes = clip ? clip.noteOrder.map((noteId) => clip.notes[noteId]).filter(Boolean) : [];
  const selectedNote = selectedNoteId ? clip?.notes[selectedNoteId] : undefined;
  const drumLabels = clip && drumNoteLabels(project, clip.trackId);
  const topPitch = noteGesture.gesture?.topPitch ?? noteSelection.gesture?.view.topPitch ?? pitchView ?? Math.max(24, Math.min(127, (selectedNote?.pitch ?? notes[0]?.pitch ?? drumLabels?.keys().next().value ?? 60) + 12));
  const pitches = Array.from({ length: 25 }, (_, index) => topPitch - index);
  const contentEnd = notes.reduce((end, note) => Math.max(end, note.startTick + note.durationTicks), clip?.durationTicks ?? 15360);
  const fitTicks = Math.max(3840, Math.ceil(contentEnd / 3840) * 3840);
  const gridTicks = noteGesture.gesture?.gridTicks ?? noteSelection.gesture?.view.gridTicks ?? Math.min(fitTicks, timeView?.durationTicks ?? fitTicks);
  const viewStartTick = noteGesture.gesture?.viewStartTick ?? noteSelection.gesture?.view.viewStartTick ?? Math.max(0, Math.min(timeView?.startTick ?? 0, fitTicks - gridTicks));
  const gridQuantum = snapTicks === 1 ? 240 : snapTicks;
  const gridStep = Math.max(gridQuantum, Math.ceil(gridTicks / (drawing ? 96 : 16) / gridQuantum) * gridQuantum);
  const firstLine = Math.ceil(viewStartTick / gridStep) * gridStep;
  const gridLines = Array.from({ length: Math.floor((viewStartTick + gridTicks - firstLine) / gridStep) + 1 }, (_, index) => firstLine + index * gridStep);
  const setWindow = (durationTicks: number, centerTick: number) => setTimeView({ durationTicks, startTick: Math.max(0, Math.min(fitTicks - durationTicks, Math.round((centerTick - durationTicks / 2) / 240) * 240)) });
  const zoom = (factor: number) => {
    const duration = Math.max(960, Math.min(fitTicks, Math.round(gridTicks * factor / 960) * 960));
    const center = selectedNote && selectedNote.startTick >= viewStartTick && selectedNote.startTick < viewStartTick + gridTicks ? selectedNote.startTick + selectedNote.durationTicks / 2 : viewStartTick + gridTicks / 2;
    setWindow(duration, center);
  };
  const focusNote = () => { if (selectedNote) { setPitchView(undefined); setWindow(Math.min(fitTicks, Math.max(gridTicks, Math.ceil(selectedNote.durationTicks / 960) * 960)), selectedNote.startTick + selectedNote.durationTicks / 2); } };

  const clipboardAction = async (action: 'copy' | 'paste' | 'cut') => {
    if (!clip || authoring || selectionBusy || editBusy || commandPending.current || clipboardPending.current || deletePending) return;
    const target = clip; const destination = selectedNote ? selectedNote.startTick + selectedNote.durationTicks : viewStartTick;
    clipboardPending.current = true; setClipboardBusy(action);
    try {
      if (action === 'cut') {
        const plan = prepareNoteCut(project, target, selectedNoteIds);
        const request = { cancelled: false, dispatched: false }; pendingCut.current = request;
        const result = await performNoteCut(plan, {
          write: window.aimuse.writeMidiNoteClipboard,
          mayDelete: () => alive.current && !request.cancelled,
          apply: (edit, options) => { request.dispatched = true; return applyNoteEdit(edit, options); },
        });
        if (pendingCut.current === request) pendingCut.current = undefined;
        if (!alive.current) return;
        if (result.status === 'cut') {
          if (alive.current) { setSelectedIds(previous => previous.filter(id => !plan.ids.includes(id))); gridElement.current?.focus(); }
          notify(`Cut ${plan.ids.length} MIDI ${plan.ids.length === 1 ? 'note' : 'notes'}.`);
        } else if (result.status === 'copy-failed') notify(`Cut did not remove any notes: ${result.error}`);
        else notify(result.reason === 'cancelled' ? 'Notes copied; Cut did not remove any notes.' : result.reason === 'rejected' ? 'Notes copied, but Cut was rejected. Review the source clip before trying again.' : `Notes copied, but Cut failed: ${result.error}`);
      } else if (action === 'copy') {
        const phrase = clipboardFromPhrase(captureNotePhrase(target, selectedNoteIds));
        const result = await window.aimuse.writeMidiNoteClipboard(phrase);
        if (!result.ok) throw new Error(result.error);
        if (alive.current) notify(`Copied ${phrase.notes.length} MIDI ${phrase.notes.length === 1 ? 'note' : 'notes'}.`);
      } else {
        const result = await window.aimuse.readMidiNoteClipboard();
        if (!result.ok) throw new Error(result.error);
        if (alive.current) setDuplication({ clip: target, phrase: phraseFromClipboard(result.phrase), mode: 'paste', destination });
      }
    } catch (cause) { if (alive.current) notify(cause instanceof Error ? cause.message : 'Clipboard access failed. Try copying the notes again.'); }
    finally { clipboardPending.current = false; if (alive.current) setClipboardBusy(undefined); }
  };

  const nativeClipboardEvent = (event: ReactClipboardEvent<HTMLDivElement>, action: 'copy' | 'paste' | 'cut') => {
    if (editorView !== 'notes' || !(event.target instanceof HTMLElement) || !event.target.matches('.note-grid, .piano-note, .velocity-bar')) return;
    event.preventDefault(); event.stopPropagation(); void clipboardAction(action);
  };

  const addNote = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (drawing || !clip || authoring || selectionBusy || editBusy || deletePending || !noteSelection.canDraw() || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const tick = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER - 480, Math.round((viewStartTick + (event.clientX - rect.left) / rect.width * gridTicks) / snapTicks) * snapTicks));
    const pitch = Math.max(0, Math.min(127, topPitch - Math.floor((event.clientY - rect.top) / (rect.height / pitches.length))));
    const note = makeNote(tick, pitch);
    void applyNoteEdit(transaction(project, 'Draw MIDI note', [{ kind: 'midi.note.add', clipId: clip.id, note, expectedRevision: clip.revision }])).then((done) => done && onSelectNote(note.id));
  };

  const removeSelected = async () => {
    if (!clip || authoring || !selectedNoteIds.length || deleting.current || editBusy || commandPending.current) return;
    const ids = [...selectedNoteIds]; deleting.current = true; setDeletePending(true);
    try {
      const done = await applyNoteEdit(transaction(project, ids.length > 1 ? 'Delete MIDI notes' : 'Delete MIDI note', deleteNoteGroup(clip, ids)), { preserveRevisions: true });
      if (done) setSelectedIds(previous => previous.filter(id => !ids.includes(id)));
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
    finally { deleting.current = false; setDeletePending(false); }
  };
  const selectionKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (authoring || selectionBusy || editorView !== 'notes' || event.nativeEvent.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && ['c', 'v', 'x'].includes(event.key.toLowerCase()) && target instanceof HTMLElement && target.matches('.note-grid, .piano-note, .velocity-bar')) {
      event.preventDefault(); event.stopPropagation(); if (!event.repeat) void clipboardAction(event.key.toLowerCase() === 'c' ? 'copy' : event.key.toLowerCase() === 'x' ? 'cut' : 'paste'); return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a') {
      event.preventDefault(); event.stopPropagation(); if (!editBusy && !deletePending) setSelectedIds(clip?.noteOrder.filter(id => Boolean(clip.notes[id])) ?? []);
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) void removeSelected(); }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && target instanceof HTMLElement && target.matches('.note-grid, .piano-note')) {
      event.preventDefault(); event.stopPropagation();
      const ticks = (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0) * (event.shiftKey ? 1 : snapTicks);
      const pitch = (event.key === 'ArrowDown' ? -1 : event.key === 'ArrowUp' ? 1 : 0) * (event.shiftKey ? 12 : 1);
      if (!editBusy && !deletePending) noteGesture.nudge(ticks, pitch, target, target.dataset.noteId);
    }
  };

  const origin = clip.startTick + viewStartTick;
  const bars = createMeterMap(project).barsInRange(origin, origin + gridTicks, 129);
  const editableEnd = Math.min(clip.durationTicks, (clip.loopEnabled && clip.loopLengthTicks) || clip.durationTicks);
  const cursor = (clip.loopEnabled && clip.loopLengthTicks ? (playhead - clip.startTick) % clip.loopLengthTicks : playhead - clip.startTick) - viewStartTick;
  const pitchLabel = (pitch: number) => drumLabels ? drumNoteLabel(drumLabels, pitch) : pitchName(pitch);
  return <div className="piano-editor" onKeyDown={selectionKeys} onCut={event => nativeClipboardEvent(event, 'cut')} onCopy={event => nativeClipboardEvent(event, 'copy')} onPaste={event => nativeClipboardEvent(event, 'paste')}>
    <div className="editor-actionbar">
      {editorView === 'notes' && <div className="piano-tool-switch" role="group" aria-label="Note tools">
        <button aria-pressed={!drawing} disabled={selectionBusy || editBusy || authoring || deletePending} onClick={() => setDrawing(false)} title="Drag to select notes"><MousePointer2 size={13} /> Select</button>
        <button aria-pressed={drawing} disabled={selectionBusy || editBusy || authoring || deletePending} onClick={() => {
          setPitchView(topPitch); setTimeView({ startTick: viewStartTick, durationTicks: gridTicks }); setDrawing(true);
        }} title="Click to add a note or drag to set its length"><Pencil size={13} /> Draw</button>
      </div>}
      <strong>{clip.name}</strong><span className="action-separator" />
      <button disabled={authoring || selectionBusy || editBusy || deletePending} onClick={() => setEditorView(view => view === 'events' ? 'notes' : 'events')}>{editorView === 'events' ? 'Notes' : 'CC / Bend'}</button>
      <button disabled={authoring || selectionBusy || editBusy || deletePending} aria-pressed={editorView === 'transform'} onClick={() => setEditorView(view => view === 'transform' ? 'notes' : 'transform')}>Transform</button>
      {editorView === 'notes' && <label className="piano-snap" title="Drawing snaps to clip tick zero. Drag/resize snap their changes. Some grid lines are hidden when zoomed out.">Snap<select aria-label="Piano snap" value={snapTicks} disabled={selectionBusy || Boolean(noteGesture.gesture)} onChange={event => setSnapTicks(Number(event.target.value))}>{SNAP_OPTIONS.map(([ticks, label]) => <option key={ticks} value={ticks}>{label}</option>)}</select></label>}
      {editorView === 'notes' && <span className="scale-pill" title={`View: MIDI ${topPitch - 24}–${topPitch}; ticks ${viewStartTick}–${viewStartTick + gridTicks}`}>{drumLabels ? 'Drum Rack' : 'Chromatic'}</span>}
      {noteGesture.lockStatus && <div className="piano-lock-status" role="status" aria-live="polite"><span>{noteGesture.lockStatus.phase === 'grace' ? `Note edit protected · ${noteGesture.lockStatus.secondsRemaining}s` : noteGesture.lockStatus.phase === 'acquiring' ? 'Acquiring note edit lock…' : noteGesture.lockStatus.phase === 'committing' ? 'Saving protected note edit…' : 'Note edit lock active'}</span><button aria-label="Release note edit lock now" onClick={noteGesture.releaseLock}>Release now</button></div>}
    </div>
    {editorView !== 'events' && <div className="piano-selection-tools">
      {editorView === 'notes' && <button ref={createButton} aria-label="Add MIDI note" aria-expanded={creating} disabled={authoring || selectionBusy || editBusy || deletePending} onClick={() => setCreating(true)}>Add note</button>}
      {editorView === 'notes' && <button ref={duplicateButton} aria-label="Duplicate selected MIDI notes" aria-expanded={duplication?.mode === 'duplicate'} disabled={authoring || selectionBusy || !selectedNoteIds.length || editBusy || deletePending} onClick={openDuplicate}>Duplicate</button>}
      {editorView === 'notes' && <><button aria-label="Copy selected MIDI notes" disabled={authoring || selectionBusy || !selectedNoteIds.length || editBusy || deletePending} onClick={() => void clipboardAction('copy')}>Copy</button><button ref={pasteButton} aria-label="Paste MIDI notes" aria-expanded={duplication?.mode === 'paste'} disabled={authoring || selectionBusy || editBusy || deletePending} onClick={() => void clipboardAction('paste')}>Paste</button></>}
      {editorView === 'notes' && <button aria-label="Cut selected MIDI notes" disabled={authoring || selectionBusy || !selectedNoteIds.length || editBusy || deletePending} onClick={() => void clipboardAction('cut')}>Cut</button>}
      <button aria-label="Select all MIDI notes" disabled={authoring || selectionBusy || !notes.length || editBusy || deletePending} onClick={() => setSelectedIds(clip.noteOrder.filter(id => Boolean(clip.notes[id])))}>Select all</button>
      <button aria-label="Clear MIDI note selection" disabled={authoring || selectionBusy || !selectedNoteIds.length || editBusy || deletePending} onClick={() => setSelectedIds([])}>Clear</button>
      <span role="status" title="Empty-grid drag selects note bodies; Shift adds, Ctrl/⌘ toggles. Click modifiers toggle notes. On notes or the grid: ←/→ move by snap; ↑/↓ change pitch. Shift: one tick / one octave. Escape cancels a pending edit. Ctrl/⌘ C/V/X copies/pastes/cuts notes.">{clipboardBusy ? clipboardBusy === 'copy' ? 'Copying notes…' : clipboardBusy === 'cut' ? 'Cutting notes…' : 'Reading clipboard…' : drawing ? 'Click for one step · Drag for length · Esc cancels' : `${shownSelection.length} selected · Drag empty space to select · Shift adds · Ctrl/⌘ toggles`}</span>
    </div>}
    {editorView === 'events' ? <MidiEventEditor project={project} clip={clip} onApply={onApply} /> : editorView === 'transform' ? <MidiTransformEditor key={clip.id} project={project} clip={clip} selectedNoteIds={selectedNoteIds} onApply={onApply} /> : <>{creating ? <MidiNoteCreation project={project} clip={clip} initial={{ startTick: String(selectedNote ? selectedNote.startTick + selectedNote.durationTicks : viewStartTick), durationTicks: String(selectedNote?.durationTicks ?? 480), pitch: String(selectedNote?.pitch ?? drumLabels?.keys().next().value ?? 60), velocity: String(Math.round((selectedNote?.velocity ?? 0.8) * 127)), channel: String((selectedNote?.channel ?? 0) + 1) }} onApply={applyNoteEdit} onAdded={note => { onSelectNote(note.id); setTimeView(undefined); setPitchView(undefined); restoreFocus.current = 'grid'; setCreating(false); }} onCancel={() => { restoreFocus.current = 'create'; setCreating(false); }} /> : duplication ? <MidiNoteDuplication project={project} clip={clip} capturedClip={duplication.clip} phrase={duplication.phrase} mode={duplication.mode} initialDestination={duplication.destination} onApply={applyNoteEdit} onAdded={ids => { setSelectedIds(ids); setTimeView(undefined); setPitchView(undefined); restoreFocus.current = 'grid'; setDuplication(undefined); }} onCancel={() => { restoreFocus.current = duplication.mode; setDuplication(undefined); }} /> : <MidiNoteEditor key={selectedNoteIds.join(':')} project={project} clip={clip} selectedNoteIds={selectedNoteIds} selectedNoteId={selectedNoteId} onSelectNote={onSelectNote} onDelete={() => void removeSelected()} onApply={applyNoteEdit} disabled={selectionBusy || editBusy || deletePending} notify={notify} />}
    <div className="piano-ruler" aria-label="Piano roll bars">
      {bars.length <= 128 && bars.map((bar, i) => bar.tick >= origin && i % Math.max(1, Math.ceil(bars.length / 10)) === 0 &&
        <span key={bar.tick} style={{ left: `${(bar.tick - origin) / gridTicks * 100}%` }}>{bar.number}</span>)}
    </div>
    <div className="piano-body">
      <div className="piano-keys">{pitches.map((pitch) => <div key={pitch} title={drumLabels ? pitchLabel(pitch) : pitchLabel(pitch) + ' · MIDI ' + pitch} className={drumLabels ? `drum-key ${drumLabels.has(pitch) ? 'assigned' : ''}` : pitch % 12 === 1 || pitch % 12 === 3 || pitch % 12 === 6 || pitch % 12 === 8 || pitch % 12 === 10 ? 'black' : ''}><span>{drumLabels ? pitch === selectedNote?.pitch ? pitch : '' : pitch % 12 === 0 ? pitchName(pitch) : <b>{pitchName(pitch)}</b>}</span></div>)}</div>
      <div ref={gridElement} className={drawing ? 'note-grid drawing' : 'note-grid'} tabIndex={0} aria-label="Piano note grid" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown" onDoubleClick={addNote} onClickCapture={noteSelection.click} onPointerDownCapture={noteSelection.pointerDownCapture} onPointerDown={event => {
        if (authoring || editBusy || selectionBusy || deletePending) return;
        if (drawing && !event.shiftKey && !event.ctrlKey && !event.metaKey && event.target === event.currentTarget) {
          // Keep the next note at the same on-screen pitch even when this is the first note.
          setPitchView(topPitch);
          noteGesture.draw(event, gridTicks, topPitch, viewStartTick, snapTicks);
        } else noteSelection.begin(event, { topPitch, gridTicks, viewStartTick });
      }} onPointerMove={event => { noteGesture.move(event); noteSelection.move(event); }}
        onPointerUp={event => { noteGesture.end(event); noteSelection.end(event); }}
        onPointerCancel={event => { noteGesture.cancel(event); noteSelection.cancelPointer(event); }}
        onLostPointerCapture={event => { noteGesture.cancel(event); noteSelection.cancelPointer(event); }}>
        {drawing && editableEnd < viewStartTick + gridTicks && <i className="outside-phrase" style={{ left: Math.max(0, (editableEnd - viewStartTick) / gridTicks * 100) + '%' }} />}
        {playhead >= clip.startTick && playhead < clip.startTick + clip.durationTicks && cursor >= 0 && cursor < gridTicks &&
          <i className="note-playhead" style={{ left: `${cursor / gridTicks * 100}%` }} />}
        {draft && <i className="draw-preview" aria-hidden="true" style={{ left: `${(draft.startTick - viewStartTick) / gridTicks * 100}%`, width: `${draft.durationTicks / gridTicks * 100}%`, top: `${(topPitch - draft.pitch) / pitches.length * 100}%`, height: `${100 / pitches.length}%` }} />}
        {gridLines.map(tick => <i className={tick % project.settings.ppq === 0 ? 'note-grid-time quarter' : 'note-grid-time'} key={`t${tick}`} style={{ left: `${(tick - viewStartTick) / gridTicks * 100}%` }} />)}
        {bars.length <= 128 && bars.map(bar => <i key={bar.tick} className="piano-bar" style={{ left: `${(bar.tick - origin) / gridTicks * 100}%` }} />)}
        {pitches.map((pitch, index) => <i className={`note-grid-pitch ${[0, 2, 4, 5, 7, 9, 11].includes(pitch % 12) ? 'natural-key' : ''}`} key={`p${pitch}`} style={{ top: `${index / pitches.length * 100}%`, height: `${100 / pitches.length}%` }} />)}
        {clip.durationTicks > viewStartTick && clip.durationTicks < viewStartTick + gridTicks && <i className="note-clip-end" title={`Clip ends at tick ${clip.durationTicks}`} style={{ left: `${(clip.durationTicks - viewStartTick) / gridTicks * 100}%` }} />}
        {noteSelection.gesture?.moved && <div className="piano-selection-rectangle" aria-hidden="true" style={{ left: noteSelection.gesture.rect.left, top: noteSelection.gesture.rect.top, width: noteSelection.gesture.rect.right - noteSelection.gesture.rect.left, height: noteSelection.gesture.rect.bottom - noteSelection.gesture.rect.top }} />}
        {notes.map((note) => {
          const preview = noteGesture.gesture?.preview[note.id]; const shown = preview ? { ...note, ...preview } : note;
          return <button key={note.id} data-note-id={note.id} className={`piano-note ${selectedSet.has(note.id) ? 'selected' : ''}`} style={{ left: `${(shown.startTick - viewStartTick) / gridTicks * 100}%`, width: `${Math.max(1.5, shown.durationTicks / gridTicks * 100)}%`, top: `${(topPitch - shown.pitch) / pitches.length * 100}%`, height: `${100 / pitches.length - 0.5}%`, opacity: 0.45 + shown.velocity * 0.55 }} onPointerDown={event => {
            if (event.button !== 0 || authoring || selectionBusy || deletePending || editBusy) return;
            if (event.shiftKey || event.ctrlKey || event.metaKey) { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); }
            else noteGesture.begin(event, note, gridTicks, topPitch, viewStartTick, snapTicks);
          }} onPointerMove={noteGesture.move} onPointerUp={noteGesture.end} onPointerCancel={noteGesture.cancel} onLostPointerCapture={noteGesture.cancel} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); noteGesture.releaseLock(); } }} onClick={(event) => { event.stopPropagation(); if (!authoring && !selectionBusy && !editBusy && !deletePending) { if (event.shiftKey || event.ctrlKey || event.metaKey) toggleNote(note.id); else if (event.detail === 0) onSelectNote(note.id, true); } }} aria-pressed={selectedSet.has(note.id)} aria-label={`MIDI note ${note.pitch} at tick ${note.startTick}`} title={`${drumLabels ? drumNoteLabel(drumLabels, shown.pitch) : `${pitchName(shown.pitch)} · MIDI ${shown.pitch}`} · tick ${shown.startTick} · length ${shown.durationTicks}. Drag to move; drag right edge to resize. Snap: ${SNAP_OPTIONS.find(([ticks]) => ticks === snapTicks)?.[1]}.`}><span className="pitch-label" aria-hidden="true">{pitchName(shown.pitch)}</span><span className="note-resize-handle" aria-hidden="true" /></button>;
        })}
      </div>
    </div>
    <div className="piano-view-tools">
      <button className="velocity-title" disabled={selectionBusy || editBusy} onClick={() => setVelocityOpen((open) => !open)}><ChevronDown size={12} className={velocityOpen ? '' : 'collapsed'} /> Velocity</button>
      <button aria-label="Zoom piano out" title="Zoom out" disabled={selectionBusy || Boolean(noteGesture.gesture) || gridTicks >= fitTicks} onClick={() => zoom(2)}>−</button>
      <button aria-label="Zoom piano in" title="Zoom in" disabled={selectionBusy || Boolean(noteGesture.gesture) || gridTicks <= 960} onClick={() => zoom(0.5)}>＋</button>
      <button aria-label="Earlier piano time" title="Earlier time" disabled={selectionBusy || Boolean(noteGesture.gesture) || viewStartTick === 0} onClick={() => setWindow(gridTicks, viewStartTick)}>‹</button>
      <button aria-label="Later piano time" title="Later time" disabled={selectionBusy || Boolean(noteGesture.gesture) || viewStartTick + gridTicks >= fitTicks} onClick={() => setWindow(gridTicks, viewStartTick + gridTicks)}>›</button>
      <span>{viewStartTick}–{viewStartTick + gridTicks} ticks</span>
      {noteGesture.gesture?.mode === 'velocity' && selectedNote && <span role="status" aria-live="polite">Velocity {Math.round((noteGesture.gesture.preview[selectedNote.id]?.velocity ?? selectedNote.velocity) * 127)}/127</span>}
      <button aria-label="Lower piano octave" title="Lower octave" disabled={selectionBusy || Boolean(noteGesture.gesture) || topPitch === 24} onClick={() => setPitchView(Math.max(24, topPitch - 12))}>↓12</button>
      <button aria-label="Higher piano octave" title="Higher octave" disabled={selectionBusy || Boolean(noteGesture.gesture) || topPitch === 127} onClick={() => setPitchView(Math.min(127, topPitch + 12))}>↑12</button>
      <button aria-label="Focus selected MIDI note" disabled={selectionBusy || Boolean(noteGesture.gesture) || !selectedNote} onClick={focusNote}>Focus</button>
      <button aria-label="Fit piano content" disabled={selectionBusy || Boolean(noteGesture.gesture)} onClick={() => { setTimeView(undefined); setPitchView(undefined); }}>Fit</button>
    </div>
    {velocityOpen && <div className="velocity-lane" role="group" aria-label="MIDI note velocities"><span>127</span>{notes.filter(note => note.startTick >= viewStartTick && note.startTick < viewStartTick + gridTicks).map(note => {
      const velocity = noteGesture.gesture?.preview[note.id]?.velocity ?? note.velocity;
      const value = Math.round(velocity * 127);
      const blocked = authoring || selectionBusy || editBusy || deletePending;
      return <button key={note.id} type="button" role="slider" className={`velocity-bar ${selectedSet.has(note.id) ? 'selected' : ''}`} data-velocity-note-id={note.id} style={{ left: `clamp(5px, ${(note.startTick - viewStartTick) / gridTicks * 100}%, calc(100% - 5px))` }} aria-label={`Velocity MIDI ${note.pitch} at tick ${note.startTick}`} aria-valuemin={0} aria-valuemax={127} aria-valuenow={value} aria-orientation="vertical" aria-disabled={blocked && noteGesture.gesture?.target.dataset.velocityNoteId !== note.id} title={`MIDI ${note.pitch} · tick ${note.startTick} · velocity ${value}/127. Drag vertically. Arrows: 1; Shift: 10; Home/End: group bounds. Tab reaches overlapping bars.`} onPointerDown={event => {
        if (event.button !== 0 || blocked) return;
        if (event.shiftKey || event.ctrlKey || event.metaKey) { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); }
        else noteGesture.beginVelocity(event, note, gridTicks, topPitch, viewStartTick);
      }} onPointerMove={noteGesture.move} onPointerUp={noteGesture.end} onPointerCancel={noteGesture.cancel} onLostPointerCapture={noteGesture.cancel} onClick={event => {
        event.stopPropagation(); if (!blocked) { if (event.shiftKey || event.ctrlKey || event.metaKey) toggleNote(note.id); else if (event.detail === 0) onSelectNote(note.id, true); }
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); noteGesture.releaseLock(); return; }
        if (event.ctrlKey || event.metaKey || event.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation(); if (blocked) return;
        const change = event.key === 'Home' ? 'min' : event.key === 'End' ? 'max' : (['ArrowUp', 'ArrowRight'].includes(event.key) ? 1 : -1) * (event.shiftKey ? 10 : 1) / 127;
        noteGesture.nudgeVelocity(change, event.currentTarget, note.id);
      }}><span style={{ height: `${velocity * 100}%` }} /></button>;
    })}</div>}</>}
  </div>;
}


function Mixer({ project, onApply, onBrowseDevices, measurements, notify, sendInsertion, sendCommands, trackCommands }: { trackCommands: BottomDockProps['trackCommands']; sendCommands: BottomDockProps['sendCommands']; sendInsertion: BottomDockProps['sendInsertion']; project: AIMuseProject; onApply: BottomDockProps['onApply']; onBrowseDevices: BottomDockProps['onBrowseDevices']; measurements: MixAnalysisState; notify: BottomDockProps['notify'] }) {
  const tracks = trackHierarchyRows(project).map(row => row.track).filter(track => track.kind !== 'folder');
  return <div className="mixer-panel"><MixMeasurementControls state={measurements} /><div className="mixer-workspace"><div className="mixer-view">
    {tracks.map(track => <MixerStrip commands={trackCommands} key={project.id + ':' + track.id} project={project} track={track} onApply={onApply} onBrowseDevices={onBrowseDevices} measurements={measurements} notify={notify} />)}
  </div><SendEditor key={project.id} project={project} onApply={onApply} insertion={sendInsertion} commands={sendCommands} /></div></div>;
}



function DockEmpty({ icon, title, detail, action, onAction }: { icon: React.ReactNode; title: string; detail: string; action?: string; onAction?: () => void }) {
  return <div className="dock-empty"><span>{icon}</span><div><strong>{title}</strong><p>{detail}</p></div>{action && onAction && <button onClick={onAction}>{action}</button>}</div>;
}

export function BottomDock({ sfxActions, playhead, size, onSize, drawClip, onStartDrawing, onPhrase, onStarters, inserting, measurements, project, selection, view, height, onView, onHeight, onApply, onBrowseDevices, notify, sendInsertion, sendCommands, trackCommands, cueCommands }: BottomDockProps) {
  const collapsed = size === 'collapsed';
  const selectedClip = selection?.clipIds[0] ? project.clips[selection.clipIds[0]] : undefined;
  const midiClip = selectedClip?.kind === 'midi' ? selectedClip : undefined;
  const audioClip = selectedClip?.kind === 'audio' ? selectedClip : undefined;
  const suggestedView = selectedClip?.kind === 'midi' ? 'piano' : selectedClip?.kind === 'audio' ? 'audio' : view;
  const activeView = (view === 'piano' && audioClip) || (view === 'audio' && midiClip) ? suggestedView : view;
  return <section className={`bottom-dock ${size}`} style={{ height: collapsed ? 32 : height }} aria-label="Editor dock">
    {size === 'normal' && <DockResizer height={height} onHeight={onHeight} controls="editor-dock-content" />}
    <nav className="dock-tabs" aria-label="Editor views">{dockViews.map(({ id, label, icon: Icon }) => <button key={id} className={activeView === id ? 'active' : ''} aria-pressed={activeView === id} onClick={() => { onView(id); if (collapsed) onSize('normal'); }}><Icon size={14} />{label}</button>)}<span className="dock-spacer" /><button aria-label={size === 'large' ? 'Restore arrangement' : 'Maximize editor'} title={size === 'large' ? 'Restore arrangement' : 'Maximize editor'} onClick={() => onSize(size === 'large' ? 'normal' : 'large')}>{size === 'large' ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button><button onClick={() => onSize(collapsed ? 'normal' : 'collapsed')} aria-label={collapsed ? 'Expand editor' : 'Collapse editor'} aria-expanded={!collapsed}><ChevronDown size={15} className={collapsed ? 'collapsed' : ''} /></button></nav>
    {!collapsed && <div className="dock-content" id="editor-dock-content">
      {activeView === 'piano' && !midiClip && project.kind === 'song' && <div className="phrase-start">
        <strong>{Object.keys(project.clips).length ? 'Add a phrase' : 'Start with a phrase'}</strong>
        <p>{Object.keys(project.clips).length ? 'Select a MIDI clip to edit it, or add a new part at the playhead.' : 'Draw notes or add an editable part at the playhead.'}</p>
        <div>
          <button disabled={inserting} onClick={onStartDrawing}><Pencil size={16} /> Draw notes</button>
          <button disabled={inserting} onClick={() => onPhrase('chords')}><KeyboardMusic size={16} /> Piano chords</button>
          <button disabled={inserting} onClick={() => onPhrase('drums')}><Drum size={16} /> Drum beat</button>
          <button disabled={inserting} onClick={onStarters}><LayoutGrid size={16} /> More starters</button>
        </div>
      </div>}
      {activeView === 'piano' && !midiClip && project.kind === 'sfx' && <div className="phrase-start">
        <strong>Build a sound effect</strong>
        <p>Start with an editable effect or bring your own sound.</p>
        <div>
          <button disabled={inserting} onClick={onStarters}><LayoutGrid size={16} /> Choose an effect</button>
          <button disabled={sfxActions.importing} onClick={sfxActions.onImport}><AudioLines size={16} /> Import a sound</button>
          <button disabled={inserting} onClick={onStartDrawing}><Pencil size={16} /> Draw notes</button>
          <button disabled={sfxActions.creating} onClick={sfxActions.create}>Set up variations</button>
        </div>
      </div>}
      {activeView === 'piano' && midiClip && <PianoRoll playhead={playhead} startInDraw={midiClip.id === drawClip} key={`${project.id}:${midiClip.id}`} project={project} clip={midiClip} onApply={onApply} notify={notify} />}
      {activeView === 'audio' && (audioClip ? <AudioClipEditor key={project.id + ':' + audioClip.id} project={project} clip={audioClip} onApply={onApply} notify={notify} cueCommands={cueCommands} /> : <DockEmpty icon={<AudioLines size={28} />} title="Select an audio clip" detail="View source audio and edit clip gain, fades, pitch and reverse." />)}
      {activeView === 'automation' && <AutomationEditor key={`${project.id}:${selection?.trackIds[0] ?? "all"}`} project={project} selection={selection} onApply={onApply} notify={notify} />}
      {activeView === 'mixer' && <Mixer trackCommands={trackCommands} sendCommands={sendCommands} sendInsertion={sendInsertion} project={project} onApply={onApply} onBrowseDevices={onBrowseDevices} measurements={measurements} notify={notify} />}
      {activeView === 'analysis' && <MixAnalysisPanel state={measurements} />}
    </div>}
  </section>;
}
