import { createProject, HUMAN_ACTOR, type AIMuseProject, type Marker, type SongSection, type TempoEvent, type TimeSignatureEvent, type Track, type MidiControlEvent, type MidiNote, type MidiPitchBendEvent, type Device, type DeviceParameter, type Send, type SidechainRoute, type AutomationLane, type AutomationPoint, type SfxDeliverable, type Variant } from '@aimuse/core';
import type { AIMuseDesktopAPI, EngineStatus, WorkspaceSnapshot } from '../../src/common/contracts';
import type { HumanVariantComparison, HumanVariantRequest, HumanVariantResponse } from '../../src/common/human-variants';
import type { SelectiveVariantMergeChoices } from '../../src/common/variant-selective-merge-choices';
export type SelectiveMergeFixtureChoices = Pick<SelectiveVariantMergeChoices, 'roots' | 'entities'>;
export type FixtureNoteValues = Pick<MidiNote, 'startTick' | 'durationTicks' | 'pitch' | 'velocity' | 'releaseVelocity' | 'channel' | 'probability'>;
export type FixtureMidiNotes = { kinds: { base: 'midi' | 'audio' | null; main: 'midi' | 'audio' | null; variant: 'midi' | 'audio' | null }; notes: { noteId: string; values: { base: FixtureNoteValues | null; main: FixtureNoteValues | null; variant: FixtureNoteValues | null } }[] };

export type FixtureControlValues = Pick<MidiControlEvent, 'tick' | 'controller' | 'value' | 'channel'>;
export type FixtureMidiControls = { kinds: { base: 'midi' | 'audio' | null; main: 'midi' | 'audio' | null; variant: 'midi' | 'audio' | null }; events: { eventId: string; values: { base: FixtureControlValues | null; main: FixtureControlValues | null; variant: FixtureControlValues | null } }[] };

export type FixtureBendValues = Pick<MidiPitchBendEvent, 'tick' | 'value' | 'channel'>;
export type FixtureMidiBends = { kinds: { base: 'midi' | 'audio' | null; main: 'midi' | 'audio' | null; variant: 'midi' | 'audio' | null }; events: { eventId: string; values: { base: FixtureBendValues | null; main: FixtureBendValues | null; variant: FixtureBendValues | null } }[] };

export type FixtureMidiOrders = { kinds: { base: 'midi' | 'audio' | null; main: 'midi' | 'audio' | null; variant: 'midi' | 'audio' | null }; orders: Partial<Record<'noteOrder' | 'controlOrder' | 'pitchBendOrder', { base: { id: string; label: string }[]; main: { id: string; label: string }[]; variant: { id: string; label: string }[] }>> };

export type FixtureMarkerValues = Pick<Marker, 'name' | 'kind' | 'color' | 'tick' | 'endTick'>;
export type FixtureMarkerRow = { markerId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureMarkerValues | null; main: FixtureMarkerValues | null; variant: FixtureMarkerValues | null } };

export type FixtureSectionValues = Pick<SongSection, 'name' | 'startTick' | 'endTick' | 'color' | 'energy' | 'prompt'>;
export type FixtureSectionRow = { sectionId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureSectionValues | null; main: FixtureSectionValues | null; variant: FixtureSectionValues | null } };

export type FixtureTimingValues = ({ kind: 'tempo' } & Pick<TempoEvent, 'tick' | 'bpm' | 'curve'>) | ({ kind: 'meter' } & Pick<TimeSignatureEvent, 'tick' | 'numerator' | 'denominator'>);
export type FixtureTimingRow = { map: 'tempoEvents' | 'timeSignatureEvents'; eventId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureTimingValues | null; main: FixtureTimingValues | null; variant: FixtureTimingValues | null } };

export type FixtureTrackProperties = Pick<Track, 'kind' | 'color' | 'armed' | 'frozen' | 'collapsed'>;
export type FixtureTrackPropertyFrames = { base: FixtureTrackProperties | null; main: FixtureTrackProperties | null; variant: FixtureTrackProperties | null };

export type FixtureTrackRouting = Track['routing'];
export type FixtureTrackRoutingFrames = { base: FixtureTrackRouting | null; main: FixtureTrackRouting | null; variant: FixtureTrackRouting | null };

export type FixtureTrackStructure = Pick<Track, 'parentId' | 'compPlaybackEnabled'>;
export type FixtureTrackStructureFrames = { base: FixtureTrackStructure | null; main: FixtureTrackStructure | null; variant: FixtureTrackStructure | null };

export type FixtureTrackMembers = Partial<Record<'clipIds' | 'deviceIds' | 'automationLaneIds' | 'childTrackIds', { base: string[] | null; main: string[] | null; variant: string[] | null }>>;

export type FixtureWarpMarkerValues = { id: string; sourceSample: number; projectTick: number };
export type FixtureWarpMarkerFrame = { kind: 'audio'; markers: FixtureWarpMarkerValues[] } | { kind: 'midi' } | null;
export type FixtureWarpMarkerFrames = { base: FixtureWarpMarkerFrame; main: FixtureWarpMarkerFrame; variant: FixtureWarpMarkerFrame };

export type FixtureTakeLaneRow = { laneId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: { name: string; trackId: string; active: boolean } | null; main: { name: string; trackId: string; active: boolean } | null; variant: { name: string; trackId: string; active: boolean } | null }; clipIds?: { base: string[] | null; main: string[] | null; variant: string[] | null } };

export type FixtureCompSegmentValues = { trackId: string; takeLaneId: string; startTick: number; endTick: number };
export type FixtureCompSegmentRow = { segmentId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureCompSegmentValues | null; main: FixtureCompSegmentValues | null; variant: FixtureCompSegmentValues | null } };

export type FixtureDeviceValues = Pick<Device, 'name' | 'trackId' | 'format' | 'builtinKind'>;
export type FixtureDeviceStateValues = Pick<Device, 'bypassed' | 'degraded' | 'latencySamples'>;
export type FixtureDeviceStateFrames = { base: FixtureDeviceStateValues | null; main: FixtureDeviceStateValues | null; variant: FixtureDeviceStateValues | null };

export type FixtureParameterValues = Pick<DeviceParameter, 'id' | 'name' | 'value' | 'defaultValue' | 'min' | 'max' | 'unit' | 'automatable'>;
export type FixtureParameterRow = { parameterId: string; values: { base: FixtureParameterValues | null; main: FixtureParameterValues | null; variant: FixtureParameterValues | null } };
export type FixtureDeviceParameters = { presence: { base: boolean; main: boolean; variant: boolean }; rows: FixtureParameterRow[] };

export type FixtureDeviceRow = { deviceId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureDeviceValues | null; main: FixtureDeviceValues | null; variant: FixtureDeviceValues | null }; state?: FixtureDeviceStateFrames; parameters?: FixtureDeviceParameters };

export type FixtureAutomationValues = Pick<AutomationLane, 'trackId' | 'target' | 'armed' | 'visible' | 'bypassed'>;
export type FixtureAutomationPointValues = Pick<AutomationPoint, 'id' | 'tick' | 'value' | 'curve' | 'tension'>;
export type FixtureAutomationPoints = { presence: { base: boolean; main: boolean; variant: boolean }; order: { base: string[] | null; main: string[] | null; variant: string[] | null }; rows: { pointId: string; values: { base: FixtureAutomationPointValues | null; main: FixtureAutomationPointValues | null; variant: FixtureAutomationPointValues | null } }[] };
export type FixtureAutomationRow = { laneId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureAutomationValues | null; main: FixtureAutomationValues | null; variant: FixtureAutomationValues | null }; points?: FixtureAutomationPoints };

export type FixtureSfxValues = Pick<SfxDeliverable, 'name' | 'startTick' | 'endTick' | 'variantCount' | 'namingTemplate' | 'exportFormat'>;
export type FixtureSfxState = Pick<SfxDeliverable, 'seamlessLoop' | 'loopStartSample' | 'loopEndSample' | 'tailMilliseconds' | 'targetLufs'>;
export type FixtureSfxStateFrames = { base: FixtureSfxState | null; main: FixtureSfxState | null; variant: FixtureSfxState | null };
export type FixtureSfxVariation = SfxDeliverable['variation'];
export type FixtureSfxVariationFrames = { base: FixtureSfxVariation | null; main: FixtureSfxVariation | null; variant: FixtureSfxVariation | null };
export type FixtureSfxTagsFrames = { base: string[] | null; main: string[] | null; variant: string[] | null };
export type FixtureSfxRow = { deliverableId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureSfxValues | null; main: FixtureSfxValues | null; variant: FixtureSfxValues | null }; state?: FixtureSfxStateFrames; variation?: FixtureSfxVariationFrames; tags?: FixtureSfxTagsFrames };

export type FixtureRoutingValues = ({ kind: 'send' } & Pick<Send, 'sourceTrackId' | 'destinationTrackId' | 'gainDb' | 'preFader' | 'enabled'>) | ({ kind: 'sidechain' } & Pick<SidechainRoute, 'sourceTrackId' | 'destinationDeviceId' | 'busIndex' | 'enabled'>);
export type FixtureRoutingRow = { map: 'sends' | 'sidechains'; routingId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: FixtureRoutingValues | null; main: FixtureRoutingValues | null; variant: FixtureRoutingValues | null } };

export type FixtureClipTakeLaneFrames = { base: { takeLaneId?: string } | null; main: { takeLaneId?: string } | null; variant: { takeLaneId?: string } | null };

export interface VariantFixtureWindow {
  __variantSelectiveChoices?: Record<string, SelectiveMergeFixtureChoices>;
  __variantSelectiveFault?: string;
  __variantRequests: HumanVariantRequest[];
  __variantOtherCalls: string[];
  __variantMode: 'ready' | 'hold' | 'fail' | 'conflict' | 'lost-create' | 'lost-remove' | 'lost-selected' | 'lost-rename' | 'lost-rename-delayed' | 'lost-rename-held';
  __variantHeld: Array<() => void>;
  __variantProjects: Record<string, AIMuseProject>;
  __variantState: WorkspaceSnapshot;
  __variantRefreshFail: boolean;
  __variantCreateReply?: unknown;
  __variantCreateReplyAfterEffects?: boolean;
  __variantEditReply?: unknown;
  __variantEditReplyAfterEffects?: boolean;
  __variantComparisonFault?: string;
  __variantComparisonSummaryFault?: string;
  __variantComparisonLabelCase?: { field: string; conflict?: boolean; mixed?: boolean };
  __variantComparisonTextFault?: string;
  __variantComparisonSettingsFault?: string;
  __variantComparisonOrderFault?: string;
  __variantComparisonTrackFault?: string;
  __variantComparisonClipFault?: string;
  __variantComparisonTakeLaneFault?: string;
  __variantComparisonCompSegmentFault?: string;
  __variantComparisonDeviceFault?: string;
  __variantComparisonRoutingFault?: string;
  __variantComparisonAutomationFault?: string;
  __variantComparisonMarkerFault?: string;
  __variantComparisonSectionFault?: string;
  __variantComparisonTimingFault?: string;
  __variantComparisonSfxFault?: string;
  __variantTrackChanges?: { trackId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; names: { base: string | null; main: string | null; variant: string | null }; properties?: FixtureTrackPropertyFrames; routing?: FixtureTrackRoutingFrames; structure?: FixtureTrackStructureFrames; members?: FixtureTrackMembers; mix?: { base: { gainDb: number; pan: number; mute: boolean; solo: boolean } | null; main: { gainDb: number; pan: number; mute: boolean; solo: boolean } | null; variant: { gainDb: number; pan: number; mute: boolean; solo: boolean } | null } }[];
  __variantTracksOnly?: boolean;
  __variantMarkerChanges?: FixtureMarkerRow[];
  __variantSectionChanges?: FixtureSectionRow[];
  __variantTimingChanges?: FixtureTimingRow[];
  __variantTakeLaneChanges?: FixtureTakeLaneRow[];
  __variantCompSegmentChanges?: FixtureCompSegmentRow[];
  __variantDeviceChanges?: FixtureDeviceRow[];
  __variantRoutingChanges?: FixtureRoutingRow[];
  __variantSfxChanges?: FixtureSfxRow[];
  __variantAutomationChanges?: FixtureAutomationRow[];
  __variantClipChanges?: { clipId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: { name: string; kind: 'audio' | 'midi'; trackId: string; startTick: number; durationTicks: number } | null; main: { name: string; kind: 'audio' | 'midi'; trackId: string; startTick: number; durationTicks: number } | null; variant: { name: string; kind: 'audio' | 'midi'; trackId: string; startTick: number; durationTicks: number } | null }; mix?: { base: { gainDb: number; muted: boolean } | null; main: { gainDb: number; muted: boolean } | null; variant: { gainDb: number; muted: boolean } | null }; shaping?: { base: { fadeIn: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; fadeOut: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; loopEnabled: boolean; loopLengthTicks?: number } | null; main: { fadeIn: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; fadeOut: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; loopEnabled: boolean; loopLengthTicks?: number } | null; variant: { fadeIn: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; fadeOut: { durationTicks: number; curve: 'linear' | 'equal-power' | 's-curve' }; loopEnabled: boolean; loopLengthTicks?: number } | null }; audio?: { base: { kind: 'audio'; assetId: string; sourceStartSample: number; sourceDurationSamples: number; transposeSemitones: number; stretchMode: 'repitch' | 'stretch'; reverse: boolean } | { kind: 'midi' } | null; main: { kind: 'audio'; assetId: string; sourceStartSample: number; sourceDurationSamples: number; transposeSemitones: number; stretchMode: 'repitch' | 'stretch'; reverse: boolean } | { kind: 'midi' } | null; variant: { kind: 'audio'; assetId: string; sourceStartSample: number; sourceDurationSamples: number; transposeSemitones: number; stretchMode: 'repitch' | 'stretch'; reverse: boolean } | { kind: 'midi' } | null }; midiCounts?: { base: { kind: 'midi'; notes: number; controls: number; pitchBends: number } | { kind: 'audio' } | null; main: { kind: 'midi'; notes: number; controls: number; pitchBends: number } | { kind: 'audio' } | null; variant: { kind: 'midi'; notes: number; controls: number; pitchBends: number } | { kind: 'audio' } | null }; midiNotes?: FixtureMidiNotes; midiControls?: FixtureMidiControls; midiPitchBends?: FixtureMidiBends; midiOrders?: FixtureMidiOrders; takeLane?: FixtureClipTakeLaneFrames; color?: { base: string | null; main: string | null; variant: string | null }; warpMarkers?: FixtureWarpMarkerFrames }[];
  __variantConflicts: boolean;
  __variantTextChanges?: Partial<Record<'name' | 'lyrics', { base: string; main: string; variant: string }>>;
  __variantSettingsChanges?: { base: AIMuseProject['settings']; main: AIMuseProject['settings']; variant: AIMuseProject['settings'] };
  __variantOrderChanges?: Partial<Record<'tempoOrder' | 'timeSignatureOrder' | 'markerOrder' | 'sectionOrder' | 'trackOrder', { base: { id: string; label: string }[]; main: { id: string; label: string }[]; variant: { id: string; label: string }[] }>>;
  __variantNavigate(id: string): void;
  __variantObserve(project: AIMuseProject): void;
}

