import { StudioCommands, type StudioCommand } from './StudioCommands';
import { StartScreen } from './StartScreen';
import { compileStarter, StarterSchema, starterNames, type StarterKind } from '../common/music-starters';
import { StarterLibrary, type StarterOptions } from './StarterLibrary';
import { EngineReadouts } from './EngineReadouts';
import { createMeterMap } from '../../packages/core/src/meter';
import { AudioExportOptionsPanel } from './AudioExportOptions';
import { MasterWavExport } from './MasterWavExport';
import { useProjectExport } from './use-project-export';
import { hasExportSelection, type AudioExportOptions } from './audio-export-options';
import { useCallback, useEffect, useRef, useState } from 'react';
import { tempoAtTick } from '../../packages/core/src/time';
import {
  Activity, AudioLines, Moon, Sun, LayoutGrid, Bot, ChevronDown, Circle, FolderOpen, HardDriveDownload,
  KeyboardMusic, Layers3, ListMusic, Menu, Pause, Play, Plus, Redo2, Save, SaveAll,
  SkipBack, SlidersHorizontal, Search, PanelRight, PanelLeft, Repeat2, Metronome, Square, Undo2, X, Zap,
} from 'lucide-react';
import type { AudioClip, BuiltinDeviceKind, MediaAsset, ProjectKind, SfxDeliverable, Track, TrackKind } from '@aimuse/core';
import { AGENT_CLIENTS, agentClientDescriptor, type AgentClientId, type AgentClientSetupResult } from '../common/agent-clients';
import type { TimelineSelection } from '../common/contracts';
import { useProjectSelection } from './use-project-selection';
import { clipMembersSelection } from './clip-selection';
import { rootTrackInsertion } from './track-hierarchy';
import { BottomDock, type DockView } from './BottomDock';
import { CommitNumberInput } from './CommitControls';
import { useResponsivePanels } from './use-responsive-panels';
import { ModalDialog } from './ModalDialog';
import { VariantsDialog } from './VariantsDialog';
import { LeftBrowser, RightSidebar, type BrowserTab, type RightTab } from './Sidebars';
import { Timeline } from './Timeline';
import { barBeat, entity, formatTime, HUMAN, makeBuiltinDevice, makeMidiClip, makeTrack, transaction } from './editor-helpers';
import { useWorkspace } from './use-workspace';
import { useProjectInsertion } from './use-project-insertion';
import { useMixAnalysis } from './use-mix-analysis';
import { useProjectEntityCommands } from './use-project-entity-commands';
import { useProjectNameEditing } from './use-project-name-editing';
import { useProjectMediaRender } from './use-project-media-render';
import { useJobActions } from './use-job-actions';
import { usePlaybackRequests } from './use-playback-requests';
import { StartingTempo } from './StartingTempo';
import { ProjectDocumentTab } from './ProjectDocumentTab';

const trackKinds: Array<{ kind: TrackKind; label: string; detail: string; icon: typeof AudioLines }> = [
  { kind: 'audio', label: 'Audio track', detail: 'Arrange imported audio', icon: AudioLines },
  { kind: 'instrument', label: 'Instrument track', detail: 'MIDI with an instrument', icon: KeyboardMusic },
  { kind: 'midi', label: 'External MIDI', detail: 'Hardware MIDI is planned for a later release', icon: ListMusic },
  { kind: 'folder', label: 'Folder', detail: 'Group related tracks', icon: Layers3 },
  { kind: 'aux', label: 'Return / bus', detail: 'Sends and submixes', icon: SlidersHorizontal },
];

interface AgentSetupScope { loading: boolean; copying: boolean; result?: AgentClientSetupResult }

