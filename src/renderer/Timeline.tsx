import { createMeterMap } from '../../packages/core/src/meter';
import { SourceWaveform } from './AudioWaveform';
import { trackHierarchyRows, trackHierarchyLayout } from './track-hierarchy';
import { adjacentTrack, selectTrackMembers } from './track-selection';
import { clipMembersSelection, selectClipMembers } from './clip-selection';
import { MAX_CLIP_GROUP_EDIT_COUNT, clipGroupCapture, clipStepSubject, clipTrimStepSubject } from './clip-group-edits';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import { midiPreview, MIDI_PREVIEW_LIMIT } from './midi-preview';
import { useClipGesture } from './use-clip-gesture';
import { useClipClipboard } from './use-clip-clipboard';
import { ClipPasteForm } from './ClipPasteForm';
import { useArrangementGesture } from './use-arrangement-gesture';
import { useTrackMoveGesture } from './use-track-move-gesture';
import { MarkerLane } from './MarkerLane';
import { SectionLane } from './SectionLane';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronRight, Circle, GripVertical, Headphones, LockKeyhole, MoreHorizontal, Trash2, MousePointer2, Pencil, Scissors, Copy, ClipboardPaste, ClipboardMinus } from 'lucide-react';
import type { AIMuseProject, Clip, MidiClip, ProjectTransaction, Track, TransportState } from '@aimuse/core';
import type { AgentPresence, TimelineSelection } from '../common/contracts';
import { automationPolyline, barBeat, entity, SNAP_OPTIONS, timelineTickFromPointer, transaction, type UiEditOptions } from './editor-helpers';

const TRACK_HEIGHT = 72;
const COLLAPSED_TRACK_HEIGHT = 38;
const PPQ = 960;
type TimelineTool = 'select' | 'split' | 'draw';

interface TimelineProps {
  creatingMidiClip: boolean;
  trackCommands: ReturnType<typeof useProjectEntityCommands>;
  project: AIMuseProject;
  transport: TransportState;
  selection?: TimelineSelection;
  agents: AgentPresence[];
  pixelsPerBar: number;
  onPixelsPerBar(value: number): void;
  onSelection(selection?: TimelineSelection): void;
  onApply: (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>;
  onTrackToggle(track: Track, field: 'mute' | 'solo' | 'armed'): void;
  onTrackCollapse(track: Track): void;
  onCreateMidiClip(trackId: string, startTick: number): void;
  onOpenInspector(): void;
  notify(message: string): void;
}

const MidiPreview = memo(function MidiPreview({ clip }: { clip: MidiClip }) {
  const preview = midiPreview(clip);
  if (!preview.rectangles.length) return <div className="empty-midi-preview">{preview.emptyLabel}</div>;
  return <div className="midi-preview" title={preview.truncated ? `First ${MIDI_PREVIEW_LIMIT} note events shown; additional events omitted.` : `${preview.rectangles.length} note events in clip range.`}>
    {preview.rectangles.map(note => <i key={note.key} aria-hidden="true" style={{ left: `${note.left}%`, width: `${note.width}%`, bottom: `${note.bottom}%` }} />)}
    {preview.truncated && <span className="midi-preview-limit">More notes…</span>}
  </div>;
});

type TrackSelectEvent = { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };
const TrackHeader = memo(function TrackHeader({ track, depth, selected, locked, busy, status, moves, identityRef, onKeyDown, onSelect, onToggle, onCollapse }: {
  track: Track; depth: number; selected: boolean; locked: boolean; busy: boolean; identityRef(element: HTMLButtonElement | null): void; onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void; onSelect(event?: TrackSelectEvent): void; onToggle(field: 'mute' | 'solo' | 'armed'): void; onCollapse(): void;
  status: string; moves: ReturnType<typeof useTrackMoveGesture>;
}) {
  const ownMove = moves.gesture?.subject.source.id === track.id;
  return <div className={`track-header ${selected ? 'selected' : ''} ${track.kind === 'master' ? 'master-track' : ''} ${track.collapsed ? 'collapsed' : ''}`} style={{ paddingLeft: 7 + Math.min(depth, 6) * 8 }} data-track-id={track.id} data-depth={depth} data-track-drop={moves.gesture?.plan?.targetId === track.id ? moves.gesture.plan.placement : undefined} aria-busy={busy} onClick={event => onSelect(event)}>
    <button className="track-fold" disabled={busy} onClick={(event) => { event.stopPropagation(); onCollapse(); }} aria-expanded={!track.collapsed} aria-label={track.collapsed ? `Expand ${track.name}` : `Collapse ${track.name}`}>{track.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}</button>
    <button className="track-color track-reorder" style={{ '--track-drag-color': track.color } as React.CSSProperties} disabled={busy && !ownMove} aria-disabled={busy || Boolean(moves.gesture)} aria-label={`Move ${track.name} by dragging`} title={status || `Drag one track before/after a row, or into the middle of a folder. Hold near a vertical track-list edge to scroll. Alt+Up/Down moves among siblings. Master stays at top level. Escape cancels an unsent move.`} onClick={event => { event.preventDefault(); event.stopPropagation(); }} onPointerDown={event => moves.begin(event, track.id)} onPointerMove={moves.move} onPointerUp={moves.end} onPointerCancel={moves.pointerCancel} onLostPointerCapture={moves.pointerCancel} onKeyDown={event => { if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat && !event.nativeEvent.isComposing) moves.nudge(track.id, event.currentTarget, event.key === 'ArrowUp' ? -1 : 1); } }}><GripVertical size={10} /></button>
    <button className="track-identity" ref={identityRef} onKeyDown={onKeyDown} aria-label={`Select ${track.name}`} aria-pressed={selected} title={`${track.name}. Ctrl/Command toggles selection; Shift selects a visible range. Up/Down and Home/End navigate; Shift extends the range.`} onClick={event => { event.stopPropagation(); onSelect(event); }}>
      <strong>{track.name}</strong>
      <span>{track.kind === 'midi' ? 'MIDI out' : track.kind}</span>
    </button>
    <div className="track-actions">
      <button className={track.mute ? 'active mute' : ''} disabled={busy} onClick={(event) => { event.stopPropagation(); onToggle('mute'); }} aria-label={`Mute ${track.name}`} aria-pressed={track.mute}>M</button>
      <button className={track.solo ? 'active solo' : ''} disabled={busy} onClick={(event) => { event.stopPropagation(); onToggle('solo'); }} aria-label={`Solo ${track.name}`} aria-pressed={track.solo}>S</button>
      {track.kind !== 'master' && <button className={track.armed ? 'active armed' : ''} disabled={busy} onClick={(event) => { event.stopPropagation(); onToggle('armed'); }} aria-label={`Arm ${track.name}`} aria-pressed={track.armed}><Circle size={8} fill="currentColor" /></button>}
    </div>
    {status ? <span className="track-header-status" role="status" aria-label={track.name + ' track edit'} title={status}>{status}</span> : <div className="track-monitor"><Headphones size={12} /><span>{track.routing.monitor}</span></div>}
    {locked && <LockKeyhole className="entity-lock" size={12} aria-label="Locked by a collaborator" />}
  </div>;
});