export function project(name: string): AIMuseProject {
  const value = createProject('song', name); const stamp = value.createdAt;
  value.assets.variant_base_asset = { id: 'variant_base_asset', revision: 0, createdAt: stamp, updatedAt: stamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, kind: 'checkpoint', name: 'Variant base.json', mimeType: 'application/vnd.aimuse.checkpoint+json', sha256: 'b'.repeat(64), byteLength: 128, storage: 'managed-cache', source: 'system' };
  value.checkpoints.variant_base_checkpoint = { id: 'variant_base_checkpoint', revision: 0, createdAt: stamp, updatedAt: stamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, name: 'Variant base', projectRevision: 0, snapshotAssetId: 'variant_base_asset', automatic: false };
  for (const [id, label, status] of [['variant_primary', 'Chorus idea', 'active'], ['variant_second', 'Quiet outro', 'active'], ['variant_merged', 'Accepted intro', 'merged'], ['variant_discarded', 'Old ending', 'discarded']] as const) {
    value.variants[id] = { id, revision: 0, createdAt: stamp, updatedAt: stamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, name: label, baseCheckpointId: 'variant_base_checkpoint', snapshotAssetId: 'variant_base_asset', projectRevision: 0, status };
  }
  return value;
}

export function variantWorkspace() {
  const first = project('Variant editor fixture'); const second = project('Other open project');
  const state: WorkspaceSnapshot = {
    projects: [first, second].map(value => ({ id: value.id, name: value.name, kind: value.kind, revision: value.revision, dirty: true })), activeProjectId: first.id, activeProject: first,
    jobs: [], plugins: [], locks: [], mcp: { running: true, connectionMode: 'stdio-bridge', sessions: [] }, canUndo: true, canRedo: true,
    transport: { status: 'stopped', tick: 0, sample: 0, loopEnabled: false, loopStartTick: 0, loopEndTick: 15_360, metronomeEnabled: true, cpuLoad: 0, xruns: 0, latencySamples: 256, graphRevision: 0 },
  };
  return { state, first, second, projects: { [first.id]: first, [second.id]: second } };
}