export function App() {
  const workspace = useWorkspace();
  const apply = workspace.apply;
  const snapshot = workspace.snapshot;
  const project = snapshot?.activeProject;
  const jobActions = useJobActions(snapshot?.jobs ?? [], workspace.refresh);
  const playback = usePlaybackRequests(project?.id, message => workspace.notify(message, 'warning'));
  const openProjectIds = snapshot?.projects.map(entry => entry.id) ?? [];
  const mixMeasurements = useMixAnalysis(project, openProjectIds);
  const sfxInsertion = useProjectInsertion(project?.id, 'SFX deliverable', openProjectIds);
  const markerInsertion = useProjectInsertion(project?.id, 'Marker', openProjectIds);
  const sectionInsertion = useProjectInsertion(project?.id, 'Section', openProjectIds);
  const sendInsertion = useProjectInsertion(project?.id, 'Return/send', openProjectIds);
  const trackInsertion = useProjectInsertion(project?.id, 'Track', openProjectIds);
  const midiClipInsertion = useProjectInsertion(project?.id, 'MIDI clip', openProjectIds);
  const deviceInsertion = useProjectInsertion(project?.id, 'Device', openProjectIds);
  const audioPlacement = useProjectInsertion(project?.id, 'Audio clip', openProjectIds);
  const mediaImport = useProjectInsertion(project?.id, 'Media import', openProjectIds);
  const mediaRender = useProjectMediaRender(project?.id, openProjectIds, snapshot?.jobs ?? []);
  const exportCommand = useProjectInsertion(project?.id, 'Export', openProjectIds);
  const projectSave = useProjectInsertion(project?.id, 'Project save', openProjectIds);
  const checkpointCreation = useProjectInsertion(project?.id, 'Checkpoint', openProjectIds);
  const checkpointRestore = useProjectInsertion(project?.id, 'Checkpoint restore', openProjectIds);
  const projectHistory = useProjectInsertion(project?.id, 'Project history', openProjectIds);
  const agentStop = useProjectInsertion(project?.id, 'Stop agents', openProjectIds);
  const sendCommands = useProjectEntityCommands(project?.id, Object.keys(project?.sends ?? {}), 'Send', openProjectIds);
  const deviceCommands = useProjectEntityCommands(project?.id, Object.keys(project?.devices ?? {}), 'Device', openProjectIds);
  const cueCommands = useProjectEntityCommands(project?.id, Object.keys(project?.assets ?? {}), 'Source cue', openProjectIds);
  const trackCommands = useProjectEntityCommands(project?.id, Object.keys(project?.tracks ?? {}), 'Track', openProjectIds);
  const projectNameCommands = useProjectEntityCommands(project?.id, project ? [project.id] : [], 'Project name', openProjectIds);
  const projectNameEditing = useProjectNameEditing(project, snapshot?.projects ?? [], projectNameCommands, apply);
  const [selection, setSelection] = useProjectSelection(project?.id);
  const [browserTab, setBrowserTab] = useState<BrowserTab>('media');
  const [rightTab, setRightTab] = useState<RightTab>('inspector');
  const [dockView, setDockView] = useState<DockView>('piano');
  const [dockHeight, setDockHeight] = useState(() => window.innerHeight <= 730 ? 286 : 368);
  const [dockSize, setDockSize] = useState<'normal' | 'large' | 'collapsed'>('normal');
  const [drawClip, setDrawClip] = useState<string>();
  const [starterProject, setStarterProject] = useState<string>();
  const [light, setLight] = useState(() => {
    try { return localStorage.getItem('aimuse.theme') === 'light'; } catch { return false; }
  });
  useEffect(() => {
    const theme = light ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('aimuse.theme', theme); } catch { /* The preference stays local to this window. */ }
  }, [light]);
  useEffect(() => { setStarterProject(undefined); }, [project?.id]);
  const themeLabel = light ? 'Switch to dark theme' : 'Switch to light theme';
  const [commandsOpen, setCommandsOpen] = useState(false);
  const showDock = useCallback((view: DockView) => {
    setDockSize(size => size === 'collapsed' ? 'normal' : size);
    setDockView(view);
  }, []);
  const [pixelsPerBar, setPixelsPerBar] = useState(108);
  const { compact, leftVisible, rightVisible, showLeft: showLeftPanel, showRight: showRightPanel, toggleLeft: toggleLeftPanel, toggleRight: toggleRightPanel } = useResponsivePanels();
  const [trackMenu, setTrackMenu] = useState(false);
  const [exportMenu, setExportMenu] = useState(false);
  const [audioExportOptions, setAudioExportOptions] = useState<AudioExportOptions>({ range: 'full', tailSeconds: 0 });
  const [newDialog, setNewDialog] = useState<ProjectKind>();
  const [agentDialog, setAgentDialog] = useState(false);
  const [variantsDialog, setVariantsDialog] = useState(false);
  const [agentClient, setAgentClient] = useState<AgentClientId>('codex');
  const [agentSetup, setAgentSetup] = useState<AgentClientSetupResult>();
  const [agentSetupPending, setAgentSetupPending] = useState(false);
  const [agentCopyPending, setAgentCopyPending] = useState(false);
  const [agentSetupFeedback, setAgentSetupFeedback] = useState<{ message: string; warning?: boolean }>();
  const agentSetupScope = useRef<AgentSetupScope>({ loading: false, copying: false });
  const [newName, setNewName] = useState('');
  const runHistory = useCallback((direction: 'undo' | 'redo') => {
    if (!project || !(direction === 'undo' ? snapshot?.canUndo : snapshot?.canRedo)) return;
    const failed = (reason: string) => {
      if (projectHistory.isCurrentAttachment()) workspace.notify(reason, 'warning');
      return { accepted: false, status: `${direction === 'undo' ? 'Undo' : 'Redo'} was not completed: ${reason} Choose Undo or Redo to try again.` };
    };
    void projectHistory.submit(async () => {
      try { const result = await window.aimuse[direction](project.id); return result.status === 'committed' ? true : failed(result.message ?? `History action was not completed (${result.status})`); }
      catch (cause) { return failed(cause instanceof Error ? cause.message : String(cause)); }
    }, direction === 'undo' ? 'Undoing…' : 'Redoing…');
  }, [project, snapshot?.canUndo, snapshot?.canRedo, projectHistory, workspace]);
  useEffect(() => () => { agentSetupScope.current = { loading: false, copying: false }; }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const target = event.target;
      const textEditing = target instanceof HTMLTextAreaElement
        || (target instanceof HTMLInputElement && !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(target.type))
        || (target instanceof HTMLElement && target.isContentEditable);
      const primaryModifier = event.ctrlKey || event.metaKey;
      const historyKey = event.key.toLowerCase();

      if (primaryModifier && !event.altKey && !event.shiftKey && historyKey === 'k' && !event.isComposing) {
        event.preventDefault();
        if (!event.repeat) { setTrackMenu(false); setExportMenu(false); setCommandsOpen(true); }
        return;
      }
      if (event.key === 'Escape' || event.code === 'Escape') {
        setTrackMenu(false); setExportMenu(false);
      }
      if (primaryModifier && !event.altKey && !textEditing && (historyKey === 'z' || historyKey === 'y')) {
        event.preventDefault();
        const redo = historyKey === 'y' || event.shiftKey;
        if (!event.repeat) runHistory(redo ? 'redo' : 'undo');
        return;
      }
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (event.code === 'Space') {
        const nativeAction = target instanceof Element && target.closest('button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"], [role="tab"]');
        if (!project || nativeAction || event.defaultPrevented || event.isComposing || primaryModifier || event.altKey || event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat && !workspace.projectActivationPendingId) void playback.request(snapshot?.transport.status === 'playing' ? 'pause' : 'play');
      }
      if (!primaryModifier && !event.altKey && event.key.toLowerCase() === 'm' && project) void apply(transaction(project, 'Toggle metronome', [{ kind: 'project.settings.update', changes: { metronomeEnabled: !project.settings.metronomeEnabled } }]));
      if (!primaryModifier && !event.altKey && event.key.toLowerCase() === 'b') showDock('piano');
      if (!primaryModifier && !event.altKey && event.key.toLowerCase() === 'a') showDock('automation');
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [apply, project, snapshot?.transport.status, workspace, runHistory, playback, showDock]);

  const currentSelectionRange = project && selection?.clipIds.length ? clipMembersSelection(project, selection.clipIds) : selection;
  const exportProject = useProjectExport({
    project, options: audioExportOptions, selection: currentSelectionRange, command: exportCommand,
    closeMenu: () => setExportMenu(false), notify: workspace.notify,
    showJobs: () => { showRightPanel(); setRightTab('jobs'); },
  });

  if (workspace.loading) return <div className="launch-screen" role="status" aria-label="Workspace observation"><div className="brand-mark"><AudioLines /></div><strong>AIMuse</strong><span>Observing your workspace…</span><i /></div>;
  if (workspace.error) return <div className="fatal-screen"><Zap size={34} /><h1>The workspace could not be observed</h1><p>{workspace.error}</p><button onClick={() => void workspace.refresh()}>Try again</button></div>;
  if (!snapshot) return null;


  const activeTrack = project && selection?.trackIds[0] ? project.tracks[selection.trackIds[0]] : undefined;
  const currentRenderTrackIds = project ? [...new Set(selection?.trackIds ?? [])].filter(id => Object.hasOwn(project.tracks, id) && project.tracks[id].kind !== 'folder') : [];
  const startingTempo = project?.tempoOrder.map(id => project.tempoEvents[id]).findLast(event => event.tick === 0);
  const meter = project ? createMeterMap(project).meterAtTick(snapshot?.transport.tick ?? 0) : undefined;
  const waitingApprovals = snapshot.jobs.filter((job) => job.status === 'waiting-for-user').length;
  const selectedAgentDescriptor = agentClientDescriptor(agentClient);
  const creationObservation = workspace.projectCreationNeedsRefresh && !newDialog && <div className="creation-observation" role="status" aria-label="Project creation" title={workspace.projectCreationError}><span>{workspace.projectCreationPending ? 'Refreshing workspace…' : workspace.projectCreationError}</span><button disabled={workspace.projectCreationPending} aria-busy={workspace.projectCreationPending} onClick={() => void workspace.refreshCreatedProject()}>Refresh workspace</button></div>;

  const openObservation = workspace.projectOpenStatus && <span className="toolbar-open-status" role="status" aria-label="Project open" title={workspace.projectOpenStatus}>{workspace.projectOpenStatus}</span>;

  const perform = async <T,>(action: () => Promise<T>, onSuccess?: (value: T) => void): Promise<T | undefined> => {
    try {
      const value = await action(); onSuccess?.(value); return value;
    } catch (cause) {
      workspace.notify(cause instanceof Error ? cause.message : String(cause), 'warning');
      return undefined;
    }
  };

  const openNewProjectDialog = (kind: ProjectKind) => {
    if (workspace.projectCreationPending || workspace.projectCreationNeedsRefresh) return;
    workspace.clearProjectCreationError(); setNewDialog(kind);
  };
  const closeNewProjectDialog = () => {
    if (workspace.projectCreationPending) return;
    workspace.clearProjectCreationError(); setNewDialog(undefined); setNewName('');
  };
  const submitNewProject = async () => {
    if (!newDialog) return;
    if (await workspace.createProject(newDialog, newName.trim() || undefined)) { setNewDialog(undefined); setNewName(''); }
  };

  const resetAgentSetup = () => {
    agentSetupScope.current = { loading: false, copying: false };
    setAgentSetup(undefined); setAgentSetupPending(false); setAgentCopyPending(false); setAgentSetupFeedback(undefined);
  };
  const openAgentDialog = () => { resetAgentSetup(); setAgentDialog(true); };
  const closeAgentDialog = () => { resetAgentSetup(); setAgentDialog(false); };
  const selectAgentClient = (client: AgentClientId) => { resetAgentSetup(); setAgentClient(client); };
  const stopAgents = async () => {
    if (!project) return;
    const projectId = project.id;
    await agentStop.submit(async () => {
      try {
        const count = await window.aimuse.stopAgents(projectId);
        return { accepted: true, status: `Stopped ${count} agent${count === 1 ? '' : 's'}` };
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        return { accepted: false, status: `Stop agents failed: ${reason} Choose Stop agents to try again.` };
      }
    }, 'Stopping agents…');
  };
  const loadSelectedAgentSettings = async () => {
    if (agentSetupScope.current.loading || agentSetupScope.current.copying) return;
    const scope: AgentSetupScope = { loading: true, copying: false };
    agentSetupScope.current = scope; setAgentSetupPending(true); setAgentSetup(undefined); setAgentSetupFeedback(undefined);
    try {
      const result = await window.aimuse.getAgentClientSettings(agentClient);
      if (agentSetupScope.current !== scope) return;
      if (result.clientId !== agentClient) throw new Error('Setup returned for a different client. Try again.');
      scope.result = result; setAgentSetup(result); setAgentSetupFeedback({ message: `${result.clientName} one-time setup is ready` });
    } catch (cause) {
      if (agentSetupScope.current === scope) setAgentSetupFeedback({ message: cause instanceof Error ? cause.message : String(cause), warning: true });
    } finally {
      if (agentSetupScope.current === scope) { scope.loading = false; setAgentSetupPending(false); }
    }
  };
  const copyAgentSetup = async () => {
    const scope = agentSetupScope.current; const result = scope.result;
    if (!result || scope.loading || scope.copying) return;
    scope.copying = true; setAgentCopyPending(true); setAgentSetupFeedback(undefined);
    try {
      await navigator.clipboard.writeText(result.setupSnippet);
      if (agentSetupScope.current === scope) setAgentSetupFeedback({ message: 'One-time setup copied.' });
    } catch (cause) {
      if (agentSetupScope.current === scope) setAgentSetupFeedback({ message: `Copy failed: ${cause instanceof Error ? cause.message : String(cause)}`, warning: true });
    } finally {
      if (agentSetupScope.current === scope) { scope.copying = false; setAgentCopyPending(false); }
    }
  };

  const setSelectionAndDock = (next?: TimelineSelection) => {
    setSelection(next);
    const clipId = next?.clipIds[0];
    const clip = clipId ? project?.clips[clipId] : undefined;
    if (clip?.kind === 'midi') showDock('piano');
    if (clip?.kind === 'audio') showDock('audio');
  };

  const toggleTrack = (track: Track, field: 'mute' | 'solo' | 'armed') => {
    if (!project) return;
    void trackCommands.submit(track.id, () => apply(transaction(project, `${field === 'armed' ? 'Arm' : field === 'mute' ? 'Mute' : 'Solo'} ${track.name}`, [{ kind: 'track.update', trackId: track.id, changes: { [field]: !track[field] }, expectedRevision: track.revision }]), { preserveRevisions: true }));
  };

  const toggleTrackCollapse = (track: Track) => {
    if (!project) return;
    void trackCommands.submit(track.id, () => apply(transaction(project, `${track.collapsed ? 'Expand' : 'Collapse'} ${track.name}`, [{ kind: 'track.update', trackId: track.id, changes: { collapsed: !track.collapsed }, expectedRevision: track.revision }]), { preserveRevisions: true }));
  };

  const addTrack = (kind: TrackKind) => {
    if (!project) return;
    const track = makeTrack(project, kind);
    const operations: Parameters<typeof transaction>[2] = [{ kind: 'track.add', track, ...rootTrackInsertion(project) }];
    if (kind === 'instrument') operations.push({ kind: 'device.add', device: makeBuiltinDevice(track.id, 'soundfont'), expectedDestinationOrder: [] });
    void trackInsertion.submit(() => apply(transaction(project, `Add ${track.name}`, operations))).then((done) => {
      if (done) setSelectionAndDock({ trackIds: [track.id], clipIds: [] });
    });
    setTrackMenu(false);
  };

  const addMidiClip = (preferredTrackId?: string, preferredStartTick?: number, draw = false) => {
    if (!project) return;
    const preferredTrack = preferredTrackId ? project.tracks[preferredTrackId] : undefined;
    let track = preferredTrack?.kind === 'instrument' ? preferredTrack : activeTrack?.kind === 'instrument' ? activeTrack : Object.values(project.tracks).find((candidate) => candidate.kind === 'instrument');
    const operations: Parameters<typeof transaction>[2] = [];
    if (!track) {
      track = makeTrack(project, 'instrument', 'New instrument');
      operations.push({ kind: 'track.add', track, ...rootTrackInsertion(project) }, { kind: 'device.add', device: makeBuiltinDevice(track.id, 'soundfont'), expectedDestinationOrder: [] });
    }
    if (track.clipIds.length === 0 && track.deviceIds.length === 0 && !operations.some((operation) => operation.kind === 'device.add')) operations.push({ kind: 'device.add', device: makeBuiltinDevice(track.id, 'soundfont'), expectedDestinationOrder: [] });
    const clip = makeMidiClip(track.id, preferredStartTick ?? Math.round(snapshot.transport.tick / 960) * 960);
    operations.push({ kind: 'clip.add', clip });
    void midiClipInsertion.submit(() => apply(transaction(project, 'Create MIDI clip', operations))).then((done) => {
      // The snapshot captured before submission cannot resolve this new clip yet.
      if (done) showDock('piano');
      if (done && draw) { setDrawClip(clip.id); setDockSize('large'); }
      if (done) setSelectionAndDock({ trackIds: [track!.id], clipIds: [clip.id], startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks });
    });
  };

  const openStarters = () => {
    setTrackMenu(false); setExportMenu(false); setStarterProject(project?.id);
  };
  const insertStarter = (options: StarterOptions) => {
    if (!project || midiClipInsertion.busy) return;
    const parsed = StarterSchema.safeParse(options);
    if (!parsed.success) { workspace.notify('Move the playhead earlier before adding a phrase.', 'warning'); return; }
    const { operations, created, range, deliverableId } = compileStarter(parsed.data, HUMAN);
    const insertion = rootTrackInsertion(project);
    for (const op of operations) {
      if (op.kind !== 'track.add') continue;
      op.index = insertion.index;
      op.expectedDestinationOrder = [...insertion.expectedDestinationOrder];
      insertion.expectedDestinationOrder.splice(insertion.index++, 0, op.track.id);
    }
    setStarterProject(undefined);
    void midiClipInsertion.submit(() => apply(transaction(project, 'Add ' + starterNames[options.kind], operations))).then(done => {
      if (!done) return;
      if (deliverableId) { setBrowserTab('sfx'); showLeftPanel(); }
      showDock('piano');
      setSelectionAndDock({ trackIds: [created[0].trackId], clipIds: [created[0].clipId], ...range });
    });
  };
  const addPhrase = (kind: StarterKind) => insertStarter({ kind, at: Math.round(snapshot.transport.tick / 960) });

  const browseDevices = (trackId: string) => {
    if (!project) return;
    const track = project.tracks[trackId]; if (!track) return;
    setSelectionAndDock({ trackIds: [track.id], clipIds: [] });
    void perform(() => window.aimuse.updateSelection({ trackIds: [track.id], clipIds: [] }));
    setBrowserTab(track.kind === 'instrument' ? 'instruments' : 'effects');
    showLeftPanel();
  };

  const addDevice = (kind: BuiltinDeviceKind) => {
    if (!project) return;
    const target = activeTrack && !['folder', 'midi'].includes(activeTrack.kind) ? activeTrack : Object.values(project.tracks).find((track) => track.kind === 'instrument' || track.kind === 'audio');
    if (!target) { workspace.notify('Select an audio, instrument, aux, or master track first.', 'warning'); return; }
    const device = makeBuiltinDevice(target.id, kind);
    const instrument = ['soundfont', 'subtractive-synth', 'sampler', 'drum-rack'].includes(kind);
    const operations: Parameters<typeof transaction>[2] = instrument ? target.deviceIds.map((id) => project.devices[id]).filter((entry) => !entry.bypassed && ['soundfont', 'subtractive-synth', 'sampler', 'drum-rack'].includes(entry.builtinKind ?? '')).map((entry) => ({ kind: 'device.update', deviceId: entry.id, changes: { bypassed: true }, expectedRevision: entry.revision })) : [];
    operations.push({ kind: 'device.add', device, expectedDestinationOrder: [...target.deviceIds], ...(instrument ? { index: 0 } : {}) });
    void deviceInsertion.submit(() => apply(transaction(project, `Add ${device.name}`, operations), { preserveRevisions: true })).then((done) => done && setRightTab('inspector'));
  };

  const toggleMetronome = () => {
    if (!project) return;
    void apply(transaction(project, 'Toggle metronome', [{ kind: 'project.settings.update', changes: { metronomeEnabled: !project.settings.metronomeEnabled } }]));
  };

  const cycleCountIn = () => {
    if (!project) return;
    const values = [0, 1, 2, 4]; const current = values.indexOf(project.settings.countInBars); const countInBars = values[(current + 1) % values.length];
    void apply(transaction(project, 'Change count-in', [{ kind: 'project.settings.update', changes: { countInBars } }]));
  };

  const createCheckpoint = () => {
    if (!project) return;
    const name = `Checkpoint ${Object.keys(project.checkpoints).length + 1}`;
    void checkpointCreation.submit(async () => {
      try { await window.aimuse.createCheckpoint(project.id, name); return true; }
      catch (cause) { const reason = cause instanceof Error ? cause.message : String(cause); if (checkpointCreation.isCurrentAttachment()) workspace.notify(reason, 'warning'); return { accepted: false, status: `Checkpoint was not created: ${reason} Choose Checkpoint to try again.` }; }
    }, 'Creating checkpoint…').then(done => { if (done) workspace.notify(`${name} created`, 'success'); });
  };

  const restoreCheckpoint = (checkpointId: string) => {
    if (!project) return;
    const checkpoint = project.checkpoints[checkpointId]; if (!checkpoint) return;
    const failed = (reason: string) => {
      if (checkpointRestore.isCurrentAttachment()) workspace.notify(reason, 'warning');
      return { accepted: false, status: `Checkpoint was not restored: ${reason} Choose the checkpoint to try again.` };
    };
    void checkpointRestore.submit(async () => {
      try { const result = await window.aimuse.restoreCheckpoint(project.id, checkpointId); return result.status === 'committed' ? true : failed(result.message ?? `Checkpoint was not restored (${result.status})`); }
      catch (cause) { return failed(cause instanceof Error ? cause.message : String(cause)); }
    }, `Restoring ${checkpoint.name}…`).then(done => { if (done) workspace.notify(`${checkpoint.name} restored`, 'success'); });
  };

  const createSfxDeliverable = () => {
    if (!project) return;
    const selectedClip = selection?.clipIds[0] ? project.clips[selection.clipIds[0]] : undefined;
    const startTick = currentSelectionRange?.startTick ?? selectedClip?.startTick ?? Math.max(0, Math.round(snapshot.transport.tick));
    const endTick = currentSelectionRange?.endTick ?? (selectedClip ? selectedClip.startTick + selectedClip.durationTicks : startTick + project.settings.ppq * 2);
    const number = Object.keys(project.sfxDeliverables).length + 1;
    const deliverable: SfxDeliverable = {
      ...entity('sfx-deliverable'), name: `SFX ${number}`, startTick, endTick: Math.max(startTick + 1, endTick), variantCount: 3,
      tags: [], seamlessLoop: false, tailMilliseconds: 200,
      variation: { seed: number, pitchRangeSemitones: 1, gainRangeDb: 1.5, timingRangeMilliseconds: 12 },
      targetLufs: -16, namingTemplate: '{project}_{name}_{index}', exportFormat: 'wav',
    };
    void sfxInsertion.submit(() => apply(transaction(project, `Create ${deliverable.name}`, [{ kind: 'sfx-deliverable.add', deliverable }]))).then((done) => {
      if (done) { setBrowserTab('sfx'); showLeftPanel(); workspace.notify(`${deliverable.name} created from the selected range`, 'success'); }
    });
  };

  const openProjects = () => void workspace.openProjects();
  const saveProject = (asCopy: boolean) => {
    if (!project) return;
    const projectId = project.id; let result: Awaited<ReturnType<typeof window.aimuse.saveProject>> | undefined; let failure: string | undefined;
    void projectSave.submit(async () => {
      try {
        result = await (asCopy ? window.aimuse.saveProjectAs(projectId) : window.aimuse.saveProject(projectId));
        const reason = result.saved ? undefined : result.warnings.join(' ');
        return { accepted: true, status: reason ? `Project was not saved: ${reason} Choose Save or Save As to try again.` : '' };
      } catch (cause) {
        failure = cause instanceof Error ? cause.message : String(cause);
        return { accepted: true, status: `Project was not saved: ${failure} Choose Save or Save As to try again.` };
      }
    }, asCopy ? 'Saving project as…' : 'Saving project…').then(done => {
      if (!done) return;
      if (result?.saved) workspace.notify(asCopy ? `Project saved as ${result.projectPath ?? 'a new working folder'}` : 'Project saved', 'success');
      else { const reason = failure ?? result?.warnings.join(' '); if (reason) workspace.notify(reason, 'warning'); }
    });
  };
  const saveActiveProject = () => saveProject(false);
  const saveActiveProjectAs = () => saveProject(true);
  const placeAsset = async (asset: MediaAsset) => {
    if (!project) return;
    const projectId = project.id; const startTick = Math.max(0, Math.round(selection?.startTick ?? snapshot.transport.tick));
    let clip: AudioClip | undefined;
    const placed = await audioPlacement.submit(async () => {
      try {
        clip = await window.aimuse.placeAudioAsset({ projectId, assetId: asset.id, startTick, ...(activeTrack?.kind === 'audio' ? { trackId: activeTrack.id } : {}) });
        return true;
      } catch (cause) { if (audioPlacement.isCurrentAttachment()) workspace.notify(cause instanceof Error ? cause.message : String(cause), 'warning'); return false; }
    });
    if (placed && clip) {
      setSelection({ trackIds: [clip.trackId], clipIds: [clip.id], startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks });
      setDockView('audio'); showRightPanel(); setRightTab('inspector');
    }
  };

  const showRenderJobs = () => { showRightPanel(); setRightTab('jobs'); };
  const renderMedia = (range?: { startTick?: number; endTick?: number }, trackIds?: readonly string[]) => {
    void mediaRender.submit(range, trackIds).then(accepted => { if (accepted) showRenderJobs(); });
  };
  const importMedia = async () => {
    if (!project) return;
    const projectId = project.id; let result: { imported: number; warnings: string[] } | undefined;
    const accepted = await mediaImport.submit(async () => {
      try {
        result = await window.aimuse.importMedia(projectId);
        const summary = result.imported ? `Imported ${result.imported} media file${result.imported === 1 ? '' : 's'}.` : 'Media import failed.';
        return { accepted: result.imported > 0 || !result.warnings.length, status: result.warnings.length ? `${summary} ${result.warnings.join(' ')} Choose files explicitly to retry.` : '' };
      } catch (cause) { return { accepted: false, status: `Media import failed: ${cause instanceof Error ? cause.message : String(cause)} Choose files explicitly to retry.` }; }
    }, 'Importing media…');
    if (accepted && result) { if (result.imported) workspace.notify(`Imported ${result.imported} media file${result.imported === 1 ? '' : 's'}`, 'success'); if (result.warnings[0]) workspace.notify(result.warnings.join(' '), 'warning'); }
  };
  const transport = (action: 'play' | 'pause' | 'stop' | 'seek' | 'loop', options?: { tick?: number; loopEnabled?: boolean }) => {
    if (action === 'play' || action === 'pause' || action === 'stop') void playback.request(action);
    else void perform(() => window.aimuse.transport(action, options));
  };

  const commands: StudioCommand[] = commandsOpen ? [
    { group: 'View', title: themeLabel, terms: 'appearance', run: () => setLight(!light) },
    { group: 'Project', title: 'New song', disabled: workspace.projectCreationPending || workspace.projectCreationNeedsRefresh, run: () => openNewProjectDialog('song') },
    { group: 'Project', title: 'New SFX project', disabled: workspace.projectCreationPending || workspace.projectCreationNeedsRefresh, run: () => openNewProjectDialog('sfx') },
    { group: 'Project', title: 'Open project', disabled: workspace.projectOpenPending, run: openProjects },
    { group: 'Agents', title: 'Connect an agent', terms: 'MCP setup', run: openAgentDialog },
  ] : [];
  if (commandsOpen && project && !workspace.projectActivationPendingId) commands.push(
    { group: 'Create', title: 'Browse starters', terms: 'game music loop variations sound effects SFX', disabled: midiClipInsertion.busy, run: openStarters },
    ...(['pickup', 'confirm', 'impact', 'explore', 'chase'] as const).map(kind => ({
      group: 'Create', title: 'Add ' + starterNames[kind], terms: 'game starter WAV SFX', disabled: midiClipInsertion.busy, run: () => addPhrase(kind),
    })),
    { group: 'Create', title: 'Draw notes in a new MIDI clip', disabled: midiClipInsertion.busy, run: () => addMidiClip(undefined, undefined, true) },
    { group: 'Create', title: 'Add SFX deliverable', terms: 'variations', disabled: sfxInsertion.busy, run: createSfxDeliverable },
    { group: 'Create', title: 'Add electric piano chords', disabled: midiClipInsertion.busy, run: () => addPhrase('chords') },
    { group: 'Create', title: 'Add a drum beat', terms: 'loop percussion', disabled: midiClipInsertion.busy, run: () => addPhrase('drums') },
    ...trackKinds.filter(t => t.kind !== 'midi').map(t => ({ group: 'Create', title: 'Add ' + t.label, terms: t.detail, disabled: trackInsertion.busy, run: () => addTrack(t.kind) })),
    { group: 'Project', title: 'Save project', disabled: projectSave.busy, run: saveActiveProject },
    { group: 'Project', title: 'Save project as…', disabled: projectSave.busy, run: saveActiveProjectAs },
    { group: 'Project', title: 'Import media', terms: 'audio MIDI WAV SF2', disabled: mediaImport.busy, run: importMedia },
    { group: 'Project', title: 'Export…', terms: 'WAV stems master MIDI pack DAWproject SFX', disabled: exportCommand.busy, run: () => setExportMenu(true) },
    { group: 'History', title: 'Create checkpoint', disabled: checkpointCreation.busy, run: createCheckpoint },
    { group: 'History', title: 'Compare variants', terms: 'branch', run: () => setVariantsDialog(true) },
    ...([['piano', 'Piano roll'], ['audio', 'Audio editor'], ['automation', 'Automation'], ['mixer', 'Mixer'], ['analysis', 'Mix analysis']] as const)
      .filter(([id]) => !((id === 'piano' && project.clips[selection?.clipIds[0] ?? '']?.kind === 'audio') || (id === 'audio' && project.clips[selection?.clipIds[0] ?? '']?.kind === 'midi')))
      .map(([id, title]) => ({ group: 'Editor', title, run: () => showDock(id) })),
    ...([['media', 'Media and rendering'], ['instruments', 'Instruments'], ['effects', 'Effects'], ['plugins', 'Plug-ins'], ['sfx', 'SFX deliverables']] as const)
      .map(([id, title]) => ({ group: 'Library', title, run: () => { showLeftPanel(); setBrowserTab(id); } })),
    ...([['inspector', 'Inspector'], ['structure', 'Song structure, tempo and lyrics'], ['activity', 'Activity and checkpoints'], ['jobs', 'Jobs and approvals'], ['agents', 'Agent sessions']] as const)
      .map(([id, title]) => ({ group: 'View', title, run: () => { showRightPanel(); setRightTab(id); } })),
  );

  return <div className={`app-shell ${project ? 'studio' : 'home'} ${playback.status ? 'has-playback-feedback' : ''} ${compact ? 'compact-layout' : ''} ${leftVisible ? '' : 'left-hidden'} ${rightVisible ? '' : 'right-hidden'}`}>
    <header className="titlebar">
      <div className="app-brand"><span className="brand-mark"><AudioLines size={18} /></span><strong>AIMuse</strong></div>
      <nav className="document-tabs" aria-label="Open projects" role="tablist">{snapshot.projects.map((tab) => <ProjectDocumentTab key={tab.id} tab={tab} active={snapshot.activeProjectId === tab.id} icon={<Music2Icon kind={tab.kind} />} onActivate={() => void workspace.activateProject(tab.id)} activationPending={workspace.projectActivationPendingId === tab.id} activationBlocked={Boolean(workspace.projectActivationPendingId)} activationStatus={workspace.projectActivationPendingId === tab.id ? 'Activating project…' : workspace.projectActivationFailure?.projectId === tab.id ? workspace.projectActivationFailure.message : undefined} onClose={id => window.aimuse.closeProject(id)} notify={message => workspace.notify(message, 'warning')} />)}<button className="new-tab" disabled={workspace.projectCreationPending || workspace.projectCreationNeedsRefresh} aria-busy={workspace.projectCreationPending} onClick={() => openNewProjectDialog('song')} title="New project" aria-label="New project"><Plus size={15} /></button></nav>
      <div className="title-actions"><button className="find-command" aria-label="Find a command" title="Find a command (⌘/Ctrl K)" aria-keyshortcuts="Meta+k Control+k" onClick={() => { setTrackMenu(false); setExportMenu(false); setCommandsOpen(true); }}><Search size={15} /><span>Commands</span><kbd>{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd></button><button aria-label={themeLabel} title={themeLabel} onClick={() => setLight(!light)}>{light ? <Moon size={16} /> : <Sun size={16} />}</button><button onClick={openProjects} disabled={workspace.projectOpenPending} aria-busy={workspace.projectOpenPending} title="Open"><FolderOpen size={15} /></button><button onClick={saveActiveProject} disabled={!project || projectSave.busy} aria-busy={projectSave.busy} title="Save"><Save size={15} /></button><button onClick={saveActiveProjectAs} disabled={!project || projectSave.busy} aria-busy={projectSave.busy} title="Save As" aria-label="Save As"><SaveAll size={15} /></button><button onClick={() => { if (project) { showRightPanel(); setRightTab('agents'); } else openAgentDialog(); }} aria-label="Agents" className={snapshot.mcp.sessions.length ? 'agents-active' : ''}><Bot size={15} /><span>{snapshot.mcp.sessions.length || 'Agents'}</span></button><button onClick={() => void perform(() => window.aimuse.showApplicationMenu())} title="Application menu"><Menu size={16} /></button></div>
    </header>

    <section className="transport-bar" aria-label="Transport">
      <div className="history-controls"><button disabled={!project || !snapshot.canUndo || projectHistory.busy} aria-busy={projectHistory.busy} onClick={() => runHistory('undo')} title="Undo"><Undo2 size={15} /></button><button disabled={!project || !snapshot.canRedo || projectHistory.busy} aria-busy={projectHistory.busy} onClick={() => runHistory('redo')} title="Redo"><Redo2 size={15} /></button><span /><button className={leftVisible ? 'active' : ''} onClick={toggleLeftPanel} title="Toggle browser" aria-pressed={Boolean(project && leftVisible)} aria-controls={project && leftVisible ? 'studio-browser' : undefined} disabled={!project}><PanelLeft size={16} /></button></div>
      <div className="transport-controls"><button disabled={!project} onClick={() => transport('seek', { tick: 0 })} title="Return to start"><SkipBack size={16} /></button><button disabled={!project || playback.busy || Boolean(workspace.projectActivationPendingId)} aria-busy={playback.busy} aria-describedby={playback.status ? 'playback-feedback' : undefined} onClick={() => transport(snapshot.transport.status === 'playing' ? 'pause' : 'play')} className="transport-play" title="Play / pause" aria-label={snapshot.transport.status === 'playing' ? 'Pause' : 'Play'}>{snapshot.transport.status === 'playing' ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button><button disabled={playback.stopBusy} aria-busy={playback.stopBusy} aria-describedby={playback.status ? 'playback-feedback' : undefined} onClick={() => transport('stop')} title="Stop"><Square size={13} fill="currentColor" /></button><button disabled title="Recording is planned for a later release"><Circle size={15} fill="currentColor" /></button></div>
      <div className="position-display"><strong>{barBeat(snapshot.transport.tick, project)}</strong><span aria-label="Elapsed project time">{formatTime(snapshot.transport.tick, project)}</span></div>
      <div className="tempo-display"><label>Start BPM{project && startingTempo ? <StartingTempo key={`${project.id}:${startingTempo.id}`} project={project} event={startingTempo} onApply={apply} /> : <CommitNumberInput aria-label="Starting tempo" value={120} disabled onCommit={() => undefined} />}</label><label>Now<button disabled={!project} aria-label="Edit tempo map" title="Edit tempo map in Song" onClick={() => { showRightPanel(); setRightTab('structure'); }}><strong aria-label="Current tempo">{project ? Number(tempoAtTick(project, snapshot.transport.tick).toFixed(2)) : 120}</strong></button></label><label>Meter<button disabled={!project} aria-label="Edit meter map" title="Edit meter map in Song" onClick={() => { showRightPanel(); setRightTab('structure'); }}><strong aria-label="Current meter">{meter ? `${meter.numerator}/${meter.denominator}` : '4/4'}</strong></button></label></div>
      <div className="transport-toggles"><button disabled={!project} className={snapshot.transport.loopEnabled ? 'active' : ''} onClick={() => transport('loop', { loopEnabled: !snapshot.transport.loopEnabled })} title="Loop" aria-label="Loop" aria-pressed={snapshot.transport.loopEnabled}><Repeat2 size={16} /></button><button className={project?.settings.metronomeEnabled ? 'active' : ''} onClick={toggleMetronome} title="Metronome" aria-pressed={project?.settings.metronomeEnabled ?? false} disabled={!project}><Metronome size={16} /></button><button onClick={cycleCountIn} title="Cycle count-in" aria-label={'Cycle count-in, ' + (project?.settings.countInBars ? `${project.settings.countInBars} bar${project.settings.countInBars === 1 ? '' : 's'}` : 'Off')} disabled={!project}>{project?.settings.countInBars ? `${project.settings.countInBars} bar${project.settings.countInBars === 1 ? '' : 's'}` : 'Off'}</button></div>
      <EngineReadouts audioStatus={workspace.audioStatus} pending={workspace.audioStatusPending} error={workspace.audioStatusError} onCheckStatus={workspace.refreshAudioStatus} latencySamples={snapshot.transport.latencySamples} sampleRate={project?.settings.sampleRate ?? 48_000} />
      <div className="right-toggle"><button aria-label="Toggle inspector and activity" aria-pressed={Boolean(project && rightVisible)} aria-controls={project && rightVisible ? 'studio-inspector' : undefined} disabled={!project} className={waitingApprovals ? 'needs-attention' : ''} onClick={() => { if (waitingApprovals && (!rightVisible || rightTab !== 'jobs')) { showRightPanel(); setRightTab('jobs'); } else toggleRightPanel(); }}><PanelRight size={16} />{waitingApprovals > 0 && <em>{waitingApprovals}</em>}</button></div>
      {playback.status && <p className="playback-feedback" id="playback-feedback" role="status" aria-label="Playback request">{playback.status}</p>}
    </section>

    {project ? <>
      <section className="project-toolbar"><div className="project-mode"><span className="active"><Music2Icon kind={project.kind} />{project.kind === 'song' ? 'Song' : 'SFX'}</span></div><div className="editing-actions"><div className="popover-anchor"><button disabled={trackInsertion.busy} onClick={() => { setExportMenu(false); setTrackMenu((open) => !open); }}><Plus size={14} /> Track <ChevronDown size={12} /></button>{trackMenu && <div className="track-menu popover">{trackKinds.map(({ kind, label, detail, icon: Icon }) => <button key={kind} disabled={kind === 'midi' || trackInsertion.busy} onClick={() => addTrack(kind)}><Icon size={16} /><span><strong>{label}</strong><small>{detail}</small></span></button>)}</div>}</div><button disabled={midiClipInsertion.busy} onClick={() => addMidiClip()}><KeyboardMusic size={14} /> MIDI clip</button><button className="open-starters" aria-label="Browse starters" title="Browse starters" disabled={midiClipInsertion.busy} onClick={openStarters}><LayoutGrid size={14} /><span>Starters</span></button>{project.kind === 'sfx' && <button disabled={sfxInsertion.busy} onClick={createSfxDeliverable}><Zap size={14} /> Deliverable</button>}<button disabled={mediaImport.busy} onClick={importMedia}><HardDriveDownload size={14} /> Import</button></div>{trackInsertion.status && <span className="toolbar-creation-status" role="status" aria-label="Track creation" title={trackInsertion.status}>{trackInsertion.status}</span>}{midiClipInsertion.status && <span className="toolbar-creation-status" role="status" aria-label="MIDI clip creation" title={midiClipInsertion.status}>{midiClipInsertion.status}</span>}{mediaImport.status && <span className="toolbar-creation-status" role="status" aria-label="Media import" title={mediaImport.status}>{mediaImport.status}</span>}{creationObservation}{openObservation}{projectHistory.status && <span className="toolbar-creation-status" role="status" aria-label="Project history" title={projectHistory.status}>{projectHistory.status}</span>}{checkpointCreation.status && <span className="toolbar-creation-status" role="status" aria-label="Checkpoint creation" title={checkpointCreation.status}>{checkpointCreation.status}</span>}{checkpointRestore.status && <span className="toolbar-creation-status" role="status" aria-label="Checkpoint restore" title={checkpointRestore.status}>{checkpointRestore.status}</span>}{projectSave.status && <span className="toolbar-creation-status" role="status" aria-label="Project save" title={projectSave.status}>{projectSave.status}</span>}<span className="toolbar-spacer" />{exportCommand.status && <span className="toolbar-creation-status" role="status" aria-label="Export" title={exportCommand.status}>{exportCommand.status}</span>}<button disabled={checkpointCreation.busy} aria-busy={checkpointCreation.busy} onClick={createCheckpoint}>Checkpoint</button><button className="subtle" disabled={!project} onClick={() => setVariantsDialog(true)}><Layers3 size={14} />Variants</button><div className="popover-anchor"><button className="primary subtle" disabled={exportCommand.busy} aria-busy={exportCommand.busy} onClick={() => { setTrackMenu(false); setExportMenu((open) => !open); }}>Export <ChevronDown size={12} /></button>{exportMenu && <div className="export-menu popover"><AudioExportOptionsPanel project={project} selection={currentSelectionRange} options={audioExportOptions} onChange={setAudioExportOptions} /><MasterWavExport key={JSON.stringify([project.id, project.createdAt])} ownerKey={JSON.stringify([project.id, project.createdAt])} projectName={project.name} busy={exportCommand.busy} disabled={audioExportOptions.range === 'selection' && !hasExportSelection(currentSelectionRange)} onExport={settings => exportProject('master', 'wav', settings)} /><button disabled={exportCommand.busy || (audioExportOptions.range === 'selection' && !hasExportSelection(currentSelectionRange))} onClick={() => exportProject('stems', 'wav')}><Layers3 size={15} /><span><strong>Stems</strong><small>One file per track or bus</small></span></button><button disabled={exportCommand.busy} onClick={() => exportProject('midi')}><ListMusic size={15} /><span><strong>MIDI</strong><small>Standard MIDI File</small></span></button><button disabled={exportCommand.busy} onClick={() => exportProject('dawproject')}><PackageOpenIcon /><span><strong>DAWproject</strong><small>Open interchange with fallback report</small></span></button>{project.kind === 'sfx' && <button disabled={exportCommand.busy} onClick={() => exportProject('sfx-batch', 'wav')}><Zap size={15} /><span><strong>SFX batch</strong><small>Deliverables and variants</small></span></button>}<button disabled={exportCommand.busy} onClick={() => exportProject('pack')}><HardDriveDownload size={15} /><span><strong>Portable pack</strong><small>ZIP64 .aimusepack</small></span></button></div>}</div></section>
      <main className="studio-layout">
        {leftVisible && <LeftBrowser mediaRender={mediaRender} renderSelection={currentSelectionRange} renderTrackIds={currentRenderTrackIds} onRenderMedia={renderMedia} onShowRenderJobs={showRenderJobs} onRefreshRenderStatus={() => void workspace.refresh()} project={project} jobs={snapshot.jobs} plugins={snapshot.plugins} tab={browserTab} onTab={setBrowserTab} onImport={importMedia} importingMedia={mediaImport.busy} onPlaceAsset={placeAsset} placingMedia={audioPlacement.busy} audioPlacementStatus={audioPlacement.status} placementHint={`Place at tick ${selection?.startTick ?? snapshot.transport.tick} on ${activeTrack?.kind === 'audio' ? activeTrack.name : 'a new audio track'}`} onAddDevice={addDevice} creatingDevices={deviceInsertion.busy} deviceCreationStatus={deviceInsertion.status} onScanPlugins={() => void perform(() => window.aimuse.scanPlugins(), () => { showRightPanel(); setRightTab('jobs'); })} onApply={apply} onCreateSfx={createSfxDeliverable} creatingSfx={sfxInsertion.busy} sfxCreationStatus={sfxInsertion.status} notify={workspace.notify} />}
        <div className="center-workspace"><Timeline creatingMidiClip={midiClipInsertion.busy} trackCommands={trackCommands} project={project} transport={snapshot.transport} selection={selection} agents={snapshot.mcp.sessions} pixelsPerBar={pixelsPerBar} onPixelsPerBar={setPixelsPerBar} onSelection={setSelectionAndDock} onApply={apply} onTrackToggle={toggleTrack} onTrackCollapse={toggleTrackCollapse} onCreateMidiClip={addMidiClip} onOpenInspector={() => { showRightPanel(); setRightTab('inspector'); }} notify={workspace.notify} /><BottomDock playhead={snapshot.transport.tick} sfxActions={{ onImport: importMedia, importing: mediaImport.busy, create: createSfxDeliverable, creating: sfxInsertion.busy }} size={dockSize} onSize={setDockSize} drawClip={drawClip} onStartDrawing={() => addMidiClip(undefined, undefined, true)} onPhrase={addPhrase} onStarters={openStarters} inserting={midiClipInsertion.busy} cueCommands={cueCommands} measurements={mixMeasurements} trackCommands={trackCommands} sendCommands={sendCommands} sendInsertion={sendInsertion} project={project} selection={selection} view={dockView} height={dockHeight} onView={setDockView} onHeight={setDockHeight} onApply={apply} onBrowseDevices={browseDevices} notify={workspace.notify} /></div>
        {rightVisible && <RightSidebar transportStatus={snapshot.transport.status} cueCommands={cueCommands} projects={snapshot.projects} projectNameEditing={projectNameEditing} trackCommands={trackCommands} deviceCommands={deviceCommands} markerInsertion={markerInsertion} sectionInsertion={sectionInsertion} project={project} selection={selection} jobs={snapshot.jobs} mcp={snapshot.mcp} tab={rightTab} onTab={setRightTab} onApply={apply} jobActions={jobActions} onCheckpoint={createCheckpoint} checkpointPending={checkpointCreation.busy} checkpointRestorePending={checkpointRestore.busy} onRestoreCheckpoint={restoreCheckpoint} agentStop={agentStop} onStopAgents={() => void stopAgents()} onConnectAgent={openAgentDialog} onBrowseDevices={browseDevices} notify={workspace.notify} />}
      </main>
    </> : <StartScreen creationObservation={creationObservation} openObservation={openObservation} openPending={workspace.projectOpenPending} creationPending={workspace.projectCreationPending} creationBlocked={workspace.projectCreationPending || workspace.projectCreationNeedsRefresh} onNew={openNewProjectDialog} onOpen={openProjects} onAgents={openAgentDialog} />}

    {project && starterProject === project.id && <StarterLibrary project={project} tick={snapshot.transport.tick} busy={midiClipInsertion.busy || !!workspace.projectActivationPendingId} close={() => setStarterProject(undefined)} insert={insertStarter} />}
    {commandsOpen && <StudioCommands key={project?.id ?? 'home'} commands={commands} close={() => setCommandsOpen(false)} />}
    <VariantsDialog project={project} open={variantsDialog} openProjectIds={openProjectIds} refresh={() => workspace.refresh({ background: true })} onDismiss={() => setVariantsDialog(false)} />
    {newDialog && <ModalDialog labelledBy="new-project-title" describedBy="new-project-description" onDismiss={closeNewProjectDialog}><form className="new-project-dialog" aria-busy={workspace.projectCreationPending} onSubmit={(event) => { event.preventDefault(); void submitNewProject(); }} onPointerDown={(event) => event.stopPropagation()}><button type="button" className="modal-close" aria-label="Close new project dialog" disabled={workspace.projectCreationPending} onClick={closeNewProjectDialog}><X size={16} /></button><span className={`new-project-icon ${newDialog}`}>{newDialog === 'song' ? <Music2Icon kind="song" /> : <Zap size={24} />}</span><h2 id="new-project-title">New {newDialog === 'song' ? 'Song' : 'SFX Project'}</h2><p id="new-project-description">{newDialog === 'song' ? 'Compose, arrange, edit, mix, and master in one project.' : 'Layer, vary, process, tag, and batch-export production-ready sounds.'}</p><label>Project name<input data-modal-initial-focus disabled={workspace.projectCreationPending} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={newDialog === 'song' ? 'Untitled Song' : 'Untitled SFX'} /></label><div className="template-summary"><span><strong>48 kHz</strong> sample rate</span><span><strong>32-bit float</strong> engine</span><span><strong>960 PPQ</strong> timeline</span></div><div className="modal-actions"><button type="button" disabled={workspace.projectCreationPending} onClick={closeNewProjectDialog}>Cancel</button><button type="submit" className="primary" disabled={workspace.projectCreationPending} aria-busy={workspace.projectCreationPending}>Create project</button></div>{(workspace.projectCreationPending || workspace.projectCreationError) && <p className={'project-creation-status' + (workspace.projectCreationError ? ' warning' : '')} role="status" aria-label="Project creation">{workspace.projectCreationPending ? (workspace.projectCreationNeedsRefresh ? 'Refreshing workspace…' : 'Creating project…') : workspace.projectCreationError}</p>}</form></ModalDialog>}
    {agentDialog && <ModalDialog labelledBy="agent-connect-title" describedBy="agent-connect-description" onDismiss={closeAgentDialog}><section className="agent-connect-dialog" onPointerDown={(event) => event.stopPropagation()}><button className="modal-close" aria-label="Close agent connection dialog" onClick={closeAgentDialog}><X size={16} /></button><span className="new-project-icon song"><Bot size={23} /></span><h2 id="agent-connect-title">Connect an external agent</h2><p id="agent-connect-description">Choose your MCP client and copy the setup into its configuration. It reconnects when AIMuse launches. You review file requests here.</p><label>MCP client<select data-modal-initial-focus value={agentClient} onChange={(event) => selectAgentClient(event.target.value as AgentClientId)}>{AGENT_CLIENTS.map((client) => <option value={client.id} key={client.id}>{client.name}</option>)}</select></label><label>Connection behavior<code>Automatic after AIMuse launches</code></label><label>Engine authority<code>Internal · fresh on every engine start</code></label>{agentSetup && <div className={`agent-setup-result ${agentSetup.status}`}><strong>{agentSetup.clientName} · one-time setup</strong><p>{agentSetup.message}</p>{agentSetup.restartRequired && <small>{agentSetup.restartInstruction}</small>}<pre>{agentSetup.setupSnippet}</pre><button disabled={agentCopyPending} onClick={() => void copyAgentSetup()}>{agentCopyPending ? 'Copying…' : 'Copy one-time setup'}</button><code className="agent-docs-url">{agentSetup.documentationUrl}</code></div>}<div className={agentSetupPending || agentCopyPending || agentSetupFeedback ? `agent-setup-status${agentSetupFeedback?.warning ? ' warning' : ''}` : 'visually-hidden'} role="status" aria-label="Agent setup status" aria-live="polite" aria-atomic="true">{agentSetupPending ? 'Preparing one-time setup…' : agentCopyPending ? 'Copying one-time setup…' : agentSetupFeedback?.message}</div><div className="modal-actions"><button className="primary" disabled={agentSetupPending || agentCopyPending} onClick={() => void loadSelectedAgentSettings()}>{agentSetupPending ? 'Preparing…' : `Show ${selectedAgentDescriptor.name} one-time setup`}</button></div></section></ModalDialog>}
    <div className={workspace.toast ? `toast ${workspace.toast.tone}` : 'visually-hidden'} role="status" aria-label="Editor notifications" aria-live="polite" aria-atomic="true">{workspace.toast && <><span aria-hidden="true">{workspace.toast.tone === 'success' ? <CheckIcon /> : workspace.toast.tone === 'warning' ? <Zap size={14} /> : <Activity size={14} />}</span><span key={workspace.toast.id}>{workspace.toast.message}</span></>}</div>
  </div>;
}

function Music2Icon({ kind }: { kind: ProjectKind }) { return kind === 'song' ? <Music2Local /> : <Zap size={14} />; }
function Music2Local() { return <ListMusic size={14} />; }
function PackageOpenIcon() { return <HardDriveDownload size={15} />; }
function CheckIcon() { return <span className="toast-check">✓</span>; }