export function Timeline(props: TimelineProps) { return <TimelineContents key={props.project.id} {...props} />; }

function TimelineContents({ project, trackCommands, creatingMidiClip, transport, selection, agents, pixelsPerBar, onPixelsPerBar, onSelection, onApply, onTrackToggle, onTrackCollapse, onCreateMidiClip, onOpenInspector, notify }: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const clipboardScope = useRef<HTMLElement>(null);
  const clipboardBusy = useRef(false);
  const visibleRows = useMemo(() => trackHierarchyRows(project, true), [project]);
  const allRows = useMemo(() => trackHierarchyRows(project), [project]);
  const visibleTrackIds = useMemo(() => new Set(visibleRows.map(row => row.track.id)), [visibleRows]);
  const visibleTrackOrder = useMemo(() => visibleRows.map(row => row.track.id), [visibleRows]);
  const trackButtons = useRef(new Map<string, HTMLButtonElement>());
  const trackSelection = useRef<{ trackIds: readonly string[]; anchorId?: string }>({ trackIds: [] });
  const clipSelection = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const nextIds = selection?.trackIds ?? []; const previous = trackSelection.current.trackIds;
    if (!selection) trackSelection.current.anchorId = undefined;
    else if (selection.clipIds.length || previous.length !== nextIds.length || previous.some((id, index) => id !== nextIds[index])) trackSelection.current.anchorId = nextIds[0];
    trackSelection.current.trackIds = nextIds;
    clipSelection.current = selection?.clipIds ?? [];
  }, [selection]);
  useLayoutEffect(() => {
    if (!selection?.clipIds.length) return;
    const next = clipMembersSelection(project, selection.clipIds, selection.trackIds);
    const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
    if (sameIds(next.clipIds, selection.clipIds) && sameIds(next.trackIds, selection.trackIds) && next.startTick === selection.startTick && next.endTick === selection.endTick) return;
    clipSelection.current = next.clipIds; onSelection(next);
    void window.aimuse.updateSelection(next).catch(cause => notify(cause instanceof Error ? cause.message : String(cause)));
  }, [project, selection, onSelection, notify]);
  const [viewport, setViewport] = useState({ left: 0, width: 1200 });
  const meterMap = useMemo(() => createMeterMap(project), [project]);
  useEffect(() => {
    const element = scrollRef.current; if (!element) return;
    const observer = new ResizeObserver(() => setViewport(previous => ({ ...previous, width: element.clientWidth })));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const [tool, setTool] = useState<TimelineTool>('select');
  const [snapTicks, setSnapTicks] = useState(240);
  const selectClip = (clip: Clip, toggle = false) => {
    const next = toggle ? selectClipMembers(project, clipSelection.current, clip.id, true) : { trackIds: [clip.trackId], clipIds: [clip.id], startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks };
    if (!next) return;
    clipSelection.current = next.clipIds;
    onSelection(next);
    void window.aimuse.updateSelection(next).catch((cause) => notify(cause instanceof Error ? cause.message : String(cause)));
  };
  const { gesture: drag, lockStatus: gestureLockStatus, begin: beginDrag, move: moveDrag, end: endDrag, cancel: cancelDrag, releaseLock: releaseGestureLock, keyboardEdit, deleteClips, moveClips, trimClips, isPending: isClipEditPending } = useClipGesture({ project, visibleTrackIds, onApply, onSelectClip: selectClip, onDeleteClip: clip => { selectTrack(clip.trackId); scrollRef.current?.focus(); }, notify, blocked: () => clipboardBusy.current || trackEditing.isPending(), onBegin: () => { clipboard.releaseLock(); trackEditing.releaseLock(); } });
  const clipboard = useClipClipboard({ project, ids: selection?.clipIds ?? [], defaultTick: transport.tick, scope: clipboardScope, busyGate: clipboardBusy, blocked: () => creatingMidiClip || isClipEditPending() || structureEditing.isPending() || trackEditing.isPending(), onBegin: () => { releaseGestureLock(); structureEditing.releaseLock(); trackEditing.releaseLock(); }, onApply, notify, onCut: plan => { selectTrack(plan.members[0].trackId); scrollRef.current?.focus(); }, onPaste: paste => { const next = { clipIds: paste.clipIds, trackIds: paste.trackIds, startTick: paste.startTick, endTick: paste.endTick }; clipSelection.current = next.clipIds; onSelection(next); void window.aimuse.updateSelection(next).catch(cause => notify(cause instanceof Error ? cause.message : String(cause))); scrollRef.current?.focus(); } });
  const releaseLock = () => { releaseGestureLock(); clipboard.releaseLock(); trackEditing.releaseLock(); };
  const humanLockStatus = gestureLockStatus ?? clipboard.lockStatus;
  const [scrubTick, setScrubTick] = useState<number>();
  const scrubPointerRef = useRef<number | undefined>(undefined);
  const pendingSeekRef = useRef<number | undefined>(undefined);
  const seekRunningRef = useRef(false);
  const ticksPerPixel = 4 * PPQ / pixelsPerBar;
  const clipEditPending = Boolean(clipboard.busy) || Boolean(drag) || Boolean(humanLockStatus && humanLockStatus.phase !== 'grace');
  const structureEditing = useArrangementGesture({ project, ticksPerPixel, snapTicks, blocked: clipEditPending, blockedNow: () => clipboardBusy.current || trackEditing.isPending(), onBegin: releaseLock, onApply, notify });
  const trackEditing = useTrackMoveGesture({ project, commands: trackCommands, blocked: () => creatingMidiClip || isClipEditPending() || clipboard.isPending() || structureEditing.isPending(), onBegin: () => { releaseGestureLock(); clipboard.releaseLock(); structureEditing.releaseLock(); }, onApply, notify });
  const sections = project.sectionOrder.map(id => project.sections[id]);
  const markers = project.markerOrder.map(id => project.markers[id]);
  const structureLabel = structureEditing.lockStatus?.subjectType === 'marker' ? 'Marker' : 'Section';
  const selectedLoopClip = selection?.clipIds.length === 1 ? project.clips[selection.clipIds[0]] : undefined;
  const selectedClipRange = selection?.clipIds.length ? clipMembersSelection(project, selection.clipIds) : selection;
  const editPending = clipEditPending || Boolean(structureEditing.gesture) || Boolean(trackEditing.gesture);
  const viewEditPending = Boolean(clipboard.busy) || Boolean(drag) || Boolean(structureEditing.gesture) || Boolean(trackEditing.gesture) || Boolean(clipEditPending && humanLockStatus && humanLockStatus.clipIds.length > 1);
  const selectionStart = selectedClipRange?.startTick;
  const selectionEnd = selectedClipRange?.endTick;
  const canLoopSelection = selectionStart !== undefined && selectionEnd !== undefined && Number.isSafeInteger(selectionStart) && Number.isSafeInteger(selectionEnd) && selectionEnd > selectionStart;
  const loopSelection = () => {
    if (!canLoopSelection) return;
    void window.aimuse.transport('loop', { loopEnabled: true, loopStartTick: selectionStart, loopEndTick: selectionEnd }).catch(cause => notify(cause instanceof Error ? cause.message : String(cause)));
  };
  const clips = Object.values(project.clips);
  const lastTick = markers.reduce((end, marker) => Math.max(end, marker.endTick ?? marker.tick), sections.reduce((end, section) => Math.max(end, section.endTick), clips.reduce((end, clip) => Math.max(end, clip.startTick + clip.durationTicks), 16 * 4 * PPQ)));
  const bars = Math.ceil(lastTick / (4 * PPQ)) + 4;
  const contentWidth = bars * pixelsPerBar;
  const rulerBars = meterMap.barsInRange(Math.max(0, viewport.left - 60) * ticksPerPixel, Math.min(contentWidth, viewport.left + viewport.width) * ticksPerPixel);
  const gridStep = snapTicks * 2 ** Math.max(0, Math.ceil(Math.log2(8 * ticksPerPixel / snapTicks)));
  const gridStart = Math.ceil(Math.max(0, viewport.left - 60) * ticksPerPixel / gridStep) * gridStep;
  const gridEnd = Math.min(contentWidth, viewport.left + viewport.width) * ticksPerPixel;
  const gridTicks = snapTicks === 1 ? [] : Array.from({ length: Math.max(0, Math.ceil((gridEnd - gridStart) / gridStep)) }, (_, index) => gridStart + index * gridStep);
  const displayTick = scrubTick ?? transport.tick;
  const selectedTracks = new Set(selection?.trackIds.filter(id => Boolean(project.tracks[id])) ?? []);
  const lockedEntities = new Set<string>();
  if (humanLockStatus && humanLockStatus.phase !== 'acquiring') {
    for (const id of [...humanLockStatus.clipIds, ...humanLockStatus.trackIds]) lockedEntities.add(id);
  }
  const { entries: trackLayout, height: totalTrackHeight } = trackHierarchyLayout(visibleRows, TRACK_HEIGHT, COLLAPSED_TRACK_HEIGHT);

  const selectTrack = (trackId: string, event?: TrackSelectEvent) => {
    const selected = selectTrackMembers(visibleTrackOrder, trackSelection.current.trackIds.filter(id => Boolean(project.tracks[id])), trackId, trackSelection.current.anchorId, { toggle: Boolean(event?.ctrlKey || event?.metaKey), range: event?.shiftKey });
    if (!selected) return;
    trackSelection.current = selected;
    const next = { trackIds: selected.trackIds, clipIds: [] };
    onSelection(next);
    void window.aimuse.updateSelection(next).catch((cause) => notify(cause instanceof Error ? cause.message : String(cause)));
  };

  const trackKeyDown = (trackId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation(); if (!event.repeat) selectTrack(trackId, event); return;
    }
    if (event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation(); const next = adjacentTrack(visibleTrackOrder, trackId, event.key as 'ArrowUp' | 'ArrowDown' | 'Home' | 'End');
    if (!next || next === trackId) return;
    selectTrack(next, event); const button = trackButtons.current.get(next); button?.focus({ preventScroll: true }); button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };



  const splitClip = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (event.button !== 0 || event.detail > 1) return;
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const rawTick = clip.startTick + (event.clientX - rect.left) * ticksPerPixel;
    const tick = Math.round(rawTick / snapTicks) * snapTicks;
    if (tick <= clip.startTick || tick >= clip.startTick + clip.durationTicks) { notify('Choose a snap point inside the clip, or use a finer Timeline snap.'); return; }
    const rightClip = { ...structuredClone(clip), ...entity('clip'), name: `${clip.name} (right)` } as Clip;
    void onApply(transaction(project, `Split “${clip.name}”`, [{ kind: 'clip.split', clipId: clip.id, tick, rightClip, ...(clip.kind === 'audio' ? { preserveSource: true } : { preserveMidiState: true }), expectedRevision: clip.revision }])).then((done) => {
      if (done) onSelection({ trackIds: [clip.trackId], clipIds: [rightClip.id], startTick: tick, endTick: clip.startTick + clip.durationTicks });
    });
  };

  const beginClipGesture = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (structureEditing.isPending() || clipboard.isPending()) { event.preventDefault(); event.stopPropagation(); return; }
    if (tool === 'select' && event.button === 0 && !event.altKey && (event.ctrlKey || event.metaKey)) {
      event.preventDefault(); event.stopPropagation(); if (clipEditPending || isClipEditPending()) return;
      structureEditing.releaseLock(); releaseLock(); selectClip(clip, true); event.currentTarget.focus(); return;
    }
    structureEditing.releaseLock();
    if (tool === 'split') { splitClip(event, clip); return; }
    if (tool === 'draw') { event.stopPropagation(); notify('Draw on an empty instrument lane to create a MIDI clip.'); return; }
    beginDrag(event, clip, ticksPerPixel, snapTicks);
  };

  const clipKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, clip: Clip) => {
    if (event.target !== event.currentTarget || event.altKey || event.nativeEvent.isComposing) return;
    if (structureEditing.isPending() || clipboard.isPending()) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation(); if (event.repeat) return;
      const toggle = Boolean(event.ctrlKey || event.metaKey); if (toggle && (clipEditPending || isClipEditPending())) return;
      structureEditing.releaseLock(); if (toggle) releaseLock(); selectClip(clip, toggle); return;
    }
    if (event.ctrlKey || event.metaKey) return;
    structureEditing.releaseLock();
    const action = event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right' : ['Delete', 'Backspace'].includes(event.key) ? 'delete' : undefined;
    if (!action) return;
    event.preventDefault(); event.stopPropagation();
    if (action === 'delete' && event.repeat) return;
    keyboardEdit(clip, action, event.shiftKey ? 1 : snapTicks, event.currentTarget);
  };

  const createClipAtPointer = (event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>, track: Track) => {
    if (event.button !== 0 || structureEditing.isPending() || creatingMidiClip || clipEditPending || isClipEditPending()) return;
    if (track.kind !== 'instrument') { notify('MIDI clips can only be drawn on instrument tracks.'); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const lastGridTick = Math.floor((Number.MAX_SAFE_INTEGER - 16 * PPQ) / snapTicks) * snapTicks;
    const tick = Math.max(0, Math.min(lastGridTick, Math.round((event.clientX - rect.left) * ticksPerPixel / snapTicks) * snapTicks));
    onCreateMidiClip(track.id, tick);
  };

  const tickAtPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return timelineTickFromPointer(event.clientX, rect.left, ticksPerPixel);
  };

  const flushSeek = () => {
    if (seekRunningRef.current || pendingSeekRef.current === undefined) return;
    const tick = pendingSeekRef.current;
    pendingSeekRef.current = undefined;
    seekRunningRef.current = true;
    void window.aimuse.transport('seek', { tick }).catch((cause) => notify(cause instanceof Error ? cause.message : String(cause))).finally(() => {
      seekRunningRef.current = false;
      if (pendingSeekRef.current !== undefined) flushSeek();
      else if (scrubPointerRef.current === undefined) setScrubTick(undefined);
    });
  };

  const queueSeek = (tick: number) => {
    pendingSeekRef.current = tick;
    flushSeek();
  };

  const beginScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubPointerRef.current = event.pointerId;
    const tick = tickAtPointer(event);
    setScrubTick(tick);
    queueSeek(tick);
  };

  const moveScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current !== event.pointerId) return;
    event.preventDefault();
    const tick = tickAtPointer(event);
    setScrubTick(tick);
    queueSeek(tick);
  };

  const endScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current !== event.pointerId) return;
    const tick = tickAtPointer(event);
    setScrubTick(tick);
    scrubPointerRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    queueSeek(tick);
  };

  const cancelScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current !== event.pointerId) return;
    scrubPointerRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!seekRunningRef.current && pendingSeekRef.current === undefined) setScrubTick(undefined);
  };

  const groupEditNotice = selection && selection.clipIds.length > 1
    ? selection.clipIds.length > MAX_CLIP_GROUP_EDIT_COUNT ? 'Move, trim or delete at most ' + MAX_CLIP_GROUP_EDIT_COUNT + ' clips at once. Choose fewer clips to edit. Loop and render can keep the complete selected range.'
      : !Number.isSafeInteger(project.revision) || project.revision < 0 || !Number.isSafeInteger(project.revision + 1) ? 'Grouped clip edits are unavailable because this project reached its edit limit.'
        : selection.clipIds.some(id => project.clips[id] && !Number.isSafeInteger(project.clips[id].revision + 1)) ? 'Moving or trimming is unavailable because a selected clip reached its edit limit. These clips can still be deleted.'
          : undefined
    : undefined;
  return <section className="timeline-shell" aria-label="Arrangement timeline" ref={clipboardScope}>
    <div className={`timeline-toolbar has-clipboard ${selection && selection.clipIds.length > 1 ? 'has-clip-group' : ''}`}>
      <div className="arrangement-title"><GripVertical size={14} /><strong>Arrangement</strong><span>{project.kind === 'song' ? 'Song' : 'SFX canvas'}</span></div>
      <div className="timeline-tools" role="toolbar" aria-label="Timeline tools">
        <button className="tool clip-group-edit clip-clipboard-action" aria-label="Copy selected clips" aria-disabled={editPending || !selection?.clipIds.length} title="Copy the complete selected clip set" onClick={event => { if (selection?.clipIds.length) clipboard.action('copy', event.currentTarget); }}><Copy size={14} /></button>
        <button className="tool clip-group-edit clip-clipboard-action" aria-label="Cut selected clips" aria-disabled={editPending || !selection?.clipIds.length} title="Copy first, then remove every selected clip in one guarded edit" onClick={event => { if (selection?.clipIds.length) clipboard.action('cut', event.currentTarget); }}><ClipboardMinus size={14} /></button>
        <button className="tool clip-group-edit clip-clipboard-action" aria-label="Paste clips" aria-disabled={editPending} title="Read copied clips and choose an exact destination in this project" onClick={event => clipboard.action('paste', event.currentTarget)}><ClipboardPaste size={14} /></button>
        <button className={`tool ${tool === 'select' ? 'active' : ''}`} disabled={viewEditPending} onClick={() => setTool('select')} aria-label="Select tool" aria-pressed={tool === 'select'} title="Select and move clips"><MousePointer2 size={15} /></button><button className={`tool ${tool === 'split' ? 'active' : ''}`} disabled={viewEditPending} onClick={() => setTool('split')} aria-label="Split tool" aria-pressed={tool === 'split'} title="Split a clip"><Scissors size={14} /></button><button className={`tool ${tool === 'draw' ? 'active' : ''}`} disabled={viewEditPending || creatingMidiClip} onClick={() => setTool('draw')} aria-label="Draw MIDI clip tool" aria-pressed={tool === 'draw'} title="Draw MIDI clips"><Pencil size={14} /></button>
        <button className="loop-selection" onClick={loopSelection} disabled={!canLoopSelection} title="Set and enable a loop from the selected range">↻ Loop selection</button>
        <button className="tool" aria-label="Delete selected clip" title="Delete selected clip (Delete or Backspace when the clip has focus)" disabled={!selectedLoopClip || editPending} onClick={event => { if (selectedLoopClip && !structureEditing.isPending()) { structureEditing.releaseLock(); keyboardEdit(selectedLoopClip, 'delete', snapTicks, event.currentTarget); } }}><Trash2 size={13} /></button>
        {selection && selection.clipIds.length > 1 && <button className="tool clip-group-delete" aria-label="Delete selected clips" title={`Delete ${selection.clipIds.length} selected clips, including hidden members. Undo restores the edit.`} disabled={editPending || Boolean(structureEditing.gesture) || !clipGroupCapture(project, selection.clipIds)} onClick={event => { if (!structureEditing.isPending() && !isClipEditPending()) { structureEditing.releaseLock(); deleteClips(selection.clipIds, event.currentTarget); } }}><Trash2 size={13} /><span>{selection.clipIds.length}</span></button>}
        {selection && selection.clipIds.length > 1 && ([-1, 1] as const).map(direction => <button key={direction} className="tool clip-group-edit" aria-label={`Move selected clips ${direction === -1 ? 'earlier' : 'later'}`} title={`Move ${selection.clipIds.length} selected clips to the ${direction === -1 ? 'previous' : 'next'} grid point. Shift-click moves one tick; offsets and clip order stay unchanged.`} aria-disabled={editPending || Boolean(structureEditing.gesture) || !clipStepSubject(project, selection.clipIds, direction, snapTicks)} onClick={event => { if (!structureEditing.isPending() && !isClipEditPending() && clipStepSubject(project, selection.clipIds, direction, event.shiftKey ? 1 : snapTicks)) { structureEditing.releaseLock(); moveClips(selection.clipIds, direction, event.shiftKey ? 1 : snapTicks, event.currentTarget); } }}>{direction === -1 ? '←' : '→'}</button>)}
        {selection && selection.clipIds.length > 1 && ([-1, 1] as const).map(direction => {
          const gridTrim = clipTrimStepSubject(project, selection.clipIds, direction, snapTicks); const fineTrim = snapTicks === 1 ? gridTrim : clipTrimStepSubject(project, selection.clipIds, direction, 1);
          return <button key={`trim-${direction}`} className="tool clip-group-edit" aria-label={`${direction === -1 ? 'Shorten' : 'Lengthen'} selected clips`} title={`${direction === -1 ? 'Shorten' : 'Lengthen'} ${selection.clipIds.length} selected clip ends by one common amount towards the ${direction === -1 ? 'previous' : 'next'} grid point at the latest end. Shift-click uses one tick. Starts, source settings and loop periods stay unchanged.${!gridTrim && fineTrim ? ' This grid step is unavailable; choose a finer grid or Shift-click.' : ''}`} aria-disabled={editPending || Boolean(structureEditing.gesture) || !(gridTrim || fineTrim)} onClick={event => {
            if (structureEditing.isPending() || isClipEditPending()) return;
            const step = event.shiftKey ? 1 : snapTicks; if (!clipTrimStepSubject(project, selection.clipIds, direction, step)) { if (fineTrim) notify('This group trim needs a finer Timeline grid or Shift-click for one tick.'); return; }
            structureEditing.releaseLock(); trimClips(selection.clipIds, direction, step, event.currentTarget);
          }}>{direction === -1 ? '↤' : '↦'}</button>;
        })}
        <label className="snap-control" title="Clip, marker and section gestures snap to song tick zero. Range bounds clamp to a valid range. Some grid lines are hidden when zoomed out. The ruler seeks without snapping.">Snap <select aria-label="Timeline snap" value={snapTicks} disabled={viewEditPending} onChange={event => setSnapTicks(Number(event.target.value))}>{SNAP_OPTIONS.map(([ticks, label]) => <option key={ticks} value={ticks}>{label}</option>)}</select></label>
        <label className="zoom-control">−<input type="range" min="48" max="220" value={pixelsPerBar} disabled={viewEditPending} onChange={(event) => onPixelsPerBar(Number(event.target.value))} aria-label="Timeline zoom" />＋</label>
      </div>
      {groupEditNotice && <p role="status" aria-label="Clip group edit limits" style={{ gridColumn: '1 / -1', flexBasis: '100%', margin: '4px 0', fontSize: 11, lineHeight: 1.4 }}>{groupEditNotice}</p>}
      {(trackEditing.gesture || trackEditing.lockStatus) && <div className="track-move-feedback" role="status" aria-label="Track move" aria-live="polite">{trackEditing.gesture ? `${trackEditing.gesture.phase === 'preview' ? 'Move' : 'Saving move for'} “${trackEditing.gesture.subject.source.name}” · ${trackEditing.gesture.plan?.label ?? 'Choose a row edge or folder center'}` : `Track move saved · protected for ${trackEditing.lockStatus?.phase === 'grace' ? trackEditing.lockStatus.secondsRemaining : 0}s`}{trackEditing.lockStatus?.phase === 'grace' && <button onClick={trackEditing.releaseLock} aria-label="Release track move protection">Release protection</button>}</div>}
    </div>
    {clipboard.busy && clipboard.busy !== 'draft' && <div className="clip-clipboard-status" role="status" aria-live="polite">{clipboard.busy === 'copy' ? 'Copying clips…' : clipboard.busy === 'cut' ? 'Copying clips before Cut…' : clipboard.busy === 'read' ? 'Reading copied clips…' : 'Saving protected clip edit…'}</div>}
    <ClipPasteForm clipboard={clipboard} />
    <div className="timeline-grid" style={{ gridTemplateRows: `50px ${markers.length ? 'max-content ' : ''}${sections.length ? 'max-content ' : ''}max-content` }} ref={scrollRef} tabIndex={-1} onScroll={event => { const { scrollLeft: left, clientWidth: width } = event.currentTarget; setViewport(previous => previous.left === left && previous.width === width ? previous : { left, width }); }}>
      <div className="timeline-corner"><span>Tracks</span><button onClick={onOpenInspector} aria-label="Arrangement menu"><MoreHorizontal size={16} /></button></div>
      <div className={`ruler ${scrubTick === undefined ? '' : 'scrubbing'}`} style={{ width: contentWidth }} onPointerDown={beginScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={cancelScrub} aria-label="Timeline ruler. Click or drag to seek.">
        {rulerBars.map(bar => {
          const width = (bar.endTick - bar.tick) / ticksPerPixel; const beatWidth = bar.ticksPerBeat / ticksPerPixel;
          const showLabel = (bar.number - 1) % Math.max(1, Math.ceil(36 / width)) === 0;
          return <div className="ruler-bar" key={bar.tick} data-tick={bar.tick} data-meter={`${bar.numerator}/${bar.denominator}`} title={`Bar ${bar.number} · ${bar.numerator}/${bar.denominator} · tick ${bar.tick}`} style={{ left: bar.tick / ticksPerPixel, width }}>{showLabel && <span>{bar.number}</span>}{beatWidth >= 6 && Array.from({ length: Math.ceil((bar.endTick - bar.tick) / bar.ticksPerBeat) - 1 }, (_, index) => <i key={index} style={{ left: (index + 1) * beatWidth }} />)}</div>;
        })}
        {transport.loopEnabled && <div className="ruler-loop" role="img" aria-label={`Loop from tick ${transport.loopStartTick} to ${transport.loopEndTick}`} style={{ left: transport.loopStartTick / ticksPerPixel, width: Math.max(1, (transport.loopEndTick - transport.loopStartTick) / ticksPerPixel) }} />}
        <div className="playhead-head" style={{ left: displayTick / (4 * PPQ) * pixelsPerBar }}><i /></div>
      </div>
      {markers.length > 0 && <MarkerLane markers={markers} ticksPerPixel={ticksPerPixel} contentWidth={contentWidth} editing={structureEditing} blocked={clipEditPending} onSeek={tick => { void window.aimuse.transport('seek', { tick }).catch(cause => notify(cause instanceof Error ? cause.message : String(cause))); }} />}
      {sections.length > 0 && <SectionLane sections={sections} ticksPerPixel={ticksPerPixel} contentWidth={contentWidth} editing={structureEditing} blocked={clipEditPending} />}
      <div className="track-headers" role="group" aria-label="Arrangement tracks">
        {visibleRows.map(({ track, depth }) => {
          const locked = agents.some((agent) => agent.range?.trackIds?.includes(track.id));
          return <TrackHeader key={track.id} track={track} depth={depth} busy={trackCommands.busy(track.id)} status={trackCommands.status(track.id)} moves={trackEditing} selected={selectedTracks.has(track.id)} locked={locked || lockedEntities.has(track.id)} identityRef={element => { if (element) trackButtons.current.set(track.id, element); else trackButtons.current.delete(track.id); }} onKeyDown={event => trackKeyDown(track.id, event)} onSelect={event => selectTrack(track.id, event)} onToggle={(field) => onTrackToggle(track, field)} onCollapse={() => onTrackCollapse(track)} />;
        })}
      </div>
      <div className={`track-lanes tool-${tool}`} style={{ width: contentWidth, height: totalTrackHeight }}>
        {trackLayout.map(({ trackId, top, height }) => {
          const track = project.tracks[trackId];
          return <div className={`track-lane ${selectedTracks.has(track.id) ? 'selected' : ''} ${track.collapsed ? 'collapsed' : ''}`} key={track.id} data-track-id={track.id} style={{ top, height }} onPointerDown={(event) => { if (clipboard.isPending()) { event.preventDefault(); event.stopPropagation(); return; } selectTrack(track.id, tool === 'select' ? event : undefined); if (tool === 'draw' && event.target === event.currentTarget) createClipAtPointer(event, track); }} onDoubleClick={(event) => { if (tool === 'select' && event.target === event.currentTarget) createClipAtPointer(event, track); }}>
            {gridTicks.map(tick => <i className="snap-grid" key={`snap-${tick}`} data-tick={tick} style={{ left: tick / ticksPerPixel }} />)}
            {rulerBars.map(bar => <i className="bar-grid" key={bar.tick} style={{ left: bar.tick / ticksPerPixel, width: (bar.endTick - bar.tick) / ticksPerPixel }} />)}
            {!track.collapsed && track.clipIds.map((clipId) => {
              const clip = project.clips[clipId];
              if (!clip) return null;
              const previewTick = drag?.clipId === clip.id ? drag.previewTick : clip.startTick;
              const left = previewTick / (4 * PPQ) * pixelsPerBar;
              const width = Math.max(20, clip.durationTicks / (4 * PPQ) * pixelsPerBar);
              const selected = Boolean(selection?.clipIds.includes(clip.id));
              return <div
                className={`arrangement-clip ${clip.kind} ${selected ? 'selected' : ''} ${clip.muted ? 'muted' : ''} ${drag?.clipId === clip.id ? 'dragging' : ''} ${humanLockStatus?.clipIds.includes(clip.id) && humanLockStatus.phase !== 'acquiring' ? 'human-protected' : ''}`}
                key={clip.id} style={{ left, width, '--clip-color': clip.color } as React.CSSProperties}
                onPointerDown={(event) => beginClipGesture(event, clip)} onPointerMove={tool === 'select' ? moveDrag : undefined} onPointerUp={tool === 'select' ? endDrag : undefined} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} onDoubleClick={tool === 'select' ? onOpenInspector : undefined}
                role="button" tabIndex={0} aria-pressed={selected} onKeyDown={event => clipKeyDown(event, clip)} aria-keyshortcuts="Enter Space Control+Enter Meta+Enter Control+Space Meta+Space ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Delete Backspace" title="Enter or Space selects. Ctrl/Command click, Enter or Space toggles a clip in the selected range. Left/Right moves the focused clip to the next snap point; Shift moves one tick. Delete/Backspace removes the focused clip. Undo restores edits." aria-label={`${clip.name}, ${clip.kind} clip at ${barBeat(clip.startTick, project)}`}
              >
                <div className="clip-title"><span>{clip.name}</span>{clip.loopEnabled && <span className="loop-badge">↻</span>}</div>
                {clip.kind === 'audio' ? <SourceWaveform project={project} clip={clip} /> : <MidiPreview clip={clip} />}
                {clip.fadeIn.durationTicks > 0 && <span className="fade-in" />}{clip.fadeOut.durationTicks > 0 && <span className="fade-out" />}
              </div>;
            })}
            {!track.collapsed && Object.values(project.automationLanes).filter((lane) => lane.trackId === track.id && lane.visible).map((lane) => <svg className={`automation-preview${lane.bypassed ? ' bypassed' : ''}`} key={lane.id} viewBox={`0 0 ${contentWidth} ${height}`} preserveAspectRatio="none"><polyline points={automationPolyline(lane, contentWidth / pixelsPerBar * 4 * PPQ, contentWidth, height)} /></svg>)}
          </div>;
        })}
        {agents.filter((agent) => agent.range).map((agent) => {
          const range = agent.range!;
          const selectedLayouts = range.trackIds?.length ? trackLayout.filter((entry) => range.trackIds!.includes(entry.trackId)) : trackLayout;
          const top = selectedLayouts.length ? Math.min(...selectedLayouts.map((entry) => entry.top)) : 0;
          const bottom = selectedLayouts.length ? Math.max(...selectedLayouts.map((entry) => entry.top + entry.height)) : totalTrackHeight;
          return <div className="agent-range" key={agent.actor.id} style={{ left: range.startTick / (4 * PPQ) * pixelsPerBar, width: Math.max(4, (range.endTick - range.startTick) / (4 * PPQ) * pixelsPerBar), top, height: Math.max(1, bottom - top), '--actor-color': agent.actor.color } as React.CSSProperties}><span>{agent.actor.name}</span></div>;
        })}
        <div className="playhead-line" style={{ left: displayTick / (4 * PPQ) * pixelsPerBar, height: totalTrackHeight }} />
      </div>
    </div>
    <div className="timeline-status"><span>{visibleRows.length === allRows.length ? allRows.length : `${visibleRows.length} of ${allRows.length}`} tracks</span>{selectedTracks.size > 1 && <span>{selectedTracks.size} selected</span>}<span>{Object.keys(project.clips).length} clips</span><span>{project.settings.sampleRate / 1_000} kHz · 32-bit float</span>{humanLockStatus && <><span className="human-lock-status" role="status" aria-live="polite"><LockKeyhole size={11} />{humanLockStatus.phase === 'grace' ? `Human edit protected · ${humanLockStatus.secondsRemaining}s` : humanLockStatus.phase === 'acquiring' ? 'Acquiring human edit lock…' : humanLockStatus.phase === 'committing' ? 'Saving protected clip edit…' : 'Human edit lock active'}{humanLockStatus.clipIds.length > 1 && ` · ${humanLockStatus.clipIds.length} clips`}</span><button className="human-lock-release" onClick={releaseLock} aria-label="Release human edit lock now">Release now</button></>}{structureEditing.lockStatus && <><span className={`${structureEditing.lockStatus.subjectType}-lock-status`} role="status" aria-live="polite">{structureEditing.lockStatus.phase === 'grace' ? `${structureLabel} protected · ${structureEditing.lockStatus.secondsRemaining}s` : structureEditing.lockStatus.phase === 'acquiring' ? `Acquiring ${structureEditing.lockStatus.subjectType} lock…` : structureEditing.lockStatus.phase === 'committing' ? `Saving protected ${structureEditing.lockStatus.subjectType}…` : `${structureLabel} lock active`}</span><button className="human-lock-release" disabled={structureEditing.gesture?.phase === 'sent'} onClick={structureEditing.releaseLock} aria-label={`Release ${structureEditing.lockStatus.subjectType} edit lock now`}>Release now</button></>}<span className="timeline-position">{barBeat(displayTick, project)}</span></div>
  </section>;
}