// Playwright serializes this function. Keep its runtime dependencies local.
// Passing a plain target lets Vitest exercise identical replies without a DOM.
export function installVariantEditor({ state: initial, projects: initialProjects, target }: {
  state: WorkspaceSnapshot; projects: Record<string, AIMuseProject>; target?: object;
}) {
  const fixture = (target ?? window) as unknown as VariantFixtureWindow; const state = structuredClone(initial); const projects = structuredClone(initialProjects);
  fixture.__variantRequests = []; fixture.__variantOtherCalls = []; fixture.__variantMode = 'ready'; fixture.__variantHeld = []; fixture.__variantProjects = projects; fixture.__variantState = state; fixture.__variantRefreshFail = false; fixture.__variantConflicts = false;
  const listeners = new Set<(event: unknown) => void>(); let sequence = 0;
  const emit = () => {
    state.projects = Object.values(projects).map(value => ({ id: value.id, name: value.name, kind: value.kind, revision: value.revision, dirty: true }));
    state.activeProject = projects[state.activeProjectId!]; for (const listener of listeners) listener({ type: 'workspace', snapshot: structuredClone(state) });
  };
  fixture.__variantNavigate = id => { state.activeProjectId = id; emit(); };
  fixture.__variantObserve = value => { projects[value.id] = structuredClone(value); emit(); };
  const conflict = (message: string): HumanVariantResponse => ({ kind: 'edit', result: { status: 'conflict', message, conflict: { retryable: false } } });
  const comparison = (value: AIMuseProject, variant: Variant): HumanVariantComparison => ({
    variantId: variant.id,
    changes: Object.fromEntries(['tempoEvents', 'timeSignatureEvents', 'markers', 'sections', 'tracks', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'].map(field => [field, { added: field === 'tracks' ? 1 : 0, removed: 0, changed: field === 'clips' ? 2 : 0 }])),
    rootChanges: {
      name: { branchChanged: true, mainChanged: fixture.__variantConflicts, conflict: fixture.__variantConflicts }, settings: fixture.__variantSettingsChanges ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false }, lyrics: { branchChanged: false, mainChanged: true, conflict: false },
      tempoOrder: fixture.__variantOrderChanges?.tempoOrder ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false }, timeSignatureOrder: fixture.__variantOrderChanges?.timeSignatureOrder ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false }, markerOrder: fixture.__variantOrderChanges?.markerOrder ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false }, sectionOrder: fixture.__variantOrderChanges?.sectionOrder ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false }, trackOrder: fixture.__variantOrderChanges?.trackOrder ? { branchChanged: true, mainChanged: true, conflict: true } : { branchChanged: false, mainChanged: false, conflict: false },
    },
    comparisonCapture: { version: 1, projectId: value.id, projectRevision: value.revision, variantId: variant.id, variantRevision: variant.revision, stateSha256: 'd'.repeat(64) }, conflicts: [...(fixture.__variantConflicts ? ['name', 'clips.example'] : []), ...(fixture.__variantSettingsChanges ? ['settings'] : []), ...Object.keys(fixture.__variantOrderChanges ?? {}), ...(fixture.__variantTrackChanges?.filter(row => row.conflict).map(row => `tracks.${row.trackId}`) ?? []), ...(fixture.__variantClipChanges?.filter(row => row.conflict).map(row => `clips.${row.clipId}`) ?? []), ...(fixture.__variantMarkerChanges?.filter(row => row.conflict).map(row => `markers.${row.markerId}`) ?? []), ...(fixture.__variantSectionChanges?.filter(row => row.conflict).map(row => `sections.${row.sectionId}`) ?? []), ...(fixture.__variantTimingChanges?.filter(row => row.conflict).map(row => `${row.map}.${row.eventId}`) ?? []), ...(fixture.__variantTakeLaneChanges?.filter(row => row.conflict).map(row => `takeLanes.${row.laneId}`) ?? []), ...(fixture.__variantCompSegmentChanges?.filter(row => row.conflict).map(row => `compSegments.${row.segmentId}`) ?? []), ...(fixture.__variantDeviceChanges?.filter(row => row.conflict).map(row => `devices.${row.deviceId}`) ?? []), ...(fixture.__variantRoutingChanges?.filter(row => row.conflict).map(row => `${row.map}.${row.routingId}`) ?? []), ...(fixture.__variantAutomationChanges?.filter(row => row.conflict).map(row => `automationLanes.${row.laneId}`) ?? []), ...(fixture.__variantSfxChanges?.filter(row => row.conflict).map(row => `sfxDeliverables.${row.deliverableId}`) ?? [])],
    ...(fixture.__variantTextChanges ? { textChanges: structuredClone(fixture.__variantTextChanges) } : {}),
    ...(fixture.__variantSettingsChanges ? { settingsChanges: structuredClone(fixture.__variantSettingsChanges) } : {}),
    ...(fixture.__variantOrderChanges ? { orderChanges: structuredClone(fixture.__variantOrderChanges) } : {}),
    ...(fixture.__variantTrackChanges ? { trackChanges: structuredClone(fixture.__variantTrackChanges) } : {}),
    ...(fixture.__variantClipChanges ? { clipChanges: structuredClone(fixture.__variantClipChanges) } : {}),
    ...(fixture.__variantMarkerChanges ? { markerChanges: structuredClone(fixture.__variantMarkerChanges) } : {}),
    ...(fixture.__variantSectionChanges ? { sectionChanges: structuredClone(fixture.__variantSectionChanges) } : {}),
    ...(fixture.__variantTimingChanges ? { timingChanges: structuredClone(fixture.__variantTimingChanges) } : {}),
    ...(fixture.__variantTakeLaneChanges ? { takeLaneChanges: structuredClone(fixture.__variantTakeLaneChanges) } : {}),
    ...(fixture.__variantCompSegmentChanges ? { compSegmentChanges: structuredClone(fixture.__variantCompSegmentChanges) } : {}),
    ...(fixture.__variantDeviceChanges ? { deviceChanges: structuredClone(fixture.__variantDeviceChanges) } : {}),
    ...(fixture.__variantRoutingChanges ? { routingChanges: structuredClone(fixture.__variantRoutingChanges) } : {}),
    ...(fixture.__variantSfxChanges ? { sfxChanges: structuredClone(fixture.__variantSfxChanges) } : {}),
    ...(fixture.__variantAutomationChanges ? { automationChanges: structuredClone(fixture.__variantAutomationChanges) } : {}),
    ...(fixture.__variantTracksOnly ? { changes: { tracks: { added: 0, removed: 0, changed: 0 }, clips: { added: 0, removed: 0, changed: 0 } }, rootChanges: Object.fromEntries(['name', 'settings', 'lyrics', 'tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'].map(field => [field, { branchChanged: false, mainChanged: false, conflict: false }])) as HumanVariantComparison['rootChanges'] } : {}),
  });
  const manage = async (request: HumanVariantRequest): Promise<HumanVariantResponse> => {
    const captured = structuredClone(request); fixture.__variantRequests.push(captured); const mode = fixture.__variantMode;
    if (mode === 'hold') await new Promise<void>(resolve => fixture.__variantHeld.push(resolve));
    if (mode === 'fail') throw new Error('Fixture lost response.');
    if (mode === 'conflict') return conflict('Variant changed. Observe the current variant before retrying.');
    const value = projects[captured.expectedProject.projectId];
    if (!value || value.createdAt !== captured.expectedProject.createdAt || value.revision !== captured.expectedProject.revision) return conflict('Project changed. Observe the current project before retrying.');
    if (captured.action === 'create') {
      if (fixture.__variantCreateReply !== undefined && !fixture.__variantCreateReplyAfterEffects) return fixture.__variantCreateReply as HumanVariantResponse;
      const variantId = `variant_created_${++sequence}`; const stamp = new Date().toISOString();
      const variant: Variant = { id: variantId, revision: 0, createdAt: stamp, updatedAt: stamp, createdBy: 'human-local', updatedBy: 'human-local', name: captured.name.trim(), status: 'active', baseCheckpointId: 'variant_base_checkpoint', snapshotAssetId: 'variant_base_asset', projectRevision: value.revision };
      value.variants[variantId] = variant; value.revision += 2; emit();
      if (mode === 'lost-create') throw new Error('Response lost after fixture creation.');
      if (fixture.__variantCreateReply !== undefined) return fixture.__variantCreateReply as HumanVariantResponse;
      return { kind: 'created', variantId, checkpointId: variant.baseCheckpointId };
    }
    if (captured.action === 'remove') {
      const expected = captured.expectedVariant, variant = value.variants[expected.id];
      if (value.name !== captured.expectedProjectName || !variant || variant.status === 'active' || Object.keys(variant).length !== Object.keys(expected).length || Object.keys(expected).some(key => JSON.stringify(variant[key as keyof Variant]) !== JSON.stringify(expected[key as keyof typeof expected]))) return conflict('Inactive variant changed. Observe the current variant before removing it.');
      const checkpoint = value.checkpoints[variant.baseCheckpointId];
      if (!checkpoint || !value.assets[checkpoint.snapshotAssetId] || (variant.snapshotAssetId !== undefined && !value.assets[variant.snapshotAssetId])) return conflict('Inactive variant changed. Observe the current variant before removing it.');
      delete value.variants[variant.id]; value.revision++; emit();
      if (mode === 'lost-remove') throw new Error('Fixture response lost after inactive removal.');
      return { kind: 'edit', result: { status: 'committed', revision: value.revision } };
    }
    const variant = value.variants[captured.expectedVariant.variantId]; const expected = captured.expectedVariant;
    if (!variant || variant.createdAt !== expected.createdAt || variant.revision !== expected.revision || variant.status !== 'active' || variant.baseCheckpointId !== expected.baseCheckpointId || variant.snapshotAssetId !== expected.snapshotAssetId || variant.projectRevision !== expected.projectRevision) return conflict('Variant changed. Observe the current variant before retrying.');
    if (captured.action === 'compare') {
      const result = comparison(value, variant), offered = fixture.__variantSelectiveChoices?.[value.id];
      if (offered) {
        const info: SelectiveVariantMergeChoices = { version: 1, comparisonCapture: structuredClone(result.comparisonCapture), ...structuredClone(offered) };
        for (const root of offered.roots) result.rootChanges[root] = { branchChanged: true, mainChanged: false, conflict: false };
        const fault = fixture.__variantSelectiveFault;
        if (fault === 'version') Object.assign(info, { version: 2 }); if (fault === 'extra') Object.assign(info, { actor: 'fixture-authority' });
        if (fault === 'duplicate roots') info.roots.push(info.roots[0]); if (fault === 'duplicate entities') info.entities.push(structuredClone(info.entities[0]));
        if (fault === 'unknown map') Object.assign(info.entities[0], { map: 'assets' }); if (fault === 'capture mismatch') info.comparisonCapture.stateSha256 = 'f'.repeat(64);
        if (fault === 'empty label') info.entities[0].label = ''; if (fault === 'overlong ID') info.entities[0].id = 'x'.repeat(241);
        if (fault !== 'missing') result.selectiveMergeChoices = info;
      }
      const fault = fixture.__variantComparisonFault;
      if (fault === 'comparison ID') result.variantId = 'variant_second';
      if (fault === 'capture project') result.comparisonCapture.projectId = 'other_project';
      if (fault === 'capture project revision') result.comparisonCapture.projectRevision++;
      if (fault === 'capture variant') result.comparisonCapture.variantId = 'variant_second';
      if (fault === 'capture variant revision') result.comparisonCapture.variantRevision++;
      if (fault === 'comparison and capture ID') { result.variantId = 'variant_second'; result.comparisonCapture.variantId = 'variant_second'; }
      if (fault === 'missing comparison ID') delete (result as unknown as Record<string, unknown>).variantId;
      if (fault === 'overlong comparison ID') result.variantId = 'v'.repeat(241);
      const summary = result as unknown as Record<string, unknown>, summaryFault = fixture.__variantComparisonSummaryFault;
      const zeroCounts = { added: 0, removed: 0, changed: 0 };
      if (summaryFault === 'root boolean') summary.rootChanges = { ...result.rootChanges, name: { ...result.rootChanges.name, branchChanged: 'false' } };
      if (summaryFault === 'entity count') summary.changes = { tracks: { ...zeroCounts, added: '3' } };
      if (summaryFault === 'missing roots') delete summary.rootChanges;
      if (summaryFault === 'null roots') summary.rootChanges = null;
      if (summaryFault === 'null root entry') summary.rootChanges = { ...result.rootChanges, name: null };
      if (summaryFault === 'missing root flag') summary.rootChanges = { ...result.rootChanges, name: { branchChanged: true, conflict: false } };
      if (summaryFault === 'missing required root') { const roots = { ...result.rootChanges } as Record<string, unknown>; delete roots.trackOrder; summary.rootChanges = roots; }
      if (summaryFault === 'extra root') summary.rootChanges = { ...result.rootChanges, unmodeled: { branchChanged: false, mainChanged: false, conflict: false } };
      if (summaryFault === 'missing changes') delete summary.changes;
      if (summaryFault === 'null changes') summary.changes = null;
      if (summaryFault === 'array changes') summary.changes = [];
      if (summaryFault === 'null count entry') summary.changes = { tracks: null };
      if (summaryFault === 'negative count') summary.changes = { tracks: { ...zeroCounts, removed: -1 } };
      if (summaryFault === 'fractional count') summary.changes = { tracks: { ...zeroCounts, changed: 0.5 } };
      if (summaryFault === 'unsafe count') summary.changes = { tracks: { ...zeroCounts, added: Number.MAX_SAFE_INTEGER + 1 } };
      if (summaryFault === 'missing count') summary.changes = { tracks: { added: 1, removed: 0 } };
      if (summaryFault === 'extra count') summary.changes = { tracks: { ...zeroCounts, unsupported: 1 } };
      if (summaryFault === 'missing conflicts') delete summary.conflicts;
      if (summaryFault === 'null conflicts') summary.conflicts = null;
      if (summaryFault === 'object conflict member') summary.conflicts = [{ field: 'name' }];
      if (summaryFault === 'empty summary') { summary.changes = {}; summary.rootChanges = Object.fromEntries(Object.keys(result.rootChanges).map(field => [field, { branchChanged: false, mainChanged: false, conflict: false }])); summary.conflicts = []; }
      if (summaryFault === 'literal map') summary.changes = { ['<b>literal extra map 🎵</b>']: { added: 1, removed: 2, changed: 3 } };
      if (summaryFault === 'maximum counts') summary.changes = { tracks: { added: Number.MAX_SAFE_INTEGER, removed: Number.MAX_SAFE_INTEGER, changed: Number.MAX_SAFE_INTEGER } };
      if (summaryFault === 'literal conflicts') summary.conflicts = ['name', 'name.literal.<b>', ''];
      const labelCase = fixture.__variantComparisonLabelCase;
      if (labelCase) {
        summary.changes = labelCase.conflict ? {} : Object.fromEntries([[labelCase.field, { added: 1, removed: 0, changed: 0 }]]);
        summary.conflicts = labelCase.mixed ? ['constructor.literal', 'valueOf.literal', 'name', 'name.literal'] : labelCase.conflict ? [labelCase.field + '.literal'] : [];
      }
      const textFault = fixture.__variantComparisonTextFault;
      const textTriple = { base: 'Base project text', main: 'Current main text', variant: 'Alternate text' };
      if (textFault === 'null text container') summary.textChanges = null;
      if (textFault === 'null name entry') summary.textChanges = { name: null };
      if (textFault === 'missing base side') summary.textChanges = { name: { main: textTriple.main, variant: textTriple.variant } };
      if (textFault === 'name base number') summary.textChanges = { name: { ...textTriple, base: 42 } };
      if (textFault === 'extra text side') summary.textChanges = { name: { ...textTriple, unsupported: 'extra' } };
      if (textFault === 'lyrics base number') summary.textChanges = { lyrics: { ...textTriple, base: 42 } };
      if (textFault === 'lyrics variant null') summary.textChanges = { lyrics: { ...textTriple, variant: null } };
      if (textFault === 'unknown text field') summary.textChanges = { unsupported: textTriple };
      if (textFault === 'empty text container') summary.textChanges = {};
      if (textFault === 'empty name triple') summary.textChanges = { name: { base: '', main: '', variant: '' } };
      if (textFault === 'literal name triple') summary.textChanges = { name: { base: '  <b>Base name</b>\r\n🙂 &\t尾  ', main: '  Current main\nName <img src=x>  ', variant: '  Alternate <script>literal</script>\n🎵  ' } };
      if (textFault === 'literal large lyric triple') summary.textChanges = { lyrics: { base: '  Base\r\nVerse 🙂 &\t尾\n', main: '  Current main lyrics\nSecond line  ', variant: '🎵'.repeat(100001) } };
      const settingsFault = fixture.__variantComparisonSettingsFault;
      if (settingsFault) {
        const capturedSettings = structuredClone(value.settings);
        const settingsTriple: Record<string, unknown> = { base: structuredClone(capturedSettings), main: structuredClone(capturedSettings), variant: structuredClone(capturedSettings) };
        const settingsSide = settingsTriple.variant as Record<string, unknown>;
        summary.settingsChanges = settingsTriple;
        result.rootChanges.settings = { branchChanged: true, mainChanged: false, conflict: false };
        if (settingsFault === 'null settings container') summary.settingsChanges = null;
        if (settingsFault === 'missing base side') delete settingsTriple.base;
        if (settingsFault === 'null base side') settingsTriple.base = null;
        if (settingsFault === 'extra settings side') settingsTriple.unsupported = capturedSettings;
        if (settingsFault === 'extra nested setting') settingsSide.unsupported = true;
        if (settingsFault === 'missing metronome setting') delete settingsSide.metronomeEnabled;
        if (settingsFault === 'unsupported sample rate') settingsSide.sampleRate = 22050;
        if (settingsFault === 'string sample rate') settingsSide.sampleRate = '48000';
        if (settingsFault === 'unsupported channel layout') settingsSide.channelLayout = 'surround';
        if (settingsFault === 'unsupported timing resolution') settingsSide.ppq = 480;
        if (settingsFault === 'unsupported recording bit depth') settingsSide.recordBitDepth = 16;
        if (settingsFault === 'negative count-in') settingsSide.countInBars = -1;
        if (settingsFault === 'count-in above range') settingsSide.countInBars = 9;
        if (settingsFault === 'fractional count-in') settingsSide.countInBars = 0.5;
        if (settingsFault === 'string metronome flag') settingsSide.metronomeEnabled = 'false';
        if (settingsFault === 'negative crossfade') settingsSide.defaultCrossfadeTicks = -1;
        if (settingsFault === 'fractional crossfade') settingsSide.defaultCrossfadeTicks = 0.5;
        if (settingsFault === 'infinite crossfade') settingsSide.defaultCrossfadeTicks = Number.POSITIVE_INFINITY;
        if (settingsFault === 'loudness below range') settingsSide.masterLufsTarget = -37;
        if (settingsFault === 'loudness above range') settingsSide.masterLufsTarget = -4;
        if (settingsFault === 'legal persisted settings') settingsTriple.variant = { sampleRate: 96000, channelLayout: 'mono', ppq: 960, recordBitDepth: 32, countInBars: 8, metronomeEnabled: false, defaultCrossfadeTicks: 960 * 17, masterLufsTarget: -5.5 };
        if (settingsFault === 'legal lower settings') settingsTriple.variant = { sampleRate: 44100, channelLayout: 'stereo', ppq: 960, recordBitDepth: 24, countInBars: 0, metronomeEnabled: false, defaultCrossfadeTicks: 0, masterLufsTarget: -36 };
      }
      const orderFault = fixture.__variantComparisonOrderFault;
      if (orderFault) {
        const orderTriple: Record<string, unknown> = { base: [{ id: 'base-id', label: 'Base item' }], main: [{ id: 'main-id', label: 'Main item' }], variant: [{ id: 'variant-id', label: 'Variant item' }] };
        const orderRow: Record<string, unknown> = { id: 'variant-id', label: 'Variant item' };
        orderTriple.variant = [orderRow]; summary.orderChanges = { trackOrder: orderTriple };
        result.rootChanges.trackOrder = { branchChanged: true, mainChanged: false, conflict: false };
        if (orderFault === 'null order container') summary.orderChanges = null;
        if (orderFault === 'null order entry') summary.orderChanges = { trackOrder: null };
        if (orderFault === 'missing base side') delete orderTriple.base;
        if (orderFault === 'string base side') orderTriple.base = 'not an entry list';
        if (orderFault === 'null row') orderTriple.variant = [null];
        if (orderFault === 'missing row ID') delete orderRow.id;
        if (orderFault === 'numeric row ID') orderRow.id = 42;
        if (orderFault === 'numeric row label') orderRow.label = 42;
        if (orderFault === 'extra row field') orderRow.unsupported = true;
        if (orderFault === 'extra order side') orderTriple.unsupported = [];
        if (orderFault === 'unknown order field') summary.orderChanges = { unsupported: orderTriple };
        if (orderFault === 'empty order container') summary.orderChanges = {};
        if (orderFault === 'empty track triple') summary.orderChanges = { trackOrder: { base: [], main: [], variant: [] } };
        if (orderFault === 'literal positional rows') summary.orderChanges = { trackOrder: { base: [], main: [], variant: [
          { id: '', label: '' }, { id: 'same-id', label: '  First duplicate\r\n🙂  ' }, { id: 'same-id', label: '  Second duplicate\t尾  ' },
          { id: 'literal-'.repeat(1000), label: '<img src=x onerror=literal>\n🎵'.repeat(100) },
        ] } };
      }
      const trackFault = fixture.__variantComparisonTrackFault;
      if (trackFault) {
        const trackNames: Record<string, unknown> = { base: 'Base track', main: 'Main track', variant: 'Variant track' };
        const trackMixValues: Record<string, unknown> = { gainDb: 0, pan: 0, mute: false, solo: false };
        const trackMixFrames: Record<string, unknown> = { base: null, main: null, variant: trackMixValues };
        const trackPropertyValues: Record<string, unknown> = { kind: 'audio', color: '', armed: false, frozen: false, collapsed: false };
        const trackPropertyFrames: Record<string, unknown> = { base: null, main: null, variant: trackPropertyValues };
        const trackRoutingValues: Record<string, unknown> = { monitor: 'off' };
        const trackRoutingFrames: Record<string, unknown> = { base: null, main: null, variant: trackRoutingValues };
        const trackStructureValues: Record<string, unknown> = {};
        const trackStructureFrames: Record<string, unknown> = { base: null, main: null, variant: trackStructureValues };
        const trackMemberFrames: Record<string, unknown> = { base: null, main: null, variant: [] };
        const trackMembers: Record<string, unknown> = { clipIds: trackMemberFrames };
        const trackRow: Record<string, unknown> = { trackId: 'track-detail', branchChange: 'added', mainChange: 'unchanged', conflict: false, names: trackNames, mix: trackMixFrames, properties: trackPropertyFrames, routing: trackRoutingFrames, structure: trackStructureFrames, members: trackMembers };
        summary.trackChanges = [trackRow];
        if (trackFault === "null track list") summary.trackChanges = null;
        if (trackFault === "null track row") summary.trackChanges = [null];
        if (trackFault === "missing trackId") delete trackRow.trackId;
        if (trackFault === "missing branchChange") delete trackRow.branchChange;
        if (trackFault === "missing conflict") delete trackRow.conflict;
        if (trackFault === "missing names") delete trackRow.names;
        if (trackFault === "numeric track ID") trackRow.trackId = 42;
        if (trackFault === "unknown branch change") trackRow.branchChange = 'constructor';
        if (trackFault === "string track conflict") trackRow.conflict = 'false';
        if (trackFault === "null names") trackRow.names = null;
        if (trackFault === "missing base name") delete trackNames.base;
        if (trackFault === "numeric name") trackNames.variant = 42;
        if (trackFault === "extra name side") trackNames.unsupported = 'extra';
        if (trackFault === "extra track row field") trackRow.unsupported = true;
        if (trackFault === "null mix frames") trackRow.mix = null;
        if (trackFault === "missing mix base") delete trackMixFrames.base;
        if (trackFault === "missing mix gain") delete trackMixValues.gainDb;
        if (trackFault === "array mix side") trackMixFrames.variant = [];
        if (trackFault === "extra mix side") trackMixFrames.unsupported = null;
        if (trackFault === "extra mix field") trackMixValues.unsupported = true;
        if (trackFault === "gain above persisted range") trackMixValues.gainDb = 25;
        if (trackFault === "pan below persisted range") trackMixValues.pan = -1.01;
        if (trackFault === "string mix mute") trackMixValues.mute = 'false';
        if (trackFault === "nonfinite mix gain") trackMixValues.gainDb = Infinity;
        if (trackFault === "missing properties main") delete trackPropertyFrames.main;
        if (trackFault === "unknown track kind") trackPropertyValues.kind = 'constructor';
        if (trackFault === "overlong track color") trackPropertyValues.color = 'x'.repeat(41);
        if (trackFault === "string armed flag") trackPropertyValues.armed = 'false';
        if (trackFault === "extra property field") trackPropertyValues.unsupported = true;
        if (trackFault === "missing routing variant") delete trackRoutingFrames.variant;
        if (trackFault === "unknown routing monitor") trackRoutingValues.monitor = 'constructor';
        if (trackFault === "string input channels") trackRoutingValues.inputChannels = '0, 1';
        if (trackFault === "decimal input channel") trackRoutingValues.inputChannels = [0.5];
        if (trackFault === "negative input channel") trackRoutingValues.inputChannels = [-1];
        if (trackFault === "too many input channels") trackRoutingValues.inputChannels = Array.from({ length: 65 }, () => 0);
        if (trackFault === "empty output track ID") trackRoutingValues.outputTrackId = '';
        if (trackFault === "overlong input device ID") trackRoutingValues.inputDeviceId = 'x'.repeat(501);
        if (trackFault === "extra routing field") trackRoutingValues.unsupported = true;
        if (trackFault === "missing structure main") delete trackStructureFrames.main;
        if (trackFault === "numeric parent ID") trackStructureValues.parentId = 42;
        if (trackFault === "empty parent ID") trackStructureValues.parentId = '';
        if (trackFault === "string comp playback flag") trackStructureValues.compPlaybackEnabled = 'false';
        if (trackFault === "extra structure field") trackStructureValues.unsupported = true;
        if (trackFault === "null member container") trackRow.members = null;
        if (trackFault === "unknown member field") trackMembers.unsupported = { base: [], main: [], variant: [] };
        if (trackFault === "missing member base") delete trackMemberFrames.base;
        if (trackFault === "string member list") trackMemberFrames.variant = 'not a list';
        if (trackFault === "numeric member ID") trackMemberFrames.variant = [42];
        if (trackFault === "extra member side") trackMemberFrames.unsupported = [];
        if (trackFault === 'empty track list') summary.trackChanges = [];
        if (trackFault === 'literal track rows') summary.trackChanges = [
          { trackId: '', branchChange: 'added', mainChange: 'unchanged', conflict: false, names: { base: null, main: '', variant: '' } },
          { trackId: 'same-id', branchChange: 'changed', mainChange: 'unchanged', conflict: false, names: { base: '  Base\r\n🙂  ', main: null, variant: '  First duplicate\t尾  ' } },
          { trackId: 'same-id', branchChange: 'changed', mainChange: 'unchanged', conflict: false, names: { base: null, main: null, variant: 'Second duplicate' } },
          { trackId: 'literal-'.repeat(1000), branchChange: 'changed', mainChange: 'removed', conflict: false, names: { base: '', main: null, variant: '<img src=x onerror=literal>\n🎵'.repeat(100) } },
        ];
        if (trackFault === 'legal persisted frames') {
          trackMixFrames.base = { gainDb: -120, pan: -0, mute: false, solo: false }; trackMixFrames.main = { gainDb: 24, pan: 1, mute: true, solo: false }; trackMixFrames.variant = { gainDb: -7.123456789, pan: -1, mute: false, solo: true };
          trackPropertyFrames.base = { kind: 'folder', color: '', armed: false, frozen: false, collapsed: false }; trackPropertyFrames.main = null; trackPropertyFrames.variant = { kind: 'audio', color: '<img src=x> &🙂', armed: true, frozen: false, collapsed: true };
          trackRoutingFrames.base = { monitor: 'off' }; trackRoutingFrames.main = null; trackRoutingFrames.variant = { monitor: 'on', outputTrackId: 'aux-id', inputDeviceId: '', inputChannels: [3, 0, 3], midiInputDeviceId: 'midi <>&🙂', midiOutputDeviceId: '' };
          trackStructureFrames.base = {}; trackStructureFrames.main = { compPlaybackEnabled: false }; trackStructureFrames.variant = { parentId: 'parent <>&🙂', compPlaybackEnabled: true };
          trackMembers.clipIds = { base: null, main: [], variant: ['', 'same-id', 'same-id', 'literal-'.repeat(1000)] };
        }
        if (trackFault === 'empty and absent optional frames') {
          trackRow.mix = { base: null, main: null, variant: null }; trackRow.properties = { base: null, main: null, variant: null }; trackRow.routing = { base: null, main: null, variant: null };
          trackRow.structure = { base: null, main: {}, variant: {} }; trackRow.members = {};
        }
      }
      const clipFault = fixture.__variantComparisonClipFault;
      if (clipFault) {
        const clipValues: Record<string, unknown> = { name: 'Variant clip', kind: 'midi', trackId: 'track-detail', startTick: 0, durationTicks: 960 };
        const clipFrames: Record<string, unknown> = { base: { ...clipValues, name: 'Base clip' }, main: { ...clipValues, name: 'Main clip' }, variant: clipValues };
        const clipMixValue: Record<string, unknown> = { gainDb: 0, muted: false };
        const clipFade: Record<string, unknown> = { durationTicks: 0, curve: 'linear' };
        const clipShapingValue: Record<string, unknown> = { fadeIn: clipFade, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false };
        const clipAudioValue: Record<string, unknown> = { kind: 'audio', assetId: 'asset-detail', sourceStartSample: 0, sourceDurationSamples: 1, transposeSemitones: 0, stretchMode: 'repitch', reverse: false };
        const clipMidiCountValue: Record<string, unknown> = { kind: 'midi', notes: 1, controls: 1, pitchBends: 1 };
        const clipTakeLaneValue: Record<string, unknown> = {};
        const clipWarpValue: Record<string, unknown> = { id: 'warp-detail', sourceSample: 0, projectTick: 0 };
        const clipTriples: Record<string, Record<string, unknown>> = {
          mix: { base: null, main: null, variant: clipMixValue }, shaping: { base: null, main: null, variant: clipShapingValue },
          audio: { base: { kind: 'midi' }, main: { kind: 'midi' }, variant: { kind: 'midi' } }, midiCounts: { base: null, main: null, variant: clipMidiCountValue },
          takeLane: { base: null, main: null, variant: clipTakeLaneValue }, color: { base: null, main: '', variant: '<img src=x> &🙂' }, warpMarkers: { base: null, main: null, variant: { kind: 'midi' } },
        };
        const clipKinds: Record<string, Record<string, unknown>> = Object.fromEntries(['midiNotes', 'midiControls', 'midiPitchBends', 'midiOrders'].map(field => [field, { base: 'midi', main: 'midi', variant: 'midi' }]));
        const clipNoteValue: Record<string, unknown> = { startTick: 0, durationTicks: 1, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
        const clipNoteFrames: Record<string, unknown> = { base: null, main: null, variant: clipNoteValue };
        const clipNoteRow: Record<string, unknown> = { noteId: 'note-detail', values: clipNoteFrames };
        const clipControlValue: Record<string, unknown> = { tick: 0, controller: 74, value: 0, channel: 15 };
        const clipControlFrames: Record<string, unknown> = { base: null, main: null, variant: clipControlValue };
        const clipControlRow: Record<string, unknown> = { eventId: 'control-detail', values: clipControlFrames };
        const clipBendValue: Record<string, unknown> = { tick: 0, value: -0, channel: 0 };
        const clipBendFrames: Record<string, unknown> = { base: null, main: null, variant: clipBendValue };
        const clipBendRow: Record<string, unknown> = { eventId: 'bend-detail', values: clipBendFrames };
        const clipOrderRow: Record<string, unknown> = { id: 'note-detail', label: 'Captured note' };
        const clipOrderTriple: Record<string, unknown> = { base: [], main: [], variant: [clipOrderRow] };
        const clipOrders: Record<string, unknown> = { noteOrder: clipOrderTriple };
        const clipDetails: Record<string, Record<string, unknown>> = {
          midiNotes: { kinds: clipKinds.midiNotes, notes: [clipNoteRow] }, midiControls: { kinds: clipKinds.midiControls, events: [clipControlRow] },
          midiPitchBends: { kinds: clipKinds.midiPitchBends, events: [clipBendRow] }, midiOrders: { kinds: clipKinds.midiOrders, orders: clipOrders },
        };
        const clipRow: Record<string, unknown> = { clipId: 'clip-detail', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: clipFrames, ...clipTriples, ...clipDetails };
        summary.clipChanges = [clipRow];
        if (clipFault === "null clip list") { summary.clipChanges = null; }
        if (clipFault === "null clip row") { summary.clipChanges = [null]; }
        if (clipFault === "missing clipId") { delete clipRow.clipId; }
        if (clipFault === "missing branchChange") { delete clipRow.branchChange; }
        if (clipFault === "missing conflict") { delete clipRow.conflict; }
        if (clipFault === "missing values") { delete clipRow.values; }
        if (clipFault === "numeric clip ID") { clipRow.clipId = 42; }
        if (clipFault === "unknown clip branch status") { clipRow.branchChange = 'constructor'; }
        if (clipFault === "string clip conflict") { clipRow.conflict = 'false'; }
        if (clipFault === "null clip values") { clipRow.values = null; }
        if (clipFault === "missing base clip values") { delete clipFrames.base; }
        if (clipFault === "missing clip name") { delete clipValues.name; }
        if (clipFault === "object clip name") { clipValues.name = { text: 'Variant' }; }
        if (clipFault === "unknown clip kind") { clipValues.kind = 'constructor'; }
        if (clipFault === "decimal clip start") { clipValues.startTick = 0.5; }
        if (clipFault === "zero clip length") { clipValues.durationTicks = 0; }
        if (clipFault === "extra clip value") { clipValues.unsupported = true; }
        if (clipFault === "extra clip row") { clipRow.unsupported = true; }
        if (clipFault === "null mix triple") { clipRow.mix = null; }
        if (clipFault === "missing mix variant") { delete clipTriples.mix.variant; }
        if (clipFault === "null shaping triple") { clipRow.shaping = null; }
        if (clipFault === "missing shaping variant") { delete clipTriples.shaping.variant; }
        if (clipFault === "null audio triple") { clipRow.audio = null; }
        if (clipFault === "missing audio variant") { delete clipTriples.audio.variant; }
        if (clipFault === "null midiCounts triple") { clipRow.midiCounts = null; }
        if (clipFault === "missing midiCounts variant") { delete clipTriples.midiCounts.variant; }
        if (clipFault === "null takeLane triple") { clipRow.takeLane = null; }
        if (clipFault === "missing takeLane variant") { delete clipTriples.takeLane.variant; }
        if (clipFault === "null color triple") { clipRow.color = null; }
        if (clipFault === "missing color variant") { delete clipTriples.color.variant; }
        if (clipFault === "null warpMarkers triple") { clipRow.warpMarkers = null; }
        if (clipFault === "missing warpMarkers variant") { delete clipTriples.warpMarkers.variant; }
        if (clipFault === "gain above Core range") { clipMixValue.gainDb = 25; }
        if (clipFault === "string muted flag") { clipMixValue.muted = 'false'; }
        if (clipFault === "nonfinite gain") { clipMixValue.gainDb = Infinity; }
        if (clipFault === "extra mix value") { clipMixValue.unsupported = true; }
        if (clipFault === "missing fade in") { delete clipShapingValue.fadeIn; }
        if (clipFault === "object fade curve") { clipFade.curve = { text: 'linear' }; }
        if (clipFault === "negative fade duration") { clipFade.durationTicks = -1; }
        if (clipFault === "string loop flag") { clipShapingValue.loopEnabled = 'false'; }
        if (clipFault === "zero loop length") { clipShapingValue.loopLengthTicks = 0; }
        if (clipFault === "incomplete audio side") { clipTriples.audio.variant = { kind: 'audio' }; }
        if (clipFault === "bad audio stretch mode") { clipAudioValue.stretchMode = 'constructor'; clipTriples.audio.variant = clipAudioValue; }
        if (clipFault === "string audio reverse") { clipAudioValue.reverse = 'false'; clipTriples.audio.variant = clipAudioValue; }
        if (clipFault === "zero source length") { clipAudioValue.sourceDurationSamples = 0; clipTriples.audio.variant = clipAudioValue; }
        if (clipFault === "transpose above range") { clipAudioValue.transposeSemitones = 49; clipTriples.audio.variant = clipAudioValue; }
        if (clipFault === "extra MIDI audio side") { clipTriples.audio.variant = { kind: 'midi', assetId: 'unexpected' }; }
        if (clipFault === "string MIDI count") { clipMidiCountValue.notes = '0'; }
        if (clipFault === "negative MIDI count") { clipMidiCountValue.controls = -1; }
        if (clipFault === "unsafe MIDI count") { clipMidiCountValue.pitchBends = Number.MAX_SAFE_INTEGER + 1; }
        if (clipFault === "extra audio count") { clipTriples.midiCounts.variant = { kind: 'audio', notes: 0 }; }
        if (clipFault === "numeric take lane") { clipTakeLaneValue.takeLaneId = 42; }
        if (clipFault === "empty take lane") { clipTakeLaneValue.takeLaneId = ''; }
        if (clipFault === "extra take lane field") { clipTakeLaneValue.unsupported = true; }
        if (clipFault === "numeric clip color") { clipTriples.color.variant = 42; }
        if (clipFault === "extra color side") { clipTriples.color.unsupported = ''; }
        if (clipFault === "null midiNotes container") { clipRow.midiNotes = null; }
        if (clipFault === "missing midiNotes kinds") { delete clipDetails.midiNotes.kinds; }
        if (clipFault === "unknown midiNotes kind") { clipKinds.midiNotes.variant = 'constructor'; }
        if (clipFault === "extra midiNotes side") { clipKinds.midiNotes.unsupported = null; }
        if (clipFault === "null midiControls container") { clipRow.midiControls = null; }
        if (clipFault === "missing midiControls kinds") { delete clipDetails.midiControls.kinds; }
        if (clipFault === "unknown midiControls kind") { clipKinds.midiControls.variant = 'constructor'; }
        if (clipFault === "extra midiControls side") { clipKinds.midiControls.unsupported = null; }
        if (clipFault === "null midiPitchBends container") { clipRow.midiPitchBends = null; }
        if (clipFault === "missing midiPitchBends kinds") { delete clipDetails.midiPitchBends.kinds; }
        if (clipFault === "unknown midiPitchBends kind") { clipKinds.midiPitchBends.variant = 'constructor'; }
        if (clipFault === "extra midiPitchBends side") { clipKinds.midiPitchBends.unsupported = null; }
        if (clipFault === "null midiOrders container") { clipRow.midiOrders = null; }
        if (clipFault === "missing midiOrders kinds") { delete clipDetails.midiOrders.kinds; }
        if (clipFault === "unknown midiOrders kind") { clipKinds.midiOrders.variant = 'constructor'; }
        if (clipFault === "extra midiOrders side") { clipKinds.midiOrders.unsupported = null; }
        if (clipFault === "missing notes list") { delete clipDetails.midiNotes.notes; }
        if (clipFault === "null note row") { clipDetails.midiNotes.notes = [null]; }
        if (clipFault === "numeric note ID") { clipNoteRow.noteId = 42; }
        if (clipFault === "missing note side") { delete clipNoteFrames.base; }
        if (clipFault === "pitch above MIDI range") { clipNoteValue.pitch = 128; }
        if (clipFault === "probability above range") { clipNoteValue.probability = 1.01; }
        if (clipFault === "extra note field") { clipNoteValue.unsupported = true; }
        if (clipFault === "string controller list") { clipDetails.midiControls.events = 'not events'; }
        if (clipFault === "numeric controller ID") { clipControlRow.eventId = 42; }
        if (clipFault === "missing controller side") { delete clipControlFrames.main; }
        if (clipFault === "controller above MIDI range") { clipControlValue.controller = 128; }
        if (clipFault === "controller channel above range") { clipControlValue.channel = 16; }
        if (clipFault === "string controller value") { clipControlValue.value = '0.5'; }
        if (clipFault === "null bend row") { clipDetails.midiPitchBends.events = [null]; }
        if (clipFault === "numeric bend ID") { clipBendRow.eventId = 42; }
        if (clipFault === "missing bend side") { delete clipBendFrames.variant; }
        if (clipFault === "bend outside range") { clipBendValue.value = -1.01; }
        if (clipFault === "decimal bend channel") { clipBendValue.channel = 0.5; }
        if (clipFault === "null MIDI orders") { clipDetails.midiOrders.orders = null; }
        if (clipFault === "unknown MIDI order field") { clipOrders.unsupported = clipOrderTriple; }
        if (clipFault === "missing MIDI order side") { delete clipOrderTriple.base; }
        if (clipFault === "numeric MIDI order ID") { clipOrderRow.id = 42; }
        if (clipFault === "unknown warp kind") { clipTriples.warpMarkers.variant = { kind: 'constructor' }; }
        if (clipFault === "missing warp markers") { clipTriples.warpMarkers.variant = { kind: 'audio' }; }
        if (clipFault === "null warp row") { clipTriples.warpMarkers.variant = { kind: 'audio', markers: [null] }; }
        if (clipFault === "numeric warp ID") { clipWarpValue.id = 42; clipTriples.warpMarkers.variant = { kind: 'audio', markers: [clipWarpValue] }; }
        if (clipFault === "negative warp sample") { clipWarpValue.sourceSample = -1; clipTriples.warpMarkers.variant = { kind: 'audio', markers: [clipWarpValue] }; }
        if (clipFault === "decimal warp tick") { clipWarpValue.projectTick = 0.5; clipTriples.warpMarkers.variant = { kind: 'audio', markers: [clipWarpValue] }; }
        if (clipFault === "extra MIDI warp side") { clipTriples.warpMarkers.variant = { kind: 'midi', markers: [] }; }
        if (clipFault === 'empty clip list') summary.clipChanges = [];
        if (clipFault === 'literal clip rows') summary.clipChanges = [
          { clipId: '', branchChange: 'added', mainChange: 'unchanged', conflict: false, values: { base: null, main: null, variant: { name: '', kind: 'midi', trackId: '', startTick: -0, durationTicks: 1 } } },
          { clipId: 'same-id', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: null, main: null, variant: { name: '  First duplicate\r\n🙂  ', kind: 'audio', trackId: 'target <>&🙂', startTick: 0, durationTicks: 960 } } },
          { clipId: 'same-id', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: null, main: null, variant: { name: 'Second duplicate', kind: 'midi', trackId: 'target', startTick: 0, durationTicks: 960 } } },
          { clipId: 'literal-'.repeat(1000), branchChange: 'changed', mainChange: 'removed', conflict: false, values: { base: null, main: null, variant: { name: '<img src=x onerror=literal>\n🎵'.repeat(100), kind: 'midi', trackId: 'literal-'.repeat(1000), startTick: 9007199254740000, durationTicks: 1 } } },
        ];
        if (clipFault === 'legal full clip details') {
          clipMixValue.gainDb = -0; clipMixValue.muted = false; clipTriples.mix.main = { gainDb: 24, muted: true }; clipNoteValue.pitch = 127; clipNoteValue.velocity = 0.1234567890123456; clipControlValue.controller = 127;
          clipOrderTriple.variant = [{ id: '', label: '' }, { id: 'same-id', label: '  First order\r\n🙂  ' }, { id: 'same-id', label: 'Second order' }, { id: 'literal-'.repeat(1000), label: '<img src=x>\n🎵'.repeat(100) }];
          const audioValues = { name: 'Audio detail', kind: 'audio', trackId: 'audio-track', startTick: 0, durationTicks: 960 };
          const audioRow = { clipId: 'audio-detail', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: audioValues, main: audioValues, variant: audioValues }, audio: { base: null, main: { ...clipAudioValue, sourceStartSample: 0, sourceDurationSamples: 1, transposeSemitones: -48 }, variant: { ...clipAudioValue, sourceStartSample: 9007199254740000, sourceDurationSamples: 1, transposeSemitones: 48, stretchMode: 'stretch', reverse: true } }, warpMarkers: { base: null, main: { kind: 'audio', markers: [] }, variant: { kind: 'audio', markers: [{ id: '', sourceSample: 0, projectTick: 0 }, { id: 'same-id', sourceSample: 1, projectTick: 1 }, { id: 'same-id', sourceSample: 2, projectTick: 2 }] } } };
          summary.clipChanges = [clipRow, audioRow];
        }
        if (clipFault === 'empty and absent clip details') {
          clipRow.values = { base: null, main: null, variant: null };
          for (const field of ['mix', 'shaping', 'audio', 'midiCounts', 'color', 'warpMarkers']) clipRow[field] = { base: null, main: null, variant: null };
          clipRow.takeLane = { base: null, main: {}, variant: {} };
          clipRow.midiNotes = { kinds: { base: null, main: 'audio', variant: 'midi' }, notes: [] }; clipRow.midiControls = { kinds: { base: null, main: 'audio', variant: 'midi' }, events: [] }; clipRow.midiPitchBends = { kinds: { base: null, main: 'audio', variant: 'midi' }, events: [] }; clipRow.midiOrders = { kinds: { base: null, main: 'audio', variant: 'midi' }, orders: {} };
        }
      }
      const laneFault = fixture.__variantComparisonTakeLaneFault;
      if (laneFault) {
        const laneValue: Record<string, unknown> = { name: 'Captured lane', trackId: 'raw-track', active: false };
        const laneFrames: Record<string, unknown> = { base: { ...laneValue }, main: { ...laneValue }, variant: { ...laneValue } };
        const laneMembers: Record<string, unknown> = { base: ['captured-clip'], main: ['captured-clip'], variant: ['captured-clip'] };
        const laneRow: Record<string, unknown> = { laneId: 'captured-lane', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: laneFrames, clipIds: laneMembers };
        summary.takeLaneChanges = [laneRow];
        if (laneFault === "null take lane list") { summary.takeLaneChanges = null; }
        if (laneFault === "null take lane row") { summary.takeLaneChanges = [null]; }
        if (laneFault === "missing row laneId") { delete laneRow.laneId; }
        if (laneFault === "missing row branchChange") { delete laneRow.branchChange; }
        if (laneFault === "missing row conflict") { delete laneRow.conflict; }
        if (laneFault === "missing row values") { delete laneRow.values; }
        if (laneFault === "numeric lane ID") { laneRow.laneId = 42; }
        if (laneFault === "unknown branch change") { laneRow.branchChange = 'outside'; }
        if (laneFault === "prototype branch change") { laneRow.branchChange = 'constructor'; }
        if (laneFault === "string lane conflict") { laneRow.conflict = 'false'; }
        if (laneFault === "null lane values") { laneRow.values = null; }
        if (laneFault === "missing lane values base") { delete laneFrames.base; }
        if (laneFault === "extra lane values side") { laneFrames.outside = null; }
        if (laneFault === "array lane value side") { laneFrames.variant = []; }
        if (laneFault === "numeric lane name") { (laneFrames.variant as Record<string, unknown>).name = 42; }
        if (laneFault === "string active state") { (laneFrames.variant as Record<string, unknown>).active = 'false'; }
        if (laneFault === "missing lane value name") { delete (laneFrames.variant as Record<string, unknown>).name; }
        if (laneFault === "missing lane value active") { delete (laneFrames.variant as Record<string, unknown>).active; }
        if (laneFault === "extra lane value field") { (laneFrames.variant as Record<string, unknown>).outside = true; }
        if (laneFault === "null clip membership") { laneRow.clipIds = null; }
        if (laneFault === "missing clip membership base") { delete laneMembers.base; }
        if (laneFault === "extra clip membership side") { laneMembers.outside = []; }
        if (laneFault === "string clip member list") { laneMembers.variant = 'clip'; }
        if (laneFault === "numeric clip member ID") { laneMembers.variant = [42]; }
        if (laneFault === "extra take lane row field") { laneRow.outside = true; }
      }
      const segmentFault = fixture.__variantComparisonCompSegmentFault;
      if (segmentFault) {
        const segmentValue: Record<string, unknown> = { trackId: 'raw-track', takeLaneId: 'raw-lane', startTick: 0, endTick: 960 };
        const segmentFrames: Record<string, unknown> = { base: { ...segmentValue }, main: { ...segmentValue }, variant: { ...segmentValue } };
        const segmentRow: Record<string, unknown> = { segmentId: 'captured-segment', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: segmentFrames };
        summary.compSegmentChanges = [segmentRow];
        if (segmentFault === "null segment list") { summary.compSegmentChanges = null; }
        if (segmentFault === "null segment row") { summary.compSegmentChanges = [null]; }
        if (segmentFault === "missing row segmentId") { delete segmentRow.segmentId; }
        if (segmentFault === "missing row branchChange") { delete segmentRow.branchChange; }
        if (segmentFault === "missing row conflict") { delete segmentRow.conflict; }
        if (segmentFault === "missing row values") { delete segmentRow.values; }
        if (segmentFault === "numeric segment ID") { segmentRow.segmentId = 42; }
        if (segmentFault === "unknown branch change") { segmentRow.branchChange = 'outside'; }
        if (segmentFault === "prototype branch change") { segmentRow.branchChange = 'constructor'; }
        if (segmentFault === "string segment conflict") { segmentRow.conflict = 'false'; }
        if (segmentFault === "null segment values") { segmentRow.values = null; }
        if (segmentFault === "missing segment values base") { delete segmentFrames.base; }
        if (segmentFault === "extra segment values side") { segmentFrames.outside = null; }
        if (segmentFault === "array segment value side") { segmentFrames.variant = []; }
        if (segmentFault === "missing segment value trackId") { delete (segmentFrames.variant as Record<string, unknown>).trackId; }
        if (segmentFault === "missing segment value startTick") { delete (segmentFrames.variant as Record<string, unknown>).startTick; }
        if (segmentFault === "numeric segment track") { (segmentFrames.variant as Record<string, unknown>).trackId = 42; }
        if (segmentFault === "string start tick") { (segmentFrames.variant as Record<string, unknown>).startTick = '960'; }
        if (segmentFault === "negative start tick") { (segmentFrames.variant as Record<string, unknown>).startTick = -1; }
        if (segmentFault === "decimal start tick") { (segmentFrames.variant as Record<string, unknown>).startTick = 0.5; }
        if (segmentFault === "unsafe start tick") { (segmentFrames.variant as Record<string, unknown>).startTick = 9007199254740992; }
        if (segmentFault === "NaN start tick") { (segmentFrames.variant as Record<string, unknown>).startTick = Number.NaN; }
        if (segmentFault === "string end tick") { (segmentFrames.variant as Record<string, unknown>).endTick = '960'; }
        if (segmentFault === "negative end tick") { (segmentFrames.variant as Record<string, unknown>).endTick = -1; }
        if (segmentFault === "unsafe end tick") { (segmentFrames.variant as Record<string, unknown>).endTick = 9007199254740992; }
        if (segmentFault === "extra segment value field") { (segmentFrames.variant as Record<string, unknown>).outside = true; }
        if (segmentFault === "extra segment row field") { segmentRow.outside = true; }
      }
      const deviceFault = fixture.__variantComparisonDeviceFault;
      if (deviceFault) {
        const deviceValue: Record<string, unknown> = { name: 'Recorded device', trackId: 'raw-track', format: 'builtin', builtinKind: 'utility' };
        const deviceFrames: Record<string, unknown> = { base: { ...deviceValue }, main: { ...deviceValue }, variant: { ...deviceValue } };
        const stateValue: Record<string, unknown> = { bypassed: false, degraded: false, latencySamples: 0 };
        const stateFrames: Record<string, unknown> = { base: { ...stateValue }, main: { ...stateValue }, variant: { ...stateValue } };
        const parameterValue: Record<string, unknown> = { id: 'raw-record', name: 'Recorded parameter', value: 0, defaultValue: 0, min: -48, max: 24, unit: 'dB', automatable: true };
        const parameterFrames: Record<string, unknown> = { base: { ...parameterValue }, main: { ...parameterValue }, variant: { ...parameterValue } };
        const parameterRow: Record<string, unknown> = { parameterId: 'raw-key', values: parameterFrames };
        const parameterPresence: Record<string, unknown> = { base: true, main: true, variant: true };
        const parameterFamily: Record<string, unknown> = { presence: parameterPresence, rows: [parameterRow] };
        const deviceRow: Record<string, unknown> = { deviceId: 'raw-device', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: deviceFrames, state: stateFrames, parameters: parameterFamily };
        summary.deviceChanges = [deviceRow];
        if (deviceFault === "null device list") { summary.deviceChanges = null; }
        if (deviceFault === "null device row") { summary.deviceChanges = [null]; }
        if (deviceFault === "missing device deviceId") { delete deviceRow.deviceId; }
        if (deviceFault === "missing device branchChange") { delete deviceRow.branchChange; }
        if (deviceFault === "missing device conflict") { delete deviceRow.conflict; }
        if (deviceFault === "missing device values") { delete deviceRow.values; }
        if (deviceFault === "numeric device ID") { deviceRow.deviceId = 42; }
        if (deviceFault === "unknown device branchChange") { deviceRow.branchChange = 'outside'; }
        if (deviceFault === "prototype device branchChange") { deviceRow.branchChange = 'constructor'; }
        if (deviceFault === "string device conflict") { deviceRow.conflict = 'true'; }
        if (deviceFault === "null device values") { deviceRow.values = null; }
        if (deviceFault === "missing device base side") { delete deviceFrames.base; }
        if (deviceFault === "extra device value side") { deviceFrames.outside = deviceValue; }
        if (deviceFault === "array device value") { deviceFrames.variant = []; }
        if (deviceFault === "missing device value name") { delete (deviceFrames.variant as Record<string, unknown>).name; }
        if (deviceFault === "missing device value format") { delete (deviceFrames.variant as Record<string, unknown>).format; }
        if (deviceFault === "numeric device name") { (deviceFrames.variant as Record<string, unknown>).name = 42; }
        if (deviceFault === "unknown device format") { (deviceFrames.variant as Record<string, unknown>).format = 'outside'; }
        if (deviceFault === "unknown built-in kind") { (deviceFrames.variant as Record<string, unknown>).builtinKind = 'outside'; }
        if (deviceFault === "extra device value field") { (deviceFrames.variant as Record<string, unknown>).outside = true; }
        if (deviceFault === "extra device row field") { deviceRow.outside = true; }
        if (deviceFault === "null device state") { deviceRow.state = null; }
        if (deviceFault === "missing state base side") { delete stateFrames.base; }
        if (deviceFault === "extra state side") { stateFrames.outside = stateValue; }
        if (deviceFault === "array state value") { stateFrames.variant = []; }
        if (deviceFault === "missing state bypassed") { delete (stateFrames.variant as Record<string, unknown>).bypassed; }
        if (deviceFault === "missing state latencySamples") { delete (stateFrames.variant as Record<string, unknown>).latencySamples; }
        if (deviceFault === "string bypass flag") { (stateFrames.variant as Record<string, unknown>).bypassed = 'false'; }
        if (deviceFault === "string latency samples") { (stateFrames.variant as Record<string, unknown>).latencySamples = '0'; }
        if (deviceFault === "negative latency samples") { (stateFrames.variant as Record<string, unknown>).latencySamples = -1; }
        if (deviceFault === "decimal latency samples") { (stateFrames.variant as Record<string, unknown>).latencySamples = 0.5; }
        if (deviceFault === "unsafe latency samples") { (stateFrames.variant as Record<string, unknown>).latencySamples = 9007199254740992; }
        if (deviceFault === "NaN latency samples") { (stateFrames.variant as Record<string, unknown>).latencySamples = Number.NaN; }
        if (deviceFault === "extra state value field") { (stateFrames.variant as Record<string, unknown>).outside = true; }
        if (deviceFault === "null parameter detail") { deviceRow.parameters = null; }
        if (deviceFault === "missing parameters presence") { delete parameterFamily.presence; }
        if (deviceFault === "missing parameters rows") { delete parameterFamily.rows; }
        if (deviceFault === "null parameter presence") { parameterFamily.presence = null; }
        if (deviceFault === "missing parameter presence base") { delete parameterPresence.base; }
        if (deviceFault === "string parameter presence base") { parameterPresence.base = 'false'; }
        if (deviceFault === "extra parameter presence field") { parameterPresence.outside = true; }
        if (deviceFault === "null parameter rows") { parameterFamily.rows = null; }
        if (deviceFault === "null parameter row") { parameterFamily.rows = [null]; }
        if (deviceFault === "missing parameter row parameterId") { delete parameterRow.parameterId; }
        if (deviceFault === "missing parameter row values") { delete parameterRow.values; }
        if (deviceFault === "numeric parameter key") { parameterRow.parameterId = 42; }
        if (deviceFault === "null parameter values") { parameterRow.values = null; }
        if (deviceFault === "missing parameter base side") { delete parameterFrames.base; }
        if (deviceFault === "extra parameter value side") { parameterFrames.outside = parameterValue; }
        if (deviceFault === "array parameter value") { parameterFrames.variant = []; }
        if (deviceFault === "missing parameter value id") { delete (parameterFrames.variant as Record<string, unknown>).id; }
        if (deviceFault === "missing parameter value value") { delete (parameterFrames.variant as Record<string, unknown>).value; }
        if (deviceFault === "missing parameter value automatable") { delete (parameterFrames.variant as Record<string, unknown>).automatable; }
        if (deviceFault === "numeric parameter id") { (parameterFrames.variant as Record<string, unknown>).id = 42; }
        if (deviceFault === "string parameter value") { (parameterFrames.variant as Record<string, unknown>).value = '0'; }
        if (deviceFault === "NaN parameter value") { (parameterFrames.variant as Record<string, unknown>).value = Number.NaN; }
        if (deviceFault === "null parameter unit") { (parameterFrames.variant as Record<string, unknown>).unit = null; }
        if (deviceFault === "string parameter automatable") { (parameterFrames.variant as Record<string, unknown>).automatable = 'false'; }
        if (deviceFault === "extra parameter value field") { (parameterFrames.variant as Record<string, unknown>).outside = true; }
        if (deviceFault === "extra parameter row field") { parameterRow.outside = true; }
        if (deviceFault === "extra parameter detail field") { parameterFamily.outside = true; }
        if (deviceFault === "[563 baseline] numeric device ID") { deviceRow.deviceId = 42; }
        if (deviceFault === "[563 baseline] string parameter value") { (parameterFrames.variant as Record<string, unknown>).value = '0'; }
      }
      const routingFault = fixture.__variantComparisonRoutingFault;
      if (routingFault) {
        const sendValue: Record<string, unknown> = { kind: 'send', sourceTrackId: 'raw-source', destinationTrackId: 'raw-destination', gainDb: 0, preFader: false, enabled: true };
        const sidechainValue: Record<string, unknown> = { kind: 'sidechain', sourceTrackId: 'raw-source', destinationDeviceId: 'raw-device', busIndex: 0, enabled: true };
        const isSidechain = routingFault.startsWith('sidechain');
        const routeValue = isSidechain ? sidechainValue : sendValue;
        const routeFrames: Record<string, unknown> = { base: { ...routeValue }, main: { ...routeValue }, variant: { ...routeValue } };
        const routeRow: Record<string, unknown> = { map: isSidechain ? 'sidechains' : 'sends', routingId: 'raw-routing', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: routeFrames };
        summary.routingChanges = [routeRow];
        if (routingFault === "null routing list") { summary.routingChanges = null; }
        if (routingFault === "null routing row") { summary.routingChanges = [null]; }
        if (routingFault === "missing routing map") { delete routeRow.map; }
        if (routingFault === "missing routing routingId") { delete routeRow.routingId; }
        if (routingFault === "missing routing branchChange") { delete routeRow.branchChange; }
        if (routingFault === "missing routing conflict") { delete routeRow.conflict; }
        if (routingFault === "missing routing values") { delete routeRow.values; }
        if (routingFault === "numeric routing ID") { routeRow.routingId = 42; }
        if (routingFault === "unknown routing map") { routeRow.map = 'outside'; }
        if (routingFault === "unknown branch routing change") { routeRow.branchChange = 'outside'; }
        if (routingFault === "prototype branch routing change") { routeRow.branchChange = 'constructor'; }
        if (routingFault === "string routing conflict") { routeRow.conflict = 'false'; }
        if (routingFault === "null routing values") { routeRow.values = null; }
        if (routingFault === "missing routing base side") { delete routeFrames.base; }
        if (routingFault === "extra routing side") { routeFrames.outside = routeValue; }
        if (routingFault === "array routing value") { routeFrames.variant = []; }
        if (routingFault === "missing routing kind") { delete (routeFrames.variant as Record<string, unknown>).kind; }
        if (routingFault === "unknown routing kind") { (routeFrames.variant as Record<string, unknown>).kind = 'outside'; }
        if (routingFault === "numeric routing kind") { (routeFrames.variant as Record<string, unknown>).kind = 42; }
        if (routingFault === "missing routing source") { delete (routeFrames.variant as Record<string, unknown>).sourceTrackId; }
        if (routingFault === "numeric routing source") { (routeFrames.variant as Record<string, unknown>).sourceTrackId = 42; }
        if (routingFault === "send missing gainDb") { delete (routeFrames.variant as Record<string, unknown>).gainDb; }
        if (routingFault === "send missing preFader") { delete (routeFrames.variant as Record<string, unknown>).preFader; }
        if (routingFault === "send string gain") { (routeFrames.variant as Record<string, unknown>).gainDb = '0'; }
        if (routingFault === "send NaN gain") { (routeFrames.variant as Record<string, unknown>).gainDb = Number.NaN; }
        if (routingFault === "send below range gain") { (routeFrames.variant as Record<string, unknown>).gainDb = -120.0001; }
        if (routingFault === "send above range gain") { (routeFrames.variant as Record<string, unknown>).gainDb = 24.0001; }
        if (routingFault === "send string pre-fader") { (routeFrames.variant as Record<string, unknown>).preFader = 'false'; }
        if (routingFault === "send extra value field") { (routeFrames.variant as Record<string, unknown>).outside = true; }
        if (routingFault === "sidechain negative bus") { (routeFrames.variant as Record<string, unknown>).busIndex = -1; }
        if (routingFault === "sidechain decimal bus") { (routeFrames.variant as Record<string, unknown>).busIndex = 0.5; }
        if (routingFault === "sidechain unsafe bus") { (routeFrames.variant as Record<string, unknown>).busIndex = 9007199254740992; }
        if (routingFault === "send map has sidechain base") { routeFrames.base = { ...sidechainValue }; }
        if (routingFault === "sidechain map has send base") { routeFrames.base = { ...sendValue }; }
        if (routingFault === "send map has sidechain main") { routeFrames.main = { ...sidechainValue }; }
        if (routingFault === "sidechain map has send main") { routeFrames.main = { ...sendValue }; }
        if (routingFault === "send map has sidechain variant") { routeFrames.variant = { ...sidechainValue }; }
        if (routingFault === "sidechain map has send variant") { routeFrames.variant = { ...sendValue }; }
        if (routingFault === "extra routing row field") { routeRow.outside = true; }
      }
      const automationFault = fixture.__variantComparisonAutomationFault;
      if (automationFault) {
        const rawAutomationResult = result as unknown as Record<string, unknown>;
        const laneValue: Record<string, unknown> = { trackId: '', target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true };
        const pointValue: Record<string, unknown> = { id: '', tick: 0, value: 0, curve: 'hold' };
        const lane: Record<string, unknown> = { laneId: 'captured-lane', branchChange: 'changed', mainChange: 'unchanged', conflict: false,
          values: { base: structuredClone(laneValue), main: structuredClone(laneValue), variant: structuredClone(laneValue) },
          points: { presence: { base: true, main: true, variant: true }, order: { base: [''], main: [''], variant: [''] },
            rows: [{ pointId: '', values: { base: structuredClone(pointValue), main: structuredClone(pointValue), variant: structuredClone(pointValue) } }] } };
        rawAutomationResult.automationChanges = [lane];
        const values = lane.values as Record<string, unknown>, proposed = values.variant as Record<string, unknown>, target = proposed.target as Record<string, unknown>;
        const points = lane.points as Record<string, unknown>, presence = points.presence as Record<string, unknown>, order = points.order as Record<string, unknown>;
        const pointRow = (points.rows as Record<string, unknown>[])[0], pointValues = pointRow.values as Record<string, unknown>, point = pointValues.variant as Record<string, unknown>;
        switch (automationFault) {
          case "null automation list": rawAutomationResult.automationChanges = null; break;
          case "null automation row": rawAutomationResult.automationChanges = [null]; break;
          case "missing automation laneId": delete lane.laneId; break;
          case "missing automation branchChange": delete lane.branchChange; break;
          case "missing automation conflict": delete lane.conflict; break;
          case "missing automation values": delete lane.values; break;
          case "numeric automation lane ID": lane.laneId = 7; break;
          case "unknown automation branchChange": lane.branchChange = 'outside'; break;
          case "prototype automation branchChange": lane.branchChange = '__proto__'; break;
          case "string automation conflict": lane.conflict = 'false'; break;
          case "extra automation row field": lane.outside = true; break;
          case "null automation values": lane.values = null; break;
          case "missing automation base side": delete values.base; break;
          case "numeric automation base side": values.base = 1; break;
          case "extra automation side": values.outside = null; break;
          case "missing automation lane trackId": delete proposed.trackId; break;
          case "missing automation lane target": delete proposed.target; break;
          case "missing automation lane armed": delete proposed.armed; break;
          case "numeric automation track ID": proposed.trackId = 1; break;
          case "null automation target": proposed.target = null; break;
          case "missing automation target kind": delete target.kind; break;
          case "unknown automation target kind": target.kind = 'outside'; break;
          case "numeric automation target kind": target.kind = 1; break;
          case "missing automation track parameter": delete target.parameter; break;
          case "unknown automation track parameter": target.parameter = 'mute'; break;
          case "extra automation track target field": target.deviceId = 'outside'; break;
          case "missing automation device deviceId": proposed.target = { kind: 'device', deviceId: '', parameterId: '' }; delete (proposed.target as Record<string, unknown>).deviceId; break;
          case "numeric automation device deviceId": proposed.target = { kind: 'device', deviceId: '', parameterId: '' }; (proposed.target as Record<string, unknown>).deviceId = 1; break;
          case "string automation lane armed": proposed.armed = 'false'; break;
          case "null automation bypass": proposed.bypassed = null; break;
          case "extra automation lane value field": proposed.outside = true; break;
          case "null automation points": lane.points = null; break;
          case "missing automation points presence": delete points.presence; break;
          case "missing automation points order": delete points.order; break;
          case "missing automation points rows": delete points.rows; break;
          case "extra automation points field": points.outside = true; break;
          case "null automation points presence": points.presence = null; break;
          case "missing automation points presence base": delete presence.base; break;
          case "extra automation points presence side": presence.outside = false; break;
          case "null automation points order": points.order = null; break;
          case "missing automation points order base": delete order.base; break;
          case "extra automation points order side": order.outside = []; break;
          case "string automation points presence base": presence.base = 'false'; break;
          case "string automation points order base": order.base = 'outside'; break;
          case "numeric automation order entry base": order.base = [1]; break;
          case "null automation order entry": order.variant = [null]; break;
          case "null automation point rows": points.rows = null; break;
          case "null automation point row": points.rows = [null]; break;
          case "missing automation point row pointId": delete pointRow.pointId; break;
          case "missing automation point row values": delete pointRow.values; break;
          case "numeric automation point key": pointRow.pointId = 1; break;
          case "extra automation point row field": pointRow.outside = true; break;
          case "null automation point values": pointRow.values = null; break;
          case "missing automation point base side": delete pointValues.base; break;
          case "numeric automation point base side": pointValues.base = 1; break;
          case "extra automation point side": pointValues.outside = null; break;
          case "missing automation point id": delete point.id; break;
          case "missing automation point tick": delete point.tick; break;
          case "missing automation point curve": delete point.curve; break;
          case "numeric automation recorded point ID": point.id = 1; break;
          case "string automation point tick": point.tick = '0'; break;
          case "negative automation point tick": point.tick = -1; break;
          case "fractional automation point tick": point.tick = 0.5; break;
          case "unsafe automation point tick": point.tick = Number.MAX_SAFE_INTEGER + 1; break;
          case "NaN automation point tick": point.tick = Number.NaN; break;
          case "string automation point value": point.value = '0'; break;
          case "negative infinite automation point value": point.value = Number.NEGATIVE_INFINITY; break;
          case "unknown automation point curve": point.curve = 'step'; break;
          case "null automation point tension": point.tension = null; break;
          case "below minimum automation point tension": point.tension = -1.01; break;
          case "above maximum automation point tension": point.tension = 1.01; break;
          case "extra automation point field": point.outside = true; break;
          default: throw new Error('Unknown focused automation shape fixture.');
        }
      }
      const markerFault = fixture.__variantComparisonMarkerFault;
      if (markerFault) {
        const rawMarkerResult = result as unknown as Record<string, unknown>;
        const value: Record<string, unknown> = { name: '', kind: 'marker', color: '', tick: 0 };
        const marker: Record<string, unknown> = { markerId: '', branchChange: 'changed', mainChange: 'unchanged', conflict: false,
          values: { base: structuredClone(value), main: structuredClone(value), variant: structuredClone(value) } };
        const values = marker.values as Record<string, unknown>, proposed = values.variant as Record<string, unknown>;
        rawMarkerResult.markerChanges = [marker];
        switch (markerFault) {
          case "null marker list": rawMarkerResult.markerChanges = null; break;
          case "null marker row": rawMarkerResult.markerChanges = [null]; break;
          case "missing marker markerId": delete marker.markerId; break;
          case "missing marker branchChange": delete marker.branchChange; break;
          case "missing marker conflict": delete marker.conflict; break;
          case "missing marker values": delete marker.values; break;
          case "numeric marker ID": marker.markerId = 1; break;
          case "unknown marker branchChange": marker.branchChange = 'outside'; break;
          case "prototype marker branchChange": marker.branchChange = '__proto__'; break;
          case "string marker conflict": marker.conflict = 'false'; break;
          case "extra marker row field": marker.outside = true; break;
          case "null marker values": marker.values = null; break;
          case "missing marker base side": delete values.base; break;
          case "numeric marker base side": values.base = 1; break;
          case "extra marker side": values.outside = null; break;
          case "missing marker value name": delete proposed.name; break;
          case "missing marker value kind": delete proposed.kind; break;
          case "missing marker value tick": delete proposed.tick; break;
          case "numeric marker name": proposed.name = 1; break;
          case "unknown marker kind": proposed.kind = 'outside'; break;
          case "string marker start": proposed.tick = '0'; break;
          case "negative marker start": proposed.tick = -1; break;
          case "fractional marker start": proposed.tick = 0.5; break;
          case "unsafe marker start": proposed.tick = Number.MAX_SAFE_INTEGER + 1; break;
          case "NaN marker start": proposed.tick = Number.NaN; break;
          case "null marker end": proposed.endTick = null; break;
          case "negative marker end": proposed.endTick = -1; break;
          case "fractional marker end": proposed.endTick = 0.5; break;
          case "unsafe marker end": proposed.endTick = Number.MAX_SAFE_INTEGER + 1; break;
          case "extra marker value field": proposed.outside = true; break;
          default: throw new Error('Unknown focused marker shape fixture.');
        }
      }
      const sectionFault = fixture.__variantComparisonSectionFault;
      if (sectionFault) {
        const rawSectionResult = result as unknown as Record<string, unknown>;
        const sectionValue: Record<string, unknown> = { name: 'captured section', color: '', startTick: 0, endTick: 960 };
        const sectionFrames: Record<string, unknown> = { base: { ...sectionValue }, main: { ...sectionValue }, variant: { ...sectionValue } };
        const sectionRow: Record<string, unknown> = { sectionId: 'captured-section', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: sectionFrames };
        rawSectionResult.sectionChanges = [sectionRow];
        if (sectionFault === "null section list") { rawSectionResult.sectionChanges = null; }
        if (sectionFault === "null section row") { rawSectionResult.sectionChanges = [null]; }
        if (sectionFault === "missing section sectionId") { delete sectionRow.sectionId; }
        if (sectionFault === "missing section branchChange") { delete sectionRow.branchChange; }
        if (sectionFault === "missing section conflict") { delete sectionRow.conflict; }
        if (sectionFault === "missing section values") { delete sectionRow.values; }
        if (sectionFault === "numeric section ID") { sectionRow.sectionId = 42; }
        if (sectionFault === "unknown section branchChange") { sectionRow.branchChange = 'outside'; }
        if (sectionFault === "prototype section branchChange") { sectionRow.branchChange = 'constructor'; }
        if (sectionFault === "string section conflict") { sectionRow.conflict = 'false'; }
        if (sectionFault === "extra section row field") { sectionRow.outside = true; }
        if (sectionFault === "null section values") { sectionRow.values = null; }
        if (sectionFault === "missing section base side") { delete sectionFrames.base; }
        if (sectionFault === "numeric section base side") { sectionFrames.base = 42; }
        if (sectionFault === "extra section values side") { sectionFrames.outside = null; }
        if (sectionFault === "missing section value name") { delete (sectionFrames.variant as Record<string, unknown>).name; }
        if (sectionFault === "missing section value startTick") { delete (sectionFrames.variant as Record<string, unknown>).startTick; }
        if (sectionFault === "numeric section name") { (sectionFrames.variant as Record<string, unknown>).name = 42; }
        if (sectionFault === "string section start") { (sectionFrames.variant as Record<string, unknown>).startTick = '0'; }
        if (sectionFault === "null section start") { (sectionFrames.variant as Record<string, unknown>).startTick = null; }
        if (sectionFault === "negative section start") { (sectionFrames.variant as Record<string, unknown>).startTick = -1; }
        if (sectionFault === "fractional section start") { (sectionFrames.variant as Record<string, unknown>).startTick = 0.5; }
        if (sectionFault === "unsafe section start") { (sectionFrames.variant as Record<string, unknown>).startTick = Number.MAX_SAFE_INTEGER + 1; }
        if (sectionFault === "NaN section start") { (sectionFrames.variant as Record<string, unknown>).startTick = Number.NaN; }
        if (sectionFault === "negative section end") { (sectionFrames.variant as Record<string, unknown>).endTick = -1; }
        if (sectionFault === "fractional section end") { (sectionFrames.variant as Record<string, unknown>).endTick = 0.5; }
        if (sectionFault === "unsafe section end") { (sectionFrames.variant as Record<string, unknown>).endTick = Number.MAX_SAFE_INTEGER + 1; }
        if (sectionFault === "string section energy") { (sectionFrames.variant as Record<string, unknown>).energy = '0'; }
        if (sectionFault === "negative section energy") { (sectionFrames.variant as Record<string, unknown>).energy = -0.01; }
        if (sectionFault === "above one section energy") { (sectionFrames.variant as Record<string, unknown>).energy = 1.01; }
        if (sectionFault === "null section prompt") { (sectionFrames.variant as Record<string, unknown>).prompt = null; }
        if (sectionFault === "extra section value field") { (sectionFrames.variant as Record<string, unknown>).outside = true; }
      }
      const timingFault = fixture.__variantComparisonTimingFault;
      if (timingFault) {
        const rawTimingResult = result as unknown as Record<string, unknown>;
        const timingValue: Record<string, unknown> = { kind: 'tempo', tick: 0, bpm: 120, curve: 'step' };
        const timingFrames: Record<string, unknown> = { base: { ...timingValue }, main: { ...timingValue }, variant: { ...timingValue } };
        const timingRow: Record<string, unknown> = { map: 'tempoEvents', eventId: 'captured-event', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: timingFrames };
        const setMeter = () => { timingRow.map = 'timeSignatureEvents'; for (const side of ['base', 'main', 'variant']) timingFrames[side] = { kind: 'meter', tick: 0, numerator: 4, denominator: 4 }; };
        rawTimingResult.timingChanges = [timingRow];
        if (timingFault === "null timing list") { rawTimingResult.timingChanges = null; }
        if (timingFault === "null timing row") { rawTimingResult.timingChanges = [null]; }
        if (timingFault === "missing timing map") { delete timingRow.map; }
        if (timingFault === "missing timing eventId") { delete timingRow.eventId; }
        if (timingFault === "missing timing branchChange") { delete timingRow.branchChange; }
        if (timingFault === "missing timing conflict") { delete timingRow.conflict; }
        if (timingFault === "missing timing values") { delete timingRow.values; }
        if (timingFault === "unknown timing map") { timingRow.map = 'outside'; }
        if (timingFault === "numeric timing ID") { timingRow.eventId = 42; }
        if (timingFault === "unknown timing branchChange") { timingRow.branchChange = 'outside'; }
        if (timingFault === "prototype timing branchChange") { timingRow.branchChange = 'constructor'; }
        if (timingFault === "string timing conflict") { timingRow.conflict = 'false'; }
        if (timingFault === "extra timing row field") { timingRow.outside = true; }
        if (timingFault === "null timing values") { timingRow.values = null; }
        if (timingFault === "missing timing base side") { delete timingFrames.base; }
        if (timingFault === "numeric timing base side") { timingFrames.base = 42; }
        if (timingFault === "extra timing values side") { timingFrames.outside = null; }
        if (timingFault === "missing tempo value kind") { delete (timingFrames.variant as Record<string, unknown>).kind; }
        if (timingFault === "missing tempo value tick") { delete (timingFrames.variant as Record<string, unknown>).tick; }
        if (timingFault === "missing tempo value curve") { delete (timingFrames.variant as Record<string, unknown>).curve; }
        if (timingFault === "string tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = '0'; }
        if (timingFault === "null tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = null; }
        if (timingFault === "negative tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = -1; }
        if (timingFault === "fractional tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = 0.5; }
        if (timingFault === "unsafe tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = Number.MAX_SAFE_INTEGER + 1; }
        if (timingFault === "NaN tempo tick") { (timingFrames.variant as Record<string, unknown>).tick = Number.NaN; }
        if (timingFault === "extra tempo value field") { (timingFrames.variant as Record<string, unknown>).outside = true; }
        if (timingFault === "missing meter value kind") { setMeter(); delete (timingFrames.variant as Record<string, unknown>).kind; }
        if (timingFault === "missing meter value denominator") { setMeter(); delete (timingFrames.variant as Record<string, unknown>).denominator; }
        if (timingFault === "negative meter tick") { setMeter(); (timingFrames.variant as Record<string, unknown>).tick = -1; }
        if (timingFault === "fractional meter tick") { setMeter(); (timingFrames.variant as Record<string, unknown>).tick = 0.5; }
        if (timingFault === "unsafe meter tick") { setMeter(); (timingFrames.variant as Record<string, unknown>).tick = Number.MAX_SAFE_INTEGER + 1; }
        if (timingFault === "unknown timing kind") { (timingFrames.variant as Record<string, unknown>).kind = 'outside'; }
        if (timingFault === "numeric timing kind") { (timingFrames.variant as Record<string, unknown>).kind = 42; }
        if (timingFault === "below twenty tempo BPM") { (timingFrames.variant as Record<string, unknown>).bpm = 19.999; }
        if (timingFault === "above four hundred tempo BPM") { (timingFrames.variant as Record<string, unknown>).bpm = 400.001; }
        if (timingFault === "unknown tempo curve") { (timingFrames.variant as Record<string, unknown>).curve = 'outside'; }
        if (timingFault === "zero meter numerator") { setMeter(); (timingFrames.variant as Record<string, unknown>).numerator = 0; }
        if (timingFault === "above thirty two meter numerator") { setMeter(); (timingFrames.variant as Record<string, unknown>).numerator = 33; }
        if (timingFault === "fractional meter numerator") { setMeter(); (timingFrames.variant as Record<string, unknown>).numerator = 1.5; }
        if (timingFault === "string meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = '4'; }
        if (timingFault === "null meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = null; }
        if (timingFault === "zero meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = 0; }
        if (timingFault === "unsupported three meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = 3; }
        if (timingFault === "unsupported sixty four meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = 64; }
        if (timingFault === "NaN meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = Number.NaN; }
        if (timingFault === "infinite meter denominator") { setMeter(); (timingFrames.variant as Record<string, unknown>).denominator = Number.POSITIVE_INFINITY; }
        if (timingFault === "tempo row with meter value") { timingFrames.variant = { kind: 'meter', tick: 0, numerator: 4, denominator: 4 }; }
        if (timingFault === "meter row with tempo value") { setMeter(); timingFrames.base = { kind: 'tempo', tick: 0, bpm: 120, curve: 'step' }; }
      }
      const sfxFault = fixture.__variantComparisonSfxFault;
      if (sfxFault) {
        const rawSfxResult = result as unknown as Record<string, unknown>;
        const sfxValue: Record<string, unknown> = { name: 'Captured SFX', startTick: 0, endTick: 960, variantCount: 1, namingTemplate: '{name}_{index}', exportFormat: 'wav' };
        const sfxValues: Record<string, unknown> = { base: { ...sfxValue }, main: { ...sfxValue }, variant: { ...sfxValue } };
        const sfxStateValue = { seamlessLoop: false, tailMilliseconds: 0, targetLufs: -18 };
        const sfxState: Record<string, unknown> = { base: { ...sfxStateValue }, main: { ...sfxStateValue }, variant: { ...sfxStateValue } };
        const sfxVariationValue = { seed: 0, pitchRangeSemitones: 0, gainRangeDb: 0, timingRangeMilliseconds: 0 };
        const sfxVariation: Record<string, unknown> = { base: { ...sfxVariationValue }, main: { ...sfxVariationValue }, variant: { ...sfxVariationValue } };
        const sfxTags: Record<string, unknown> = { base: [], main: [], variant: [] };
        const sfxRow: Record<string, unknown> = { deliverableId: 'captured-deliverable', branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: sfxValues, state: sfxState, variation: sfxVariation, tags: sfxTags };
        rawSfxResult.sfxChanges = [sfxRow];
        if (sfxFault === "null SFX list") { rawSfxResult.sfxChanges = null; }
        if (sfxFault === "null SFX row") { rawSfxResult.sfxChanges = [null]; }
        if (sfxFault === "missing SFX deliverableId") { delete sfxRow.deliverableId; }
        if (sfxFault === "missing SFX branchChange") { delete sfxRow.branchChange; }
        if (sfxFault === "missing SFX conflict") { delete sfxRow.conflict; }
        if (sfxFault === "missing SFX values") { delete sfxRow.values; }
        if (sfxFault === "numeric deliverable ID") { sfxRow.deliverableId = 42; }
        if (sfxFault === "outside SFX branchChange") { sfxRow.branchChange = 'outside'; }
        if (sfxFault === "constructor SFX branchChange") { sfxRow.branchChange = 'constructor'; }
        if (sfxFault === "string SFX conflict") { sfxRow.conflict = 'false'; }
        if (sfxFault === "extra SFX row field") { sfxRow.outside = true; }
        if (sfxFault === "null SFX values") { sfxRow.values = null; }
        if (sfxFault === "missing SFX base values") { delete sfxValues.base; }
        if (sfxFault === "numeric SFX base values") { sfxValues.base = 42; }
        if (sfxFault === "extra SFX values side") { sfxValues.outside = null; }
        if (sfxFault === "missing deliverable value name") { delete (sfxValues.variant as Record<string, unknown>).name; }
        if (sfxFault === "missing deliverable value startTick") { delete (sfxValues.variant as Record<string, unknown>).startTick; }
        if (sfxFault === "missing deliverable value exportFormat") { delete (sfxValues.variant as Record<string, unknown>).exportFormat; }
        if (sfxFault === "numeric deliverable name") { (sfxValues.variant as Record<string, unknown>).name = 42; }
        if (sfxFault === "null deliverable name") { (sfxValues.variant as Record<string, unknown>).name = null; }
        if (sfxFault === "string deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = '0'; }
        if (sfxFault === "null deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = null; }
        if (sfxFault === "negative deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = -1; }
        if (sfxFault === "fractional deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = 0.5; }
        if (sfxFault === "unsafe deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = Number.MAX_SAFE_INTEGER + 1; }
        if (sfxFault === "NaN deliverable startTick") { (sfxValues.variant as Record<string, unknown>).startTick = Number.NaN; }
        if (sfxFault === "negative deliverable endTick") { (sfxValues.variant as Record<string, unknown>).endTick = -1; }
        if (sfxFault === "fractional deliverable endTick") { (sfxValues.variant as Record<string, unknown>).endTick = 0.5; }
        if (sfxFault === "unsafe deliverable endTick") { (sfxValues.variant as Record<string, unknown>).endTick = Number.MAX_SAFE_INTEGER + 1; }
        if (sfxFault === "zero deliverable variant count") { (sfxValues.variant as Record<string, unknown>).variantCount = 0; }
        if (sfxFault === "above thousand deliverable variant count") { (sfxValues.variant as Record<string, unknown>).variantCount = 1001; }
        if (sfxFault === "fractional deliverable variant count") { (sfxValues.variant as Record<string, unknown>).variantCount = 1.5; }
        if (sfxFault === "unknown deliverable export format") { (sfxValues.variant as Record<string, unknown>).exportFormat = 'outside'; }
        if (sfxFault === "extra deliverable value field") { (sfxValues.variant as Record<string, unknown>).outside = true; }
        if (sfxFault === "null SFX state frames") { sfxRow.state = null; }
        if (sfxFault === "missing SFX state base side") { delete sfxState.base; }
        if (sfxFault === "numeric SFX state base side") { sfxState.base = 42; }
        if (sfxFault === "extra SFX state side") { sfxState.outside = null; }
        if (sfxFault === "null SFX variation frames") { sfxRow.variation = null; }
        if (sfxFault === "missing SFX variation base side") { delete sfxVariation.base; }
        if (sfxFault === "numeric SFX variation base side") { sfxVariation.base = 42; }
        if (sfxFault === "extra SFX variation side") { sfxVariation.outside = null; }
        if (sfxFault === "null SFX tags frames") { sfxRow.tags = null; }
        if (sfxFault === "missing SFX tags base side") { delete sfxTags.base; }
        if (sfxFault === "numeric SFX tags base side") { sfxTags.base = 42; }
        if (sfxFault === "extra SFX tags side") { sfxTags.outside = null; }
        if (sfxFault === "missing SFX state seamlessLoop") { delete (sfxState.variant as Record<string, unknown>).seamlessLoop; }
        if (sfxFault === "missing SFX state tailMilliseconds") { delete (sfxState.variant as Record<string, unknown>).tailMilliseconds; }
        if (sfxFault === "string seamless loop") { (sfxState.variant as Record<string, unknown>).seamlessLoop = 'false'; }
        if (sfxFault === "null seamless loop") { (sfxState.variant as Record<string, unknown>).seamlessLoop = null; }
        if (sfxFault === "string SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = '0'; }
        if (sfxFault === "null SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = null; }
        if (sfxFault === "negative SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = -1; }
        if (sfxFault === "fractional SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = 0.5; }
        if (sfxFault === "unsafe SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = Number.MAX_SAFE_INTEGER + 1; }
        if (sfxFault === "NaN SFX loopStartSample") { (sfxState.variant as Record<string, unknown>).loopStartSample = Number.NaN; }
        if (sfxFault === "negative SFX loopEndSample") { (sfxState.variant as Record<string, unknown>).loopEndSample = -1; }
        if (sfxFault === "fractional SFX loopEndSample") { (sfxState.variant as Record<string, unknown>).loopEndSample = 0.5; }
        if (sfxFault === "unsafe SFX loopEndSample") { (sfxState.variant as Record<string, unknown>).loopEndSample = Number.MAX_SAFE_INTEGER + 1; }
        if (sfxFault === "negative SFX tail") { (sfxState.variant as Record<string, unknown>).tailMilliseconds = -1; }
        if (sfxFault === "above minute SFX tail") { (sfxState.variant as Record<string, unknown>).tailMilliseconds = 60001; }
        if (sfxFault === "fractional SFX tail") { (sfxState.variant as Record<string, unknown>).tailMilliseconds = 0.5; }
        if (sfxFault === "below minus36 SFX loudness") { (sfxState.variant as Record<string, unknown>).targetLufs = -36.001; }
        if (sfxFault === "above minus5 SFX loudness") { (sfxState.variant as Record<string, unknown>).targetLufs = -4.999; }
        if (sfxFault === "extra SFX state value field") { (sfxState.variant as Record<string, unknown>).outside = true; }
        if (sfxFault === "missing SFX variation seed") { delete (sfxVariation.variant as Record<string, unknown>).seed; }
        if (sfxFault === "string SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = '0'; }
        if (sfxFault === "null SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = null; }
        if (sfxFault === "fractional SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = 0.5; }
        if (sfxFault === "positive unsafe SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = Number.MAX_SAFE_INTEGER + 1; }
        if (sfxFault === "negative unsafe SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = -Number.MAX_SAFE_INTEGER - 1; }
        if (sfxFault === "NaN SFX seed") { (sfxVariation.variant as Record<string, unknown>).seed = Number.NaN; }
        if (sfxFault === "negative SFX pitchRangeSemitones") { (sfxVariation.variant as Record<string, unknown>).pitchRangeSemitones = -0.001; }
        if (sfxFault === "above limit SFX pitchRangeSemitones") { (sfxVariation.variant as Record<string, unknown>).pitchRangeSemitones = 24.001; }
        if (sfxFault === "negative SFX gainRangeDb") { (sfxVariation.variant as Record<string, unknown>).gainRangeDb = -0.001; }
        if (sfxFault === "above limit SFX gainRangeDb") { (sfxVariation.variant as Record<string, unknown>).gainRangeDb = 24.001; }
        if (sfxFault === "negative SFX timingRangeMilliseconds") { (sfxVariation.variant as Record<string, unknown>).timingRangeMilliseconds = -0.001; }
        if (sfxFault === "above limit SFX timingRangeMilliseconds") { (sfxVariation.variant as Record<string, unknown>).timingRangeMilliseconds = 5000.001; }
        if (sfxFault === "extra SFX variation value field") { (sfxVariation.variant as Record<string, unknown>).outside = true; }
        if (sfxFault === "numeric SFX tag entry") { sfxTags.variant = [42]; }
        if (sfxFault === "null SFX tag entry") { sfxTags.variant = [null]; }
        if (sfxFault === "undefined SFX tag entry") { sfxTags.variant = [undefined]; }
        if (sfxFault === "sparse SFX tag list") { sfxTags.variant = Array(1); }
      }
      return { kind: 'comparison', comparison: result };
    }
    if (captured.action === 'merge' && captured.selection) {
      const offered = fixture.__variantSelectiveChoices?.[value.id], selection = captured.selection;
      if (!offered || JSON.stringify(captured.expectedComparison) !== JSON.stringify(comparison(value, variant).comparisonCapture) || selection.roots.some(root => !offered.roots.includes(root)) || selection.entities.some(row => !offered.entities.some(choice => choice.map === row.map && choice.id === row.id))) return conflict('Current explicit choices changed.');
      // This inert renderer fixture simulates only selected transport/status; actual planner/service integrity is qualified separately.
      if (selection.roots.includes('name')) value.name = 'Selected alternate title'; if (selection.roots.includes('lyrics')) value.lyrics = 'Selected alternate lyrics';
      offered.roots = offered.roots.filter(root => !selection.roots.includes(root)); offered.entities = offered.entities.filter(choice => !selection.entities.some(row => row.map === choice.map && row.id === choice.id));
      variant.revision++; variant.updatedBy = 'human-local'; value.revision++; emit();
      if (mode === 'lost-selected') throw new Error('Fixture response lost after selected merge.');
      return { kind: 'edit', result: { status: 'committed', revision: value.revision } };
    }
    if (captured.action === 'rename' && fixture.__variantEditReply !== undefined && !fixture.__variantEditReplyAfterEffects) return fixture.__variantEditReply as HumanVariantResponse;
    if (captured.action === 'rename') variant.name = captured.name.trim();
    else if (captured.action === 'discard') variant.status = 'discarded';
    else { variant.status = 'merged'; value.name = 'Merged alternate arrangement'; }
    variant.revision++; variant.updatedBy = 'human-local'; value.revision++;
    if (!(captured.action === 'rename' && mode === 'lost-rename-delayed')) emit();
    if (captured.action === 'rename' && mode === 'lost-rename-held') await new Promise<void>(resolve => fixture.__variantHeld.push(resolve));
    if (captured.action === 'rename' && ['lost-rename', 'lost-rename-delayed', 'lost-rename-held'].includes(mode)) throw new Error('Fixture rename confirmation lost after effects.');
    if (captured.action === 'rename' && fixture.__variantEditReply !== undefined) return fixture.__variantEditReply as HumanVariantResponse;
    return { kind: 'edit', result: { status: 'committed', revision: value.revision } };
  };
  const engine: EngineStatus = { running: false, uiAttached: true, startsAtLogin: false, startAtLoginSupported: true, mode: 'interactive', audio: { mode: 'fallback', connected: false, driver: 'offline' } };
  const api = new Proxy({
    bootstrap: async () => { if (fixture.__variantRefreshFail && fixture.__variantRequests.length) throw new Error('Fixture refresh failure.'); return structuredClone(state); },
    getEngineStatus: async () => structuredClone(engine),
    onEvent: (callback: (event: unknown) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    onNewProjectRequested: () => () => undefined,
    updateSelection: async () => undefined, manageHumanVariants: manage,
  }, { get: (target, key) => key in target ? target[key as keyof typeof target] : async () => { fixture.__variantOtherCalls.push(String(key)); return undefined; } }) as unknown as AIMuseDesktopAPI;
  Object.defineProperty(fixture, 'aimuse', { value: Object.freeze(api) });
}
