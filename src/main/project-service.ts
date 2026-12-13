import { comparisonSubject, type ComparedEdit } from './variant-edit-contract';
import { buildHumanVariantMidiGrooveContext, isHumanVariantMidiGrooveEligible, humanVariantMidiGroovePreview } from '../common/human-variants';
import { captureAudioCompRange, audioCompRange } from '../common/audio-comp-range-authoring';
import { captureAudioCompRemoval, audioCompRemoval } from '../common/audio-comp-removal';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Patch } from 'immer';
import {
  HUMAN_ACTOR,
  TransactionConflictError,
  applyHistoryPatches,
  applyProjectTransaction,
  createId,
  createProject,
  createTrack,
  entityBase,
  migrateProject,
  nowIso,
  validateTransaction,
  validateProjectIntegrity,
  type AIMuseProject,
  type AudioClip,
  type Actor,
  type AsyncJob,
  type Checkpoint,
  type Id,
  type MediaAsset,
  type PluginDescriptor,
  type ProjectOperation,
  type ProjectTransaction,
  type Variant,
} from '@aimuse/core';
import type {
  AgentPresence,
  ApplyTransactionResponse,
  HumanLock,
  HumanLockRequest,
  FileSavedAuditEvent,
  McpConnectionInfo,
  NewProjectOptions,
  TimelineSelection,
  TransactionTraceEntry,
  WorkspaceEvent,
  WorkspaceSnapshot,
} from '../common/contracts';

function hasVariantRenderOriginWrite(operations: unknown): boolean {
  if (!Array.isArray(operations)) return false;
  return operations.some(candidate => {
    if (!candidate || typeof candidate !== 'object') return false;
    const operation = candidate as { kind?: unknown; asset?: unknown };
    return operation.kind === 'asset.add' && Boolean(operation.asset && typeof operation.asset === 'object' && 'renderOrigin' in operation.asset);
  });
}
const renderOriginWriteRefusal = (): ApplyTransactionResponse => ({ status: 'conflict', message: 'Captured variant render origin can only be written by the trusted render registration boundary.', conflict: { retryable: false } });

function hasTrackBounceOriginWrite(operations: unknown): boolean {
  return Array.isArray(operations) && operations.some(candidate => {
    if (!candidate || typeof candidate !== 'object') return false;
    const operation = candidate as { kind?: unknown; asset?: unknown };
    return operation.kind === 'asset.add' && Boolean(operation.asset && typeof operation.asset === 'object' && 'trackBounceOrigin' in operation.asset);
  });
}
const trackBounceOriginWriteRefusal = (): ApplyTransactionResponse => ({ status: 'conflict', message: 'Track bounce origin can only be written by its trusted installation boundary.', conflict: { retryable: false } });

function passiveCompatibilityWrite(operations: unknown): string | undefined {
  if (!Array.isArray(operations)) return undefined;
  for (const candidate of operations) {
    if (!candidate || typeof candidate !== 'object') continue;
    const operation = candidate as { kind?: unknown; asset?: { source?: unknown } };
    const kind = String(operation.kind);
    if (['provenance.register', 'provenance.update', 'provenance.delete'].includes(kind)) return kind;
    if (kind === 'asset.add' && operation.asset?.source === 'generation') return 'asset.add source=generation';
  }
  return undefined;
}
import { AudioEngineController } from './audio-engine';
import { RecoveryJournal } from './journal';
import { atomicWriteFile, readProjectFileAudit, readProjectFolder, saveProjectFolder } from './persistence';
import { TransactionTraceStore } from './trace-store';
import { readProjectSnapshot } from './read-project-snapshot';
import { inspectRetainedVariant } from './retained-variant-inspection';
import { reviewTrackBounce as reviewTrackBounceSource, prepareTrackBounce as prepareTrackBounceSource, pinTrackBounceRedo, type TrackBounceHost, type PreparedTrackBounce, type TrackBounceOutput, type TrackBounceInstallation } from './track-bounce';
import type { TrackBounceResponse } from '../common/track-bounce';
import { prepareActiveVariantRender as prepareActiveVariantRenderSource, type PreparedActiveVariantRender, type ActiveVariantRenderOutput, type ActiveVariantRenderRegistration } from './active-variant-render';
import type { RetainedVariantInspectionResponse } from '../common/retained-variant-inspection';
import { captureTakeLaneSelection, takeLaneSelection, takeLanePlaybackState } from '../common/take-lane-selection';
import { captureClipTakeLane, clipTakeLaneAssignment, captureTakeLaneAuthoring, takeLaneCreation } from '../common/take-lane-authoring';
import { captureTakeLaneRemoval, takeLaneRemoval } from '../common/take-lane-removal';
import { builtinDeviceDefaults, isBuiltinInstrumentKind } from '../common/builtin-device-defaults';
import { VariantComparisonCaptureSchema, type VariantComparisonCapture } from '../common/variant-comparison';
import { humanInactiveVariantRemovalOriginal } from '../common/human-variants';
import { planSelectedVariantMerge, type VariantMergeSelection } from '../common/variant-selective-merge';
import { buildSelectiveVariantMergeChoices } from '../common/variant-selective-merge-choices';
import { captureAudioCompPlayback } from '@aimuse/core';
import { musicalNoteValues } from '../common/midi-note-clipboard';
import { FRAME_PROPERTY_EDITS, isFramePropertyAction, type FramePropertyRequest } from './human-variant-frame-edits';
import { SFX_DELIVERABLE_EDITS, isSfxDeliverableEditAction, type SfxDeliverableEditRequest } from './human-variant-sfx-deliverable-edits';
import { SAMPLER_ZONE_PROPERTY_EDITS, isSamplerZonePropertyEditAction, type SamplerZonePropertyEditRequest } from './human-variant-sampler-zone-edits';
import { DRUM_LAYER_PROPERTY_EDITS, DRUM_PAD_PROPERTY_EDITS, isDrumLayerPropertyEditAction, isDrumPadPropertyEditAction, type DrumLayerPropertyEditRequest, type DrumPadPropertyEditRequest } from './human-variant-drum-rack-edits';
import { MIDI_NOTE_GROUP_EDITS, isMidiNoteGroupEditAction, type MidiNoteGroupEdit, type MidiNoteGroupEditRequest } from './human-variant-midi-note-group-edits';
import { MIDI_EVENT_GROUP_EDITS, isMidiEventGroupEditAction, type MidiEventGroupEdit, type MidiEventGroupEditRequest } from './human-variant-midi-event-group-edits';
import { captureAutomationScale, scaleAutomationPoints } from '../renderer/automation-scaling';
import { buildHumanVariantAutomationPointGroupScaleContext, isHumanVariantAutomationPointGroupScaleEligible, humanVariantAutomationPointGroupScaleRange, humanVariantAutomationPointGroupScalePreview } from '../common/human-variants';
import { buildHumanVariantAutomationPointLaneCopyContext, isHumanVariantAutomationPointLaneCopyEligible, humanVariantAutomationPointLaneCopyPreview } from '../common/human-variants';
import { captureAutomationPhrase, duplicateAutomationPhrase, automationClipboardFromSelection, automationClipboardTarget, automationPhraseFromClipboard } from '../renderer/automation-duplication';
import { buildHumanVariantAutomationPointGroupDuplicationContext, isHumanVariantAutomationPointGroupDuplicationEligible, humanVariantAutomationPointGroupDuplicationPreview } from '../common/human-variants';
import { buildHumanVariantAutomationPointGroupPropertyContext, isHumanVariantAutomationPointGroupPropertyEligible, humanVariantAutomationPointGroupPropertyPreview, buildHumanVariantAutomationPointGroupMoveContext, isHumanVariantAutomationPointGroupMoveEligible, humanVariantAutomationPointGroupMovePreview, buildHumanVariantAutomationPointGroupRemovalContext, isHumanVariantAutomationPointGroupRemovalEligible, humanVariantAutomationPointGroupRemovalPreview, buildHumanVariantMidiNoteOffsetDuplicationContext, buildHumanVariantMidiEventGroupMoveContext, buildHumanVariantMidiEventPhraseRemovalContext, buildHumanVariantMidiNoteResizeContext, buildHumanVariantMidiNoteMoveContext, buildHumanVariantMidiNoteVelocityShiftContext, buildHumanVariantMidiNoteGroupPropertyContext, isHumanVariantMidiNoteGroupPropertyEligible, humanVariantMidiNoteGroupPropertyPreview, buildHumanVariantMidiNotePhraseRemovalContext, buildHumanVariantMidiNoteArpeggiationContext, buildHumanVariantMidiNoteLegatoContext, buildHumanVariantMidiNoteHumanizationContext, buildHumanVariantMidiNoteTranspositionContext, buildHumanVariantMidiNoteQuantizationContext, buildHumanVariantMidiEventPhraseTransformContext, buildHumanVariantMidiEventPhraseDuplicationContext, buildHumanVariantMidiNotePhraseDuplicationContext, isHumanVariantMidiNotePhraseDuplicationEligible, isHumanVariantMidiNotePhraseDuplicationDestinationValid, buildHumanVariantAudioClipMidpointSplitContext, isHumanVariantAudioClipMidpointSplitEligible, buildHumanVariantMidiClipMidpointSplitContext, isHumanVariantMidiClipMidpointSplitEligible, buildHumanVariantClipTakeLaneAssignmentContext, isHumanVariantClipTakeLaneAssignmentEligible, buildHumanVariantTakeLaneSelectionContext, isHumanVariantTakeLaneSelectionEligible, isHumanVariantTrackArmedEditEligible, buildHumanVariantAudioCompPlaybackContext, isHumanVariantAudioCompPlaybackEditEligible, isHumanVariantTrackSiblingEditEligible, isHumanVariantTrackParentEditEligible, isHumanVariantTrackCollapsedEditEligible, isHumanVariantTrackOutputEditEligible, isHumanVariantSidechainCreationEligible, isHumanVariantSidechainSourceEditEligible, canEnableHumanVariantSidechain, isHumanVariantSidechainEnabledEditEligible, buildHumanVariantReturnSendCreationDefaults, isHumanVariantReturnSendCreationEligible, isHumanVariantSendDestinationEditEligible, buildHumanVariantSendCreationContext, isHumanVariantSendCreationEligible, canEnableHumanVariantSend, buildHumanVariantSendEditContext, buildHumanVariantSfxDeliverableCreationDefaults, buildHumanVariantSfxDeliverableLoopRangeEditContext, buildHumanVariantSfxDeliverableEditContext } from '../common/human-variants';
import { buildHumanVariantSoundFontLibraryEditContext, humanVariantSoundFontLibraryEditChanges, isHumanVariantSoundFontLibraryEditChanged } from '../common/human-variants';
import { buildHumanVariantImportedSoundFontPresetEditContext, isHumanVariantImportedSoundFontPresetEditEligible, isHumanVariantImportedSoundFontPresetValid } from '../common/human-variants';
import { buildHumanVariantSoundFontPresetEditContext, isHumanVariantSoundFontPresetEditEligible, isHumanVariantSoundFontPresetValid } from '../common/human-variants';
import { isHumanVariantDrumLayerLevelTuneResetEligible, isHumanVariantDrumLayerLevelTuneResetValid } from '../common/human-variants';
import { isHumanVariantDrumLayerRemovalEligible, isHumanVariantDrumLayerRemovalValid } from '../common/human-variants';
import { isHumanVariantDrumLayerBandEditEligible, isHumanVariantDrumLayerBandValid } from '../common/human-variants';
import { isHumanVariantDrumPadCreationEligible, isHumanVariantDrumPadCreationValid } from '../common/human-variants';
import { isHumanVariantDrumLayerCreationEligible, isHumanVariantDrumLayerCreationValid } from '../common/human-variants';
import { isHumanVariantDrumLayerSourceEditEligible, isHumanVariantDrumLayerSourceValid } from '../common/human-variants';
import { buildHumanVariantDrumSourceContext, isHumanVariantDrumPadSourceEditEligible, isHumanVariantDrumPadSourceValid } from '../common/human-variants';
import { isHumanVariantDrumPadRemovalEligible, isHumanVariantDrumPadRemovalValid } from '../common/human-variants';
import { isHumanVariantSamplerZoneEnvelopeShapeResetEligible, isHumanVariantSamplerZoneEnvelopeShapeResetValid, isHumanVariantSamplerZoneCrossfadeEditEligible, isHumanVariantSamplerZoneCrossfadeValid, isHumanVariantSamplerCrossfadeEditEligible, isHumanVariantSamplerCrossfadeValid, isHumanVariantSamplerRegionResetEligible, isHumanVariantSamplerRegionResetValid, isHumanVariantSamplerZoneRegionResetEligible, isHumanVariantSamplerZoneRegionResetValid, humanVariantSamplerRegion, isHumanVariantSamplerRegionEditEligible, isHumanVariantSamplerRegionValid, humanVariantSamplerZoneRegion, isHumanVariantSamplerZoneRegionEditEligible, isHumanVariantSamplerZoneRegionValid, isHumanVariantSamplerZoneRemovalEligible, isHumanVariantSamplerZoneRemovalValid, isHumanVariantSamplerZoneMoveEditEligible, isHumanVariantSamplerZoneMoveValid, isHumanVariantSamplerRootNoteEditEligible, isHumanVariantSamplerLoopEditEligible, isHumanVariantSamplerReverseEditEligible, isHumanVariantDeviceOwnerMoveEligible, isHumanVariantDeviceOwnerMoveIndexValid, isHumanVariantBuiltinDeviceCreationEligible, isHumanVariantBuiltinDeviceCreationValueValid, humanVariantBuiltinInstrumentBypassOriginals, buildHumanVariantDeviceRemovalContext, isHumanVariantDeviceChainMoveEligible, isHumanVariantDeviceChainMoveIndexValid, isHumanVariantDeviceParameterEditEligible, isHumanVariantDeviceParameterValueValid, buildHumanVariantSamplerSourceContext, buildHumanVariantDeviceBypassEditContext, isHumanVariantDeviceBypassEditEligible, buildHumanVariantAutomationPointEditContext, buildHumanVariantSamplerZonePointEditComparison, isHumanVariantSamplerZonePointEditEligible, isHumanVariantAutomationLaneCreationEligible, isHumanVariantAutomationPointEditEligible, sameHumanVariantAutomationPointValue, HumanVariantRequestSchema, sameVariantTakeLaneClipMembers, type HumanVariantComparison, type HumanVariantFrame, type HumanVariantProjectFrame, type HumanVariantResponse } from '../common/human-variants';
import { isHumanVariantSamplerZoneLaneCreationEligible } from '../common/human-variants';
import { buildHumanVariantOrder, HUMAN_VARIANT_ORDER_FIELDS } from '../common/human-variant-orders';
import { buildHumanVariantTrackCreationContext } from '../common/human-variant-track-creation';
import { buildHumanVariantTrackRemovalContext } from '../common/human-variant-track-removal';
import { buildHumanVariantClipRemovalContext } from '../common/human-variant-clip-removal';
import { buildHumanVariantMidiClipCreationContext } from '../common/human-variant-midi-clip-creation';
import { buildHumanVariantMidiNoteCreationContext } from '../common/human-variant-midi-note-creation';
import { isHumanVariantMidiNoteCreationEligible, sameHumanVariantMidiPitchBendValue, sameHumanVariantMidiControlValue, sameHumanVariantMidiNoteValue } from '../common/human-variants';
import { isHumanVariantClipRemovalEligible, isHumanVariantMidiClipCreationEligible } from '../common/human-variants';
import { buildHumanVariantTrackChanges } from '../common/human-variant-tracks';
import { buildHumanVariantClipChanges } from '../common/human-variant-clips';
import { buildHumanVariantTakeLaneChanges } from '../common/human-variant-take-lanes';
import { buildHumanVariantCompSegmentChanges } from '../common/human-variant-comp-segments';
import { buildHumanVariantDeviceChanges } from '../common/human-variant-devices';
import { buildHumanVariantRoutingChanges } from '../common/human-variant-routing';
import { buildHumanVariantAutomationChanges } from '../common/human-variant-automation';
import { buildHumanVariantSfxChanges } from '../common/human-variant-sfx';
import { buildHumanVariantMarkerChanges } from '../common/human-variant-markers';
import { buildHumanVariantSectionChanges } from '../common/human-variant-sections';
import { buildHumanVariantTimingChanges } from '../common/human-variant-timing';

interface PatchHistoryEntry {
  kind: 'patches';
  label: string;
  undo: Patch[];
  redo: Patch[];
}

interface SnapshotHistoryEntry {
  kind: 'snapshot';
  label: string;
  before: AIMuseProject;
  after: AIMuseProject;
}

type HistoryEntry = PatchHistoryEntry | SnapshotHistoryEntry;
interface HistoryState { undo: HistoryEntry[]; redo: HistoryEntry[] }

interface ChangeEntry { revision: number; transaction: ProjectTransaction }
function assertComparedEdit(request: ComparedEdit, main: AIMuseProject, variant: Variant, stale: string) {
  const capture = request.expectedComparison;
  if (capture.projectId !== main.id || capture.projectRevision !== request.expectedProject.revision ||
      capture.variantId !== variant.id || capture.variantRevision !== request.expectedVariant.revision ||
      capture.variantRevision !== variant.revision) throw new HumanVariantObservationError(stale);
}

type PrepareComparedEdit = (branch: BranchState | undefined) => ProjectTransaction;

function editHeader(projectId: Id, operation: string, label: string, timestamp?: string): Omit<ProjectTransaction, 'operations'> {
  return {
    id: createId('tx'), clientOperationId: createId(operation), projectId,
    actor: HUMAN_ACTOR, label, createdAt: timestamp ?? nowIso(), checkpointPolicy: 'none',
  };
}

interface BranchState { base: AIMuseProject; current: AIMuseProject; operationIds: Map<string, number>; snapshotBinding: string }
interface BranchSnapshotReferences {
  snapshotBinding: string;
  baseBinding: string;
  projectId: Id;
  variantCreatedAt: string;
  variantRevision: number;
  projectRevision: number;
  baseAsset: MediaAsset;
  currentAsset: MediaAsset;
  basePath: string;
  currentPath: string;
}

function branchBaseBinding(projectId: Id, variantCreatedAt: string, checkpoint: Checkpoint, asset: MediaAsset, path: string): string {
  return JSON.stringify({ projectId, variantCreatedAt, baseCheckpointId: checkpoint.id, baseCheckpointCreatedAt: checkpoint.createdAt, baseSnapshotAssetId: checkpoint.snapshotAssetId, asset, path });
}

// A comparison read guard belongs to one open owner, including equal-data reopenings.
const variantComparisonOwners = new WeakMap<AIMuseProject, string>();

function captureVariantComparison(project: AIMuseProject, variant: Variant, branch: BranchState): VariantComparisonCapture {
  let ownerIncarnation = variantComparisonOwners.get(project);
  if (!ownerIncarnation) { ownerIncarnation = createId('comparison-owner'); variantComparisonOwners.set(project, ownerIncarnation); }
  return { version: 1, projectId: project.id, projectRevision: project.revision, variantId: variant.id, variantRevision: variant.revision, stateSha256: createHash('sha256').update(JSON.stringify({ ownerIncarnation, main: project, snapshotBinding: branch.snapshotBinding, base: branch.base, current: branch.current })).digest('hex') };
}

class HumanVariantObservationError extends Error {}

function assertHumanVariantProject(project: AIMuseProject | undefined, expected: HumanVariantProjectFrame, checkRevision = true): asserts project is AIMuseProject {
  if (!project || project.id !== expected.projectId || project.createdAt !== expected.createdAt || (checkRevision && project.revision !== expected.revision)) throw new HumanVariantObservationError('Project changed. Observe the current project before retrying.');
}

function assertHumanVariant(project: AIMuseProject, expected: HumanVariantFrame): Variant {
  const variant = project.variants[expected.variantId];
  if (!variant || variant.createdAt !== expected.createdAt || variant.revision !== expected.revision || variant.status !== expected.status || variant.baseCheckpointId !== expected.baseCheckpointId || variant.snapshotAssetId !== expected.snapshotAssetId || variant.projectRevision !== expected.projectRevision) throw new HumanVariantObservationError('Variant changed. Observe the current variant before retrying.');
  return variant;
}

const ENTITY_MAPS = ['tempoEvents', 'timeSignatureEvents', 'markers', 'sections', 'tracks', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const;
const LOCK_ENTITY_MAPS = [...ENTITY_MAPS, 'assets', 'provenance', 'checkpoints', 'variants'] as const;
const ORDER_FIELDS = ['tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
const BRANCH_ROOT_FIELDS = ['name', 'settings', 'lyrics', ...ORDER_FIELDS] as const;
type BranchRootChange = { branchChanged: boolean; mainChanged: boolean; conflict: boolean };
export const HUMAN_LOCK_GESTURE_LEASE_MS = 10_000;
export const HUMAN_LOCK_GRACE_MS = 15_000;
function comparable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    // Dictionary keys may name metadata; EntityBase records have own scalar creation fields.
    const entityMetadata = ['id', 'createdAt', 'createdBy'].every(field => Object.hasOwn(record, field) && typeof record[field] === 'string');
    return Object.fromEntries(Object.keys(record).sort().filter(field => !entityMetadata || !['revision', 'updatedAt', 'updatedBy'].includes(field)).map(field => [field, record[field]]));
  });
}
function sameContent(left: unknown, right: unknown): boolean { return comparable(left) === comparable(right); }

export interface ProjectServiceOptions {
  isUiAttached?: () => boolean;
  appVersion: string;
  checkpointRoot: string;
  journal: RecoveryJournal;
  trace: TransactionTraceStore;
  audio: AudioEngineController;
}

function clone<T>(value: T): T { return structuredClone(value); }

function preservePassiveCompatibility(current: AIMuseProject, candidate: AIMuseProject): AIMuseProject {
  const next = clone(candidate);
  next.provenance = clone(current.provenance);
  for (const [assetId, asset] of Object.entries(next.assets)) if (asset.source === 'generation') delete next.assets[assetId];
  for (const [assetId, asset] of Object.entries(current.assets)) if (asset.source === 'generation') next.assets[assetId] = clone(asset);
  validateProjectIntegrity(next);
  return next;
}

export class ProjectService extends EventEmitter {
  private readonly projects = new Map<Id, AIMuseProject>();
  private readonly histories = new Map<Id, Map<Id, HistoryState>>();
  private readonly operationIds = new Map<Id, Map<string, number>>();
  private readonly changes = new Map<Id, ChangeEntry[]>();
  private readonly jobs = new Map<Id, AsyncJob>();
  private readonly approvalExpiryTimers = new Map<Id, ReturnType<typeof setTimeout>>();
  private expiringApprovals = false;
  private approvalReservation?: { id: Id; ownerActorId: Id; jobId?: Id };
  private readonly locks = new Map<Id, HumanLock>();
  private readonly lockExpiryTimers = new Map<Id, ReturnType<typeof setTimeout>>();
  private readonly presence = new Map<Id, AgentPresence>();
  private readonly plugins = new Map<string, PluginDescriptor>();
  private readonly assetSources = new Map<Id, string>();
  private readonly branches = new Map<Id, BranchState>();
  private readonly trackBounceAdmissions = new WeakMap<PreparedTrackBounce, { installation?: Promise<TrackBounceInstallation> }>();
  private readonly uncertainTrackBounceRedos = new WeakSet<HistoryEntry>();
  private readonly variantRenderAdmissions = new WeakMap<PreparedActiveVariantRender, { registration?: Promise<ActiveVariantRenderRegistration> }>();
  private readonly fileAudit = new Map<Id, FileSavedAuditEvent[]>();
  private readonly mutationTails = new Map<Id, Promise<void>>();
  private graphTail = Promise.resolve();
  private activeProjectId?: Id;
  private selection?: TimelineSelection;
  private mcpInfo: Omit<McpConnectionInfo, 'sessions'> = { running: false, connectionMode: 'stdio-bridge' };

  constructor(private readonly options: ProjectServiceOptions) {
    super();
    options.audio.on('transport', (state) => { this.emitEvent({ type: 'transport', state }); this.publish(); });
    options.audio.on('status', (status) => this.emitEvent({ type: 'audio-status', status }));
    options.audio.on('meter', (event) => this.emitEvent({ type: 'meter', ...event }));
  }

  async initialize({ createDefault = true } = {}): Promise<void> {
    await mkdir(this.options.checkpointRoot, { recursive: true });
    const recovered = await this.options.journal.recover();
    for (const project of recovered) this.addProject(project, false, project.projectPath ? await readProjectFileAudit(project.projectPath, project.id) : []);
    if (!this.projects.size) { if (createDefault) await this.create({ kind: 'song', name: 'New Song' }); return; }
    await this.withProjectGraph(async () => { const active = this.getActiveProject(); if (active) await this.options.audio.synchronizeProject(active); });
  }

  getProject(projectId: Id): AIMuseProject | undefined { const value = this.projects.get(projectId); return value ? clone(value) : undefined; }
  getSoleProjectId(): Id | undefined { return this.projects.size === 1 ? this.activeProjectId : undefined; }
  getActiveProjectId(): Id | undefined { return this.activeProjectId; }
  getActiveProject(): AIMuseProject | undefined { return this.activeProjectId ? this.getProject(this.activeProjectId) : undefined; }
  getProjects(): AIMuseProject[] { return [...this.projects.values()].map(clone); }
  listPlugins(): PluginDescriptor[] { return [...this.plugins.values()].map(clone); }
  setPlugins(values: PluginDescriptor[]): void { this.plugins.clear(); for (const value of values) this.plugins.set(value.id, clone(value)); this.publish(); }
  setMcpInfo(info: Omit<McpConnectionInfo, 'sessions'>): void { this.mcpInfo = clone(info); this.publish(); }
  getMcpInfo(): McpConnectionInfo { this.expireLocks(); return { ...clone(this.mcpInfo), sessions: [...this.presence.values()].map(clone) }; }

  snapshot(actorId = HUMAN_ACTOR.id): WorkspaceSnapshot {
    this.expireApprovals();
    this.expireLocks();
    const active = this.activeProjectId ? this.projects.get(this.activeProjectId) : undefined;
    const history = active ? this.getHistory(active.id, actorId) : undefined;
    return {
      projects: [...this.projects.values()].map((project) => ({ id: project.id, name: project.name, kind: project.kind, dirty: project.dirty, revision: project.revision, projectPath: project.projectPath, activityState: Object.values(project.devices).some((device) => device.degraded) ? 'degraded' : undefined, activityActor: project.activity.at(-1)?.actor })),
      activeProjectId: this.activeProjectId, activeProject: active ? clone(active) : undefined,
      jobs: [...this.jobs.values()].filter((job) => actorId === HUMAN_ACTOR.id || job.ownerActorId === actorId).map(clone), plugins: this.listPlugins(), locks: [...this.locks.values()].map(clone), mcp: this.getMcpInfo(),
      transport: this.options.audio.snapshot(), selection: this.selection ? clone(this.selection) : undefined,
      canUndo: Boolean(history?.undo.length), canRedo: Boolean(history?.redo.length),
    };
  }

  async create(options: NewProjectOptions, actor: Actor = HUMAN_ACTOR): Promise<WorkspaceSnapshot & { createdProjectId: Id }> {
    const project = createProject(options.kind, options.name, actor);
    if (options.sampleRate) project.settings.sampleRate = options.sampleRate;
    if (options.bpm) project.tempoEvents[project.tempoOrder[0]].bpm = Math.max(20, Math.min(400, options.bpm));
    if (options.timeSignature) { const meter = project.timeSignatureEvents[project.timeSignatureOrder[0]]; meter.numerator = options.timeSignature.numerator; meter.denominator = options.timeSignature.denominator; }
    return this.withProjectGraph(async () => {
      await this.options.audio.prepareProject(project);
      try { await this.options.journal.compact(project); }
      catch (error) { await this.options.audio.abortPreparedProject(project); throw error; }
      const background = actor.kind === 'agent' && this.activeProjectId && this.options.isUiAttached?.();
      if (background) await this.options.audio.abortPreparedProject(project);
      else await this.options.audio.commitPreparedProject(project);
      this.addProject(project, true, [], !background);
      return { ...this.snapshot(actor.id), createdProjectId: project.id };
    });
  }

  // All edits validate a prepared graph. Only the visible project owns the shared transport.
  private async finishEditGraph(project: AIMuseProject): Promise<void> {
    if (this.activeProjectId && this.activeProjectId !== project.id) await this.options.audio.abortPreparedProject(project);
    else await this.options.audio.commitPreparedProject(project);
  }

  private addProject(project: AIMuseProject, publish: boolean, fileAudit: FileSavedAuditEvent[] = [], activate = true): void {
    const value = migrateProject(project);
    this.projects.set(value.id, value); if (activate) this.activeProjectId = value.id;
    if (!this.histories.has(value.id)) this.histories.set(value.id, new Map());
    if (!this.operationIds.has(value.id)) this.operationIds.set(value.id, new Map());
    if (!this.changes.has(value.id)) this.changes.set(value.id, []);
    this.fileAudit.set(value.id, fileAudit.map(clone));
    if (publish) this.publish();
  }

  async activate(projectId: Id, actorId = HUMAN_ACTOR.id): Promise<WorkspaceSnapshot> {
    return this.mutateProject(projectId, () => this.withProjectGraph(async () => {
      const project = this.projects.get(projectId); if (!project) throw new Error('Project is not open.');
      await this.options.audio.synchronizeProject(project); this.activeProjectId = projectId; this.publish(); return this.snapshot(actorId);
    }));
  }

  async apply(rawTransaction: ProjectTransaction, authenticatedActor?: Actor, skipCheckpoint = false): Promise<ApplyTransactionResponse> {
    return this.mutateProject(rawTransaction.projectId, () => this.applyUnlocked(rawTransaction, authenticatedActor, skipCheckpoint));
  }

  /** Capture the exact revisions inside the mutation queue. Rendering runs after this queue is released. */
  async applyForPreview(transaction: ProjectTransaction, actor: Actor, variantId?: Id) {
    const id = transaction.projectId;
    return this.mutateProject(variantId ? `branch:${variantId}` : id, async () => {
      const before = variantId ? await this.getBranch(variantId) : this.getProject(id);
      const result = variantId ? await this.applyBranchUnlocked(variantId, transaction, actor) : await this.applyUnlocked(transaction, actor);
      if (result.status !== 'committed' || !before || before.id !== id) return { result };
      const current = variantId ? this.branches.get(variantId)?.current : this.projects.get(id);
      if (!current || current.revision !== result.revision || current.id !== id) return { result };
      return { result, snapshots: { before, after: clone(current) } };
    });
  }

  /** Build a service-owned edit from the current snapshot after earlier mutations settle. */
  async applyDerived(projectId: Id, build: (project: AIMuseProject) => ProjectTransaction, actor: Actor): Promise<ApplyTransactionResponse> {
    return this.mutateProject(projectId, async () => {
      const project = this.getProject(projectId);
      if (!project) return { status: 'conflict', message: 'Project is not open.', conflict: { retryable: false } };
      const transaction = build(project);
      if (transaction.projectId !== projectId) return { status: 'conflict', message: 'Derived edit targets a different project.', conflict: { retryable: false } };
      return this.applyUnlocked(transaction, actor);
    });
  }

  private async applyUnlocked(rawTransaction: ProjectTransaction, authenticatedActor?: Actor, skipCheckpoint = false, admissionGuard?: () => ApplyTransactionResponse | undefined, allowVariantRenderOrigin = false, allowTrackBounceOrigin = false): Promise<ApplyTransactionResponse> {
    if (!allowTrackBounceOrigin && hasTrackBounceOriginWrite((rawTransaction as { operations?: unknown } | null)?.operations)) return trackBounceOriginWriteRefusal();
    if (!allowVariantRenderOrigin && hasVariantRenderOriginWrite((rawTransaction as { operations?: unknown } | null)?.operations)) return renderOriginWriteRefusal();
    const compatibilityWrite = passiveCompatibilityWrite((rawTransaction as { operations?: unknown } | null)?.operations);
    if (compatibilityWrite) return { status: 'conflict', message: `${compatibilityWrite} is retained only to read and recover already-authored project data; live project mutations cannot write historical generation metadata.`, conflict: { retryable: false } };
    let transaction: ProjectTransaction;
    try { transaction = validateTransaction(rawTransaction); } catch (error) { return { status: 'conflict', message: error instanceof Error ? error.message : String(error), conflict: { retryable: false } }; }
    const project = this.projects.get(transaction.projectId); if (!project) return { status: 'conflict', message: 'Project is not open.', conflict: { retryable: false } };
    const actor = authenticatedActor ? clone(authenticatedActor) : clone(transaction.actor);
    const known = this.operationIds.get(project.id)!;
    if (known.has(transaction.clientOperationId)) return { status: 'duplicate', revision: known.get(transaction.clientOperationId), message: 'This client operation was already committed.' };
    const lock = actor.kind === 'agent' ? this.findLockCollision(project, transaction.operations) : undefined;
    if (lock) return { status: 'locked', message: 'A human is actively editing this entity or timeline range.', conflict: { entityId: lock.entityIds[0], retryable: true } };
    try {
      const admissionConflict = admissionGuard?.(); if (admissionConflict) return admissionConflict;
      let result = applyProjectTransaction(project, transaction, { authenticatedActor: actor, maxOperations: 512 });
      const protectedChange = this.changedLockConflict(project, result.project, actor);
      if (protectedChange) return protectedChange;
      let checkpointId: Id | undefined;
      if (!skipCheckpoint && !transaction.operations.some((operation) => operation.kind.startsWith('checkpoint.')) && this.needsCheckpoint(transaction)) {
        checkpointId = (await this.createCheckpointUnlocked(project.id, `Before ${transaction.label}`, actor, true)).checkpointId;
        const current = this.projects.get(project.id)!;
        result = applyProjectTransaction(current, transaction, { authenticatedActor: actor, maxOperations: 512 });
        const newlyProtected = this.changedLockConflict(current, result.project, actor);
        if (newlyProtected) return { ...newlyProtected, checkpointId };
      }
      return await this.withProjectGraph<ApplyTransactionResponse>(async () => {
        await this.options.audio.prepareProject(result.project);
        const lateAdmissionConflict = admissionGuard?.(); if (lateAdmissionConflict) { await this.options.audio.abortPreparedProject(result.project); return lateAdmissionConflict; }
        const preparationConflict = this.changedLockConflict(this.projects.get(project.id)!, result.project, actor);
        if (preparationConflict) { await this.options.audio.abortPreparedProject(result.project); return { ...preparationConflict, checkpointId }; }
        try { await this.options.journal.appendTransaction(project.id, result.transaction); }
        catch (error) { await this.options.audio.abortPreparedProject(result.project); throw error; }
        if ((allowVariantRenderOrigin || allowTrackBounceOrigin) && admissionGuard?.()) {
          await this.options.audio.abortPreparedProject(result.project);
          return { status: 'engine-error', message: 'The guarded render transaction may have reached recovery storage, but its current installation was not confirmed.', conflict: { retryable: false } };
        }
        let traceWarning: string | undefined;
        try { await this.options.trace.append({ version: 1, projectId: project.id, revision: result.project.revision, recordedAt: nowIso(), outcome: 'committed', transaction: result.transaction, actor, label: result.transaction.label }); }
        catch (error) { traceWarning = `The recovery journal committed the edit, but the trace mirror could not be written: ${error instanceof Error ? error.message : String(error)}`; }
        if ((allowVariantRenderOrigin || allowTrackBounceOrigin) && admissionGuard?.()) {
          await this.options.audio.abortPreparedProject(result.project);
          return { status: 'engine-error', message: 'The guarded render transaction may have reached recovery storage, but its current installation was not confirmed.', conflict: { retryable: false } };
        }
        await this.finishEditGraph(result.project);
        if ((allowVariantRenderOrigin || allowTrackBounceOrigin) && admissionGuard?.()) return { status: 'engine-error', message: 'The guarded render transaction reached graph commit, but its current project installation was not confirmed.', conflict: { retryable: false } };
        this.projects.set(project.id, result.project); known.set(transaction.clientOperationId, result.project.revision);
        if (known.size > 20_000) known.delete(known.keys().next().value!);
        const history = this.getHistory(project.id, actor.id); history.undo.push({ kind: 'patches', label: result.transaction.label, undo: result.inversePatches, redo: result.patches }); history.redo.length = 0;
        if (history.undo.length > 1_000) history.undo.shift();
        const list = this.changes.get(project.id)!; list.push({ revision: result.project.revision, transaction: result.transaction }); if (list.length > 2_000) list.shift();
        this.publish();
        return { status: 'committed', revision: result.project.revision, transactionId: result.transaction.id, checkpointId, message: traceWarning };
      });
    } catch (error) {
      if (error instanceof TransactionConflictError) {
        const failed = transaction.operations[error.conflict.operationIndex];
        if (error.conflict.expectedRevision !== undefined || failed?.kind === 'take-lane.select' || failed?.kind === 'take-lane.create' || failed?.kind === 'take-lane.assign' || (failed?.kind === 'take-lane.delete' && (failed.expectedTrackId !== undefined || failed.expectedCreatedAt !== undefined)) || (failed && 'expectedDestinationOrder' in failed && failed.expectedDestinationOrder !== undefined) || (failed?.kind === 'clip.add' && (failed.expectedTrackReference !== undefined || failed.expectedAssetReference !== undefined))) {
          const protectedChange = this.revisionIndependentLockConflict(this.projects.get(project.id)!, transaction, actor);
          if (protectedChange) return protectedChange;
        }
        return { status: 'conflict', message: error.message, conflict: { operationIndex: error.conflict.operationIndex, entityId: error.conflict.entityId, expectedRevision: error.conflict.expectedRevision, actualRevision: error.conflict.actualRevision, retryable: error.conflict.retryable } };
      }
      return { status: 'engine-error', message: error instanceof Error ? error.message : String(error), conflict: { retryable: true } };
    }
  }

  private needsCheckpoint(transaction: ProjectTransaction): boolean {
    if (transaction.checkpointPolicy === 'required') return true;
    if (transaction.checkpointPolicy === 'none') return false;
    const tracks = new Set<Id>();
    for (const operation of transaction.operations) {
      const record = operation as unknown as Record<string, unknown>;
      for (const key of ['trackId', 'sourceTrackId', 'destinationTrackId']) if (typeof record[key] === 'string') tracks.add(String(record[key]));
      if (operation.kind === 'track.delete' || operation.kind === 'asset.delete') return true;
    }
    return transaction.operations.length >= 16 || tracks.size >= 4;
  }

  async undo(projectId = this.activeProjectId, actor: Actor = HUMAN_ACTOR): Promise<ApplyTransactionResponse> { return projectId ? this.mutateProject(projectId, () => this.historyAction('undo', projectId, actor)) : this.historyAction('undo', projectId, actor); }
  async redo(projectId = this.activeProjectId, actor: Actor = HUMAN_ACTOR): Promise<ApplyTransactionResponse> { return projectId ? this.mutateProject(projectId, () => this.historyAction('redo', projectId, actor)) : this.historyAction('redo', projectId, actor); }

  private async historyAction(action: 'undo' | 'redo', projectId: Id | undefined, actor: Actor): Promise<ApplyTransactionResponse> {
    if (!projectId) return { status: 'conflict', message: 'No active project.', conflict: { retryable: false } };
    const current = this.projects.get(projectId); if (!current) return { status: 'conflict', message: 'Project is not open.', conflict: { retryable: false } };
    const history = this.getHistory(projectId, actor.id); const source = action === 'undo' ? history.undo : history.redo; const target = action === 'undo' ? history.redo : history.undo; const entry = source.pop();
    if (!entry) return { status: 'conflict', message: `Nothing to ${action}.`, conflict: { retryable: false } };
    try {
      let next: AIMuseProject;
      if (entry.kind === 'patches') next = applyHistoryPatches(
        current,
        action === 'undo' ? entry.undo : entry.redo,
        actor,
        `${action === 'undo' ? 'Undo' : 'Redo'} ${entry.label}`,
        action,
        action === 'undo' ? entry.redo : entry.undo,
      );
      else { next = preservePassiveCompatibility(current, action === 'undo' ? entry.before : entry.after); next.revision = current.revision + 1; next.updatedAt = nowIso(); next.dirty = true; next.activity.push({ id: createId('activity'), actor: clone(actor), label: `${action === 'undo' ? 'Undo' : 'Redo'} ${entry.label}`, status: action, createdAt: nowIso(), revision: next.revision }); }
      const protectedChange = this.changedLockConflict(current, next, actor);
      if (protectedChange) { source.push(entry); return protectedChange; }
      if (action === 'redo' && Object.values(next.assets).some(asset => asset.trackBounceOrigin && !Object.hasOwn(current.assets, asset.id))) return await this.redoTrackBounce(current, next, entry, source, target, actor);
      return await this.withProjectGraph<ApplyTransactionResponse>(async () => {
        await this.options.audio.prepareProject(next);
        const lateConflict = this.changedLockConflict(current, next, actor);
        if (lateConflict) { await this.options.audio.abortPreparedProject(next); source.push(entry); return lateConflict; }
        try { await this.options.journal.appendSnapshot(next); } catch (error) { await this.options.audio.abortPreparedProject(next); throw error; } await this.finishEditGraph(next); this.projects.set(projectId, next); target.push(entry);
        await this.options.trace.append({ version: 1, projectId, revision: next.revision, recordedAt: nowIso(), outcome: action, actor: clone(actor), label: `${action === 'undo' ? 'Undo' : 'Redo'} ${entry.label}` }).catch(() => undefined);
        this.publish(); return { status: 'committed', revision: next.revision };
      });
    } catch (error) { source.push(entry); return { status: 'conflict', message: error instanceof Error ? error.message : String(error), conflict: { retryable: true } }; }
  }

  async createCheckpoint(projectId: Id, name: string, actor: Actor = HUMAN_ACTOR, automatic = false, expectedProject?: HumanVariantProjectFrame): Promise<{ checkpointId: Id }> {
    const captured = expectedProject ? { ...expectedProject } : undefined;
    return this.mutateProject(projectId, () => this.createCheckpointUnlocked(projectId, name, actor, automatic, captured));
  }

  private async createCheckpointUnlocked(projectId: Id, name: string, actor: Actor = HUMAN_ACTOR, automatic = false, expectedProject?: HumanVariantProjectFrame): Promise<{ checkpointId: Id }> {
    const project = this.projects.get(projectId); if (!project) throw new Error('Project is not open.');
    if (expectedProject) assertHumanVariantProject(project, expectedProject);
    const snapshot = clone(project); snapshot.projectPath = undefined; snapshot.dirty = false;
    const data = Buffer.from(`${JSON.stringify(snapshot)}\n`); const sha256 = createHash('sha256').update(data).digest('hex'); const path = join(this.options.checkpointRoot, `${sha256}.json`);
    await atomicWriteFile(path, data, (bytes) => { migrateProject(JSON.parse(bytes.toString('utf8'))); });
    const base = { revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: actor.id, updatedBy: actor.id };
    const asset: MediaAsset = { ...base, id: createId('asset'), kind: 'checkpoint', name: `${name}.json`, mimeType: 'application/vnd.aimuse.checkpoint+json', sha256, byteLength: data.byteLength, storage: 'managed-cache', externalPath: path, source: 'system' };
    const checkpoint: Checkpoint = { ...base, id: createId('checkpoint'), name, projectRevision: project.revision, snapshotAssetId: asset.id, automatic, reason: automatic ? 'Automatic safety checkpoint before broad agent changes.' : undefined };
    this.assetSources.set(asset.id, path);
    const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('checkpoint-op'), projectId, actor, label: `Checkpoint: ${name}`, createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }, { kind: 'checkpoint.register', checkpoint }], checkpointPolicy: 'none' };
    const result = await this.applyUnlocked(tx, actor, true); if (result.status !== 'committed') throw new Error(result.message ?? 'Checkpoint could not be committed.');
    await this.options.trace.append({ version: 1, projectId, revision: result.revision!, recordedAt: nowIso(), outcome: 'checkpoint', transaction: tx, actor, label: tx.label, details: { checkpointId: checkpoint.id, automatic } }).catch(() => undefined);
    return { checkpointId: checkpoint.id };
  }

  async restoreCheckpoint(projectId: Id, checkpointId: Id, actor: Actor = HUMAN_ACTOR): Promise<ApplyTransactionResponse> {
    return this.mutateProject(projectId, () => this.restoreCheckpointUnlocked(projectId, checkpointId, actor));
  }

  private async restoreCheckpointUnlocked(projectId: Id, checkpointId: Id, actor: Actor = HUMAN_ACTOR): Promise<ApplyTransactionResponse> {
    const current = this.projects.get(projectId); if (!current) return { status: 'conflict', message: 'Project is not open.', conflict: { retryable: false } };
    const checkpoint = current.checkpoints[checkpointId]; if (!checkpoint) return { status: 'conflict', message: 'Checkpoint does not exist.', conflict: { retryable: false } };
    const asset = current.assets[checkpoint.snapshotAssetId]; const path = asset ? this.resolveAssetSource(current, asset) : undefined; if (!asset || !path) return { status: 'conflict', message: 'Checkpoint snapshot is unavailable.', conflict: { retryable: false } };
    try {
      const before = clone(current); let restored = await readProjectSnapshot(path, asset, projectId); restored.projectPath = current.projectPath; restored.revision = current.revision + 1; restored.updatedAt = nowIso(); restored.dirty = true;
      restored.checkpoints = clone(current.checkpoints); restored.assets = { ...restored.assets, ...clone(current.assets) }; restored = preservePassiveCompatibility(current, restored);
      restored.activity.push({ id: createId('activity'), actor: clone(actor), label: `Restore ${checkpoint.name}`, status: 'checkpoint', createdAt: nowIso(), revision: restored.revision });
      const protectedChange = this.changedLockConflict(current, restored, actor);
      if (protectedChange) return protectedChange;
      return await this.withProjectGraph<ApplyTransactionResponse>(async () => {
        await this.options.audio.prepareProject(restored);
        const lateConflict = this.changedLockConflict(current, restored, actor);
        if (lateConflict) { await this.options.audio.abortPreparedProject(restored); return lateConflict; }
        try { await this.options.journal.appendSnapshot(restored); } catch (error) { await this.options.audio.abortPreparedProject(restored); throw error; } await this.finishEditGraph(restored); this.projects.set(projectId, restored); const history = this.getHistory(projectId, actor.id); history.undo.push({ kind: 'snapshot', label: `Restore ${checkpoint.name}`, before, after: clone(restored) }); history.redo.length = 0;
        await this.options.trace.append({ version: 1, projectId, revision: restored.revision, recordedAt: nowIso(), outcome: 'checkpoint', actor, label: `Restore ${checkpoint.name}`, details: { checkpointId } }).catch(() => undefined); this.publish();
        return { status: 'committed', revision: restored.revision, checkpointId };
      });
    } catch (error) { return { status: 'conflict', message: error instanceof Error ? error.message : String(error), conflict: { retryable: false } }; }
  }

  async createBranch(projectId: Id, name: string, actor: Actor = HUMAN_ACTOR, expectedProject?: HumanVariantProjectFrame): Promise<{ variantId: Id; checkpointId: Id }> {
    if (!name.trim() || name.length > 200) throw new Error('Branch name must contain 1–200 characters.');
    const captured = expectedProject ? { ...expectedProject } : undefined;
    const { checkpointId } = captured ? await this.createCheckpoint(projectId, `Branch base: ${name.trim()}`, actor, false, captured) : await this.createCheckpoint(projectId, `Branch base: ${name.trim()}`, actor, false);
    const main = this.projects.get(projectId);
    if (captured) assertHumanVariantProject(main, captured, false);
    const checkpoint = main?.checkpoints[checkpointId]; const asset = checkpoint && main?.assets[checkpoint.snapshotAssetId]; const snapshotPath = checkpoint && this.getAssetSource(projectId, checkpoint.snapshotAssetId);
    if (!checkpoint || !asset || !snapshotPath) throw new Error('Branch checkpoint snapshot is unavailable.');
    const base = await readProjectSnapshot(snapshotPath, asset, projectId);
    const variant: Variant = { ...({ revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: actor.id, updatedBy: actor.id }), id: createId('variant'), name: name.trim(), baseCheckpointId: checkpointId, snapshotAssetId: checkpoint.snapshotAssetId, status: 'active', projectRevision: base.revision };
    const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('branch-create'), projectId, actor, label: `Create branch: ${variant.name}`, createdAt: nowIso(), operations: [{ kind: 'variant.register', variant }], checkpointPolicy: 'none' };
    const result = captured ? await this.applyDerived(projectId, current => {
      assertHumanVariantProject(current, captured, false);
      const currentCheckpoint = current.checkpoints[checkpointId]; const currentAsset = currentCheckpoint && current.assets[currentCheckpoint.snapshotAssetId]; const currentPath = currentCheckpoint && this.getAssetSource(projectId, currentCheckpoint.snapshotAssetId);
      if (!currentCheckpoint || !currentAsset || !currentPath || branchBaseBinding(projectId, variant.createdAt, currentCheckpoint, currentAsset, currentPath) !== branchBaseBinding(projectId, variant.createdAt, checkpoint, asset, snapshotPath)) throw new HumanVariantObservationError('Variant base changed. Observe the current project before retrying.');
      return tx;
    }, actor) : await this.apply(tx, actor, true);
    if (result.status !== 'committed') throw new Error(result.message ?? 'Branch could not be registered.');
    const references = this.branchSnapshotReferences(variant.id);
    if (references && references.variantRevision === 0 && references.projectRevision === base.revision && references.baseBinding === branchBaseBinding(projectId, references.variantCreatedAt, checkpoint, asset, snapshotPath) && references.currentAsset.id === asset.id && references.currentPath === snapshotPath) {
      this.branches.set(variant.id, { base: clone(base), current: clone(base), operationIds: new Map(), snapshotBinding: references.snapshotBinding });
    }
    return { variantId: variant.id, checkpointId };
  }

  /** Separate observational route; active branch caches and mutation captures stay untouched. */
  inspectRetainedVariant(value: unknown): Promise<RetainedVariantInspectionResponse> {
    return inspectRetainedVariant(value, {
      getProject: projectId => this.projects.get(projectId),
      resolveAsset: (projectId, assetId) => this.getAssetSource(projectId, assetId),
      queue: (projectId, work) => this.mutateProject(projectId, work),
    });
  }

  private trackBounceHost(): TrackBounceHost {
    return {
      project: id => this.projects.get(id), transport: () => this.options.audio.snapshot(),
      resolveAsset: (project, asset) => this.resolveAssetSource(project, asset),
      queue: (id, work) => this.mutateProject(id, work),
    };
  }
  async reviewTrackBounce(value: unknown): Promise<TrackBounceResponse> {
    return reviewTrackBounceSource(value, this.trackBounceHost());
  }
  async prepareTrackBounce(value: unknown, wanted: () => boolean = () => true): Promise<PreparedTrackBounce> {
    const source = await prepareTrackBounceSource(value, this.trackBounceHost(), wanted);
    this.trackBounceAdmissions.set(source, {}); return source;
  }
  /** One four-operation ordinary Main edit per admitted attempt, never a replacement graph. */
  installTrackBounce(source: PreparedTrackBounce, output: TrackBounceOutput, hooks: { cancelled(): boolean; admitted(): void }): Promise<TrackBounceInstallation> {
    const entry = this.trackBounceAdmissions.get(source);
    if (!entry) return Promise.resolve({ status: 'refused', message: 'This bounce admission is unavailable.' });
    if (entry.installation) return entry.installation;
    entry.installation = this.mutateProject<TrackBounceInstallation>(source.ownerProjectId, async () => {
      let admitted = false;
      try {
        source.assertCurrent(); output.assertCurrent();
        if (hooks.cancelled()) return { status: 'refused', message: 'Cancellation prevented installation. The managed WAV remains.' };
        const project = this.projects.get(source.ownerProjectId)!;
        const original = project.tracks[source.subject.source.id], origin = source.origin(output.layout);
        const asset: MediaAsset = {
          ...entityBase('asset', HUMAN_ACTOR), kind: 'audio', name: (source.subject.source.name.slice(0, 400) + ' bounce.wav'),
          mimeType: 'audio/wav', sha256: output.sha256, byteLength: output.byteLength, storage: 'managed-cache',
          externalPath: output.destination, sampleRate: output.layout.sampleRate, channels: output.layout.channels, durationSamples: output.layout.frames,
          source: 'render', trackBounceOrigin: origin,
        };
        const track = createTrack('audio', original.name.slice(0, 193) + ' bounce', original.color, HUMAN_ACTOR);
        track.routing = { outputTrackId: source.subject.masterTrackId, monitor: 'off' };
        const clip: AudioClip = {
          ...entityBase('clip', HUMAN_ACTOR), kind: 'audio', name: track.name, trackId: track.id, color: track.color,
          startTick: 0, durationTicks: source.subject.scope.endTick, muted: false, gainDb: 0,
          fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' },
          loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: output.layout.frames,
          transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [],
        };
        if (new Set([asset.id, track.id, clip.id, original.id]).size !== 4) throw new Error('Bounce identities must be distinct.');
        const transaction: ProjectTransaction = {
          id: createId('tx'), clientOperationId: createId('track-bounce-install'), projectId: project.id, actor: HUMAN_ACTOR,
          label: ('Bounce track and mute original: ' + original.name).slice(0, 500), createdAt: nowIso(), checkpointPolicy: 'none',
          operations: [
            { kind: 'asset.add', asset },
            { kind: 'track.add', track, index: project.trackOrder.indexOf(original.id) + 1, expectedDestinationOrder: [...project.trackOrder] },
            { kind: 'clip.add', clip },
            { kind: 'track.update', trackId: original.id, changes: { mute: true }, expectedRevision: original.revision },
          ],
        };
        validateTransaction(transaction);
        // Validate the entire budget/dependency/order/lock subject before admitting graph or durable effects.
        const preview = applyProjectTransaction(project, transaction, { authenticatedActor: HUMAN_ACTOR, maxOperations: 512 });
        const locked = this.changedLockConflict(project, preview.project, HUMAN_ACTOR);
        if (locked) return { status: 'refused', message: 'The normal Main lock rules prevented installation.', diagnostic: locked.message };
        const guard = (): ApplyTransactionResponse | undefined => {
          try { source.assertCurrent(); output.assertCurrent(); return undefined; }
          catch (cause) { return { status: 'conflict', message: cause instanceof Error ? cause.message : String(cause), conflict: { retryable: false } }; }
        };
        const blocked = guard(); if (blocked) return { status: 'refused', message: 'The reviewed track changed. The WAV was not installed.', diagnostic: blocked.message };
        admitted = true; hooks.admitted();
        const result = await this.applyUnlocked(transaction, HUMAN_ACTOR, true, guard, false, true);
        const current = this.projects.get(project.id), known = this.operationIds.get(project.id)?.get(transaction.clientOperationId);
        const knownAsset = current?.assets[asset.id], knownTrack = current?.tracks[track.id], knownClip = current?.clips[clip.id];
        const knownCommit = current?.createdAt === source.subject.owner.createdAt && known !== undefined && knownAsset && knownTrack && knownClip
          && knownAsset.sha256 === asset.sha256 && knownAsset.byteLength === asset.byteLength && JSON.stringify(knownAsset.trackBounceOrigin) === JSON.stringify(origin)
          && knownTrack.clipIds.length === 1 && knownTrack.clipIds[0] === clip.id && knownClip.kind === 'audio' && knownClip.assetId === asset.id
          && current.tracks[original.id]?.mute === true && current.trackOrder.indexOf(track.id) === current.trackOrder.indexOf(original.id) + 1;
        if (result.status === 'committed' || result.status === 'duplicate' || knownCommit) {
          if (!knownCommit) return { status: 'uncertain', message: 'The response did not confirm all installed bounce entities.' };
          this.registerAssetSource(asset.id, output.destination);
          return { status: 'committed', assetId: asset.id, trackId: track.id, clipId: clip.id, resource: 'aimuse://projects/' + project.id + '/media/' + asset.id, warnings: result.message ? [result.message] : undefined };
        }
        if (result.status === 'engine-error') return { status: 'uncertain', message: 'Installation began but its durable/live outcome was not confirmed.', diagnostic: result.message };
        return { status: result.status === 'conflict' ? 'refused' : 'failed', message: 'The WAV was not installed as a bounce.', diagnostic: result.message };
      } catch (cause) {
        return { status: admitted ? 'uncertain' : 'failed', message: admitted ? 'Installation began but its outcome was not confirmed.' : 'Installation did not begin.', diagnostic: cause instanceof Error ? cause.message : String(cause) };
      }
    });
    return entry.installation;
  }

  /** An uncertain durable Redo cannot be retried as recovery or silently rerendered. */
  private async redoTrackBounce(current: AIMuseProject, next: AIMuseProject, entry: HistoryEntry, source: HistoryEntry[], target: HistoryEntry[], actor: Actor): Promise<ApplyTransactionResponse> {
    let durable = false, installed = false;
    let pins: Awaited<ReturnType<typeof pinTrackBounceRedo>> | undefined;
    try {
      if (this.uncertainTrackBounceRedos.has(entry)) throw new Error('This bounce Redo reached an uncertain durable outcome. Check Main and recovery state; no retry was attempted.');
      pins = await pinTrackBounceRedo(current, next, this.trackBounceHost());
      return await this.withProjectGraph<ApplyTransactionResponse>(async () => {
        pins!.assertCurrent();
        await this.options.audio.prepareProject(next);
        try { pins!.assertCurrent(); }
        catch (cause) { await this.options.audio.abortPreparedProject(next); throw cause; }
        const locked = this.changedLockConflict(current, next, actor);
        if (locked) { await this.options.audio.abortPreparedProject(next); source.push(entry); return locked; }
        // A rejected durable append can be uncertain; never promise a rollback after it starts.
        durable = true;
        try { await this.options.journal.appendSnapshot(next); }
        catch (cause) { await this.options.audio.abortPreparedProject(next); throw cause; }
        try { pins!.assertCurrent(); }
        catch (cause) { await this.options.audio.abortPreparedProject(next); throw cause; }
        await this.finishEditGraph(next); pins!.assertCurrent();
        this.projects.set(current.id, next); target.push(entry); installed = true;
        await this.options.trace.append({ version: 1, projectId: current.id, revision: next.revision, recordedAt: nowIso(), outcome: 'redo', actor: clone(actor), label: 'Redo ' + entry.label }).catch(() => undefined);
        this.publish(); return { status: 'committed', revision: next.revision };
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (installed) return { status: 'committed', revision: next.revision, message: 'Bounce Redo committed, but final notification failed: ' + message };
      source.push(entry);
      if (durable) this.uncertainTrackBounceRedos.add(entry);
      return { status: durable ? 'engine-error' : 'conflict', message: durable ? 'Bounce Redo may have reached durable or graph state; installation is uncertain. ' + message : message, conflict: { retryable: false } };
    } finally { await pins?.dispose(); }
  }

  /** Service-internal capture; only the distinct trusted producer returns an IPC job receipt. */
  async prepareActiveVariantRender(value: unknown, wanted: () => boolean = () => true): Promise<PreparedActiveVariantRender> {
    const source = await prepareActiveVariantRenderSource(value, {
      project: id => this.projects.get(id),
      cachedBranch: id => this.branches.get(id),
      resolveAsset: (id, assetId) => this.getAssetSource(id, assetId),
      binding: (project, record, checkpoint, baseAsset, basePath, currentAsset, currentPath) => {
        const baseBinding = branchBaseBinding(project.id, record.createdAt, checkpoint, baseAsset, basePath);
        return JSON.stringify({ baseBinding, snapshotAssetId: record.snapshotAssetId, projectRevision: record.projectRevision, currentAsset, currentPath });
      },
      comparison: captureVariantComparison,
      queue: (id, work) => this.mutateProject(id, work),
    }, wanted);
    this.variantRenderAdmissions.set(source, {});
    return source;
  }

  /** One ordinary Main asset edit for one admitted internal attempt; no proposal installation. */
  registerActiveVariantRender(source: PreparedActiveVariantRender, output: ActiveVariantRenderOutput, hooks: { cancelled(): boolean; admitted(): void }): Promise<ActiveVariantRenderRegistration> {
    const entry = this.variantRenderAdmissions.get(source);
    if (!entry) return Promise.resolve({ status: 'refused', message: 'This render admission is unavailable.' });
    if (entry.registration) return entry.registration;
    entry.registration = this.mutateProject<ActiveVariantRenderRegistration>(source.ownerProjectId, async () => {
      let admitted = false;
      try {
        source.assertCurrent(); output.assertCurrent();
        if (hooks.cancelled()) return { status: 'refused', message: 'Cancellation prevented Media registration. The managed WAV remains.' };
        const origin = source.origin(output.layout), timestamp = nowIso();
        const asset: MediaAsset = {
          ...entityBase('asset', HUMAN_ACTOR), kind: 'audition',
          name: ('Variant ' + source.subject.variant.name.slice(0, 350) + ' r' + source.subject.proposal.revision + '.wav'),
          mimeType: 'audio/wav', sha256: output.sha256, byteLength: output.byteLength, storage: 'managed-cache',
          externalPath: output.destination, sampleRate: output.layout.sampleRate, channels: output.layout.channels, durationSamples: output.layout.frames,
          source: 'render', renderOrigin: origin,
        };
        const transaction: ProjectTransaction = {
          id: createId('tx'), clientOperationId: createId('variant-render-asset'), projectId: source.ownerProjectId,
          actor: HUMAN_ACTOR, label: ('Render variant to Media: ' + source.subject.variant.name).slice(0, 500),
          createdAt: timestamp, checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }],
        };
        validateTransaction(transaction);
        const guard = (): ApplyTransactionResponse | undefined => {
          try { source.assertCurrent(); output.assertCurrent(); return undefined; }
          catch { return { status: 'conflict', message: 'The captured comparison, owner or source binding changed before Media registration.', conflict: { retryable: false } }; }
        };
        const initialConflict = guard();
        if (initialConflict) return { status: 'refused', message: 'The captured comparison changed. The managed WAV was not added.' };
        // Cancellation from this point cannot promise rollback of an admitted transaction.
        admitted = true; hooks.admitted();
        const result = await this.applyUnlocked(transaction, HUMAN_ACTOR, true, guard, true);
        const current = this.projects.get(source.ownerProjectId);
        const knownRevision = this.operationIds.get(source.ownerProjectId)?.get(transaction.clientOperationId);
        const knownAsset = current && Object.hasOwn(current.assets, asset.id) ? current.assets[asset.id] : undefined;
        const knownCommit = current?.id === source.ownerProjectId && current.createdAt === source.subject.owner.createdAt && knownRevision !== undefined && knownAsset
          && knownAsset.id === asset.id && knownAsset.sha256 === asset.sha256 && knownAsset.byteLength === asset.byteLength && JSON.stringify(knownAsset.renderOrigin) === JSON.stringify(origin);
        if (result.status === 'committed' || result.status === 'duplicate' || knownCommit) {
          if (!knownCommit) return { status: 'uncertain', message: 'The registration response did not confirm the current owning asset.' };
          this.registerAssetSource(asset.id, output.destination);
          return { status: 'committed', assetId: asset.id, resource: 'aimuse://projects/' + source.ownerProjectId + '/media/' + asset.id, warnings: result.message ? [result.message] : undefined };
        }
        if (result.status === 'engine-error') return { status: 'uncertain', message: 'Media registration began but its durable/live outcome was not confirmed.', diagnostic: result.message };
        return { status: result.status === 'conflict' ? 'refused' : 'failed', message: 'The managed WAV was not added to Media.', diagnostic: result.message };
      } catch (cause) {
        return { status: admitted ? 'uncertain' : 'failed', message: admitted ? 'Media registration began but its outcome was not confirmed.' : 'Media registration did not begin.', diagnostic: cause instanceof Error ? cause.message : String(cause) };
      }
    });
    return entry.registration;
  }

  /** Only the trusted desktop route calls this boundary; request data never selects its actor. */
  async manageHumanVariants(value: unknown): Promise<HumanVariantResponse> {
    const parsed = HumanVariantRequestSchema.safeParse(value);
    if (!parsed.success) return { kind: 'edit', result: { status: 'conflict', message: 'Invalid named-variant request.', conflict: { retryable: false } } };
    const request = parsed.data;
    try {
      const main = this.projects.get(request.expectedProject.projectId);
      assertHumanVariantProject(main, request.expectedProject);
      if (request.action === 'create') return { kind: 'created', ...await this.createBranch(main.id, request.name, HUMAN_ACTOR, request.expectedProject) };
      if (request.action === 'remove') {
        const original = humanInactiveVariantRemovalOriginal(main, request.expectedVariant.id);
        if (main.name !== request.expectedProjectName || !original || JSON.stringify(original) !== JSON.stringify(request.expectedVariant)) throw new HumanVariantObservationError('Inactive variant changed. Observe the current variant before removing it.');
        const observedState = JSON.stringify(main);
        const admissionGuard = (): ApplyTransactionResponse | undefined => {
          const current = this.projects.get(main.id);
          if (current !== main || JSON.stringify(current) !== observedState) return { status: 'conflict', message: 'Project changed. Observe the current project before retrying.', conflict: { retryable: false } };
          const currentOriginal = humanInactiveVariantRemovalOriginal(current, original.id);
          if (!currentOriginal || current.name !== request.expectedProjectName || JSON.stringify(currentOriginal) !== JSON.stringify(request.expectedVariant)) return { status: 'conflict', message: 'Inactive variant changed. Observe the current variant before removing it.', conflict: { retryable: false } };
          return undefined;
        };
        const result = await this.mutateProject('branch:' + original.id, () => this.mutateProject(main.id, () => {
          const edit: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('human-inactive-variant-remove'), projectId: main.id, actor: HUMAN_ACTOR, label: `Remove inactive variant: ${original.name}`.slice(0, 500), createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'variant.delete', variantId: original.id, expectedRevision: original.revision, expectedCreatedAt: original.createdAt, expectedStatus: original.status, retention: request.retention }] };
          return this.applyUnlocked(edit, HUMAN_ACTOR, true, admissionGuard);
        }));
        if (result.status === 'committed') this.branches.delete(original.id);
        return { kind: 'edit', result };
      }
      const variant = assertHumanVariant(main, request.expectedVariant);
      if (request.action === 'compare') {
        const comparison = await this.compareBranch(variant.id);
        const current = this.projects.get(main.id); assertHumanVariantProject(current, request.expectedProject); assertHumanVariant(current, request.expectedVariant);
        if (comparison.comparisonCapture.projectId !== main.id || comparison.comparisonCapture.projectRevision !== request.expectedProject.revision || comparison.variantId !== variant.id || comparison.comparisonCapture.variantRevision !== request.expectedVariant.revision) throw new HumanVariantObservationError('Variant changed. Observe the current variant before retrying.');
        const branch = this.branches.get(variant.id);
        if (!branch || !this.matchesVariantComparison(current, variant.id, branch, comparison.comparisonCapture)) throw new HumanVariantObservationError('Variant comparison changed. Compare the current variant again.');
        const textChanges: NonNullable<HumanVariantComparison['textChanges']> = {};
        for (const field of ['name', 'lyrics'] as const) {
          const flags = comparison.rootChanges[field];
          if (flags.branchChanged || flags.mainChanged || flags.conflict) textChanges[field] = { base: branch.base[field], main: current[field], variant: branch.current[field] };
        }
        const settingsFlags = comparison.rootChanges.settings;
        const settingsChanges = settingsFlags.branchChanged || settingsFlags.mainChanged || settingsFlags.conflict ? { base: clone(branch.base.settings), main: clone(current.settings), variant: clone(branch.current.settings) } : undefined;
        const orderChanges: NonNullable<HumanVariantComparison['orderChanges']> = {};
        for (const field of HUMAN_VARIANT_ORDER_FIELDS) {
          const flags = comparison.rootChanges[field];
          if (flags.branchChanged || flags.mainChanged || flags.conflict) orderChanges[field] = { base: buildHumanVariantOrder(branch.base, field), main: buildHumanVariantOrder(current, field), variant: buildHumanVariantOrder(branch.current, field) };
        }
        const trackChanges = buildHumanVariantTrackChanges(branch.base.tracks, current.tracks, branch.current.tracks, sameContent);
        const clipChanges = buildHumanVariantClipChanges(branch.base.clips, current.clips, branch.current.clips, sameContent);
        const takeLaneChanges = buildHumanVariantTakeLaneChanges(branch.base.takeLanes, current.takeLanes, branch.current.takeLanes, sameContent);
        const compSegmentChanges = buildHumanVariantCompSegmentChanges(branch.base.compSegments, current.compSegments, branch.current.compSegments, sameContent);
        const deviceChanges = buildHumanVariantDeviceChanges(branch.base.devices, current.devices, branch.current.devices, sameContent);
        const routingChanges = buildHumanVariantRoutingChanges(branch.base, current, branch.current, sameContent);
        const automationChanges = buildHumanVariantAutomationChanges(branch.base.automationLanes, current.automationLanes, branch.current.automationLanes, sameContent);
        const sfxChanges = buildHumanVariantSfxChanges(branch.base.sfxDeliverables, current.sfxDeliverables, branch.current.sfxDeliverables, sameContent);
        const markerChanges = buildHumanVariantMarkerChanges(branch.base.markers, current.markers, branch.current.markers, sameContent);
        const sectionChanges = buildHumanVariantSectionChanges(branch.base.sections, current.sections, branch.current.sections, sameContent);
        const timingChanges = buildHumanVariantTimingChanges(branch.base, current, branch.current, sameContent);
        return { kind: 'comparison', comparison: { ...comparison, selectiveMergeChoices: buildSelectiveVariantMergeChoices(branch.base, current, branch.current, comparison.comparisonCapture), variantTrackCreationContext: buildHumanVariantTrackCreationContext(branch.current), variantTrackRemovalContext: buildHumanVariantTrackRemovalContext(branch.current), variantClipRemovalContext: buildHumanVariantClipRemovalContext(branch.current), variantMidiClipCreationContext: buildHumanVariantMidiClipCreationContext(branch.current), variantMidiNoteCreationContext: buildHumanVariantMidiNoteCreationContext(branch.current), variantDeviceRemovalContext: buildHumanVariantDeviceRemovalContext(branch.current), variantSamplerSourceContext: buildHumanVariantSamplerSourceContext(branch.current), variantDrumSourceContext: buildHumanVariantDrumSourceContext(branch.current), variantDeviceBypassEditContext: buildHumanVariantDeviceBypassEditContext(branch.current), variantImportedSoundFontPresetEditContext: buildHumanVariantImportedSoundFontPresetEditContext(branch.current), variantSoundFontLibraryEditContext: buildHumanVariantSoundFontLibraryEditContext(branch.current), variantAutomationPointLaneCopyContext: buildHumanVariantAutomationPointLaneCopyContext(branch.current, lane => automationClipboardTarget(branch.current, lane)), variantAutomationPointGroupScaleContext: buildHumanVariantAutomationPointGroupScaleContext(branch.current), variantAutomationPointGroupDuplicationContext: buildHumanVariantAutomationPointGroupDuplicationContext(branch.current), variantAutomationPointGroupPropertyContext: buildHumanVariantAutomationPointGroupPropertyContext(branch.current), variantAutomationPointGroupMoveContext: buildHumanVariantAutomationPointGroupMoveContext(branch.current), variantAutomationPointGroupRemovalContext: buildHumanVariantAutomationPointGroupRemovalContext(branch.current), variantMidiNoteOffsetDuplicationContext: buildHumanVariantMidiNoteOffsetDuplicationContext(branch.current), variantMidiEventGroupMoveContext: buildHumanVariantMidiEventGroupMoveContext(branch.current), variantMidiEventPhraseRemovalContext: buildHumanVariantMidiEventPhraseRemovalContext(branch.current), variantMidiNoteResizeContext: buildHumanVariantMidiNoteResizeContext(branch.current), variantMidiNoteMoveContext: buildHumanVariantMidiNoteMoveContext(branch.current), variantMidiNoteVelocityShiftContext: buildHumanVariantMidiNoteVelocityShiftContext(branch.current), variantMidiNoteGroupPropertyContext: buildHumanVariantMidiNoteGroupPropertyContext(branch.current), variantMidiNotePhraseRemovalContext: buildHumanVariantMidiNotePhraseRemovalContext(branch.current), variantMidiNoteArpeggiationContext: buildHumanVariantMidiNoteArpeggiationContext(branch.current), variantMidiNoteLegatoContext: buildHumanVariantMidiNoteLegatoContext(branch.current), variantMidiNoteHumanizationContext: buildHumanVariantMidiNoteHumanizationContext(branch.current), variantMidiNoteTranspositionContext: buildHumanVariantMidiNoteTranspositionContext(branch.current), variantMidiGrooveContext: buildHumanVariantMidiGrooveContext(branch.current), variantMidiNoteQuantizationContext: buildHumanVariantMidiNoteQuantizationContext(branch.current), variantMidiEventPhraseTransformContext: buildHumanVariantMidiEventPhraseTransformContext(branch.current), variantMidiEventPhraseDuplicationContext: buildHumanVariantMidiEventPhraseDuplicationContext(branch.current), variantMidiNotePhraseDuplicationContext: buildHumanVariantMidiNotePhraseDuplicationContext(branch.current), variantAudioClipMidpointSplitContext: buildHumanVariantAudioClipMidpointSplitContext(branch.current), variantMidiClipMidpointSplitContext: buildHumanVariantMidiClipMidpointSplitContext(branch.current), variantClipTakeLaneAssignmentContext: buildHumanVariantClipTakeLaneAssignmentContext(branch.current), variantTakeLaneSelectionContext: buildHumanVariantTakeLaneSelectionContext(branch.current), variantAudioCompPlaybackContext: buildHumanVariantAudioCompPlaybackContext(branch.current), variantSendCreationContext: buildHumanVariantSendCreationContext(branch.current), variantSendEditContext: buildHumanVariantSendEditContext(branch.current), variantSfxDeliverableEditContext: buildHumanVariantSfxDeliverableEditContext(branch.current), variantSfxDeliverableLoopRangeEditContext: buildHumanVariantSfxDeliverableLoopRangeEditContext(branch.current), ...buildHumanVariantSamplerZonePointEditComparison(branch.current), variantAutomationPointEditContext: buildHumanVariantAutomationPointEditContext(branch.current), variantTakeLaneRemovalValues: Object.entries(branch.current.takeLanes).flatMap(([takeLaneId, lane]) => {
          const track = Object.hasOwn(branch.current.tracks, lane.trackId) ? branch.current.tracks[lane.trackId] : undefined;
          return lane.id === takeLaneId && track?.id === lane.trackId && (track.kind === 'audio' || track.kind === 'instrument') ? [{ takeLaneId, createdAt: lane.createdAt, revision: lane.revision, name: lane.name, trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds],
            track: { trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind },
            clipReferenceCount: Object.values(branch.current.clips).filter(clip => clip.takeLaneId === lane.id).length,
            compReferenceCount: Object.values(branch.current.compSegments).filter(segment => segment.takeLaneId === lane.id).length }] : [];
        }), variantTakeLaneCreationTracks: Object.entries(branch.current.tracks).flatMap(([trackId, track]) => track.id === trackId && (track.kind === 'audio' || track.kind === 'instrument') ? [{ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }] : []), variantTrackNames: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name })), variantTrackColors: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, color: track.color })), variantTrackGains: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, gainDb: track.gainDb })), variantTrackPans: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, pan: track.pan })), variantTrackMutes: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, mute: track.mute })), variantTrackSolos: Object.entries(branch.current.tracks).map(([trackId, track]) => ({ trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, solo: track.solo })), variantClipNames: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId })), variantClipColors: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, color: clip.color })), variantClipGains: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, gainDb: clip.gainDb })), variantClipLoops: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, loopEnabled: clip.loopEnabled })), variantClipLoopLengths: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, ...(clip.loopLengthTicks === undefined ? {} : { loopLengthTicks: clip.loopLengthTicks }) })), variantClipFadeIns: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, fadeInDurationTicks: clip.fadeIn.durationTicks })), variantClipFadeOuts: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, fadeOutDurationTicks: clip.fadeOut.durationTicks })), variantClipFadeOutCurves: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, fadeOutCurve: clip.fadeOut.curve })), variantClipReverses: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, reverse: clip.reverse }] : []), variantClipTransposes: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, transposeSemitones: clip.transposeSemitones }] : []), variantClipStretchModes: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, stretchMode: clip.stretchMode }] : []), variantClipSourceStarts: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, sourceStartSample: clip.sourceStartSample }] : []), variantClipSourceDurations: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, sourceDurationSamples: clip.sourceDurationSamples }] : []), variantClipWarpMarkers: Object.entries(branch.current.clips).flatMap(([clipId, clip]) => clip.kind === 'audio' ? [{ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, warpMarkers: clip.warpMarkers.map(marker => ({ warpMarkerId: marker.id, createdAt: marker.createdAt, revision: marker.revision, sourceSample: marker.sourceSample, projectTick: marker.projectTick })) }] : []), variantClipFadeInCurves: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, fadeInCurve: clip.fadeIn.curve })), variantClipMutes: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, muted: clip.muted })), variantClipStarts: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick })), variantClipDurations: Object.entries(branch.current.clips).map(([clipId, clip]) => ({ clipId, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, durationTicks: clip.durationTicks })), variantSections: Object.entries(branch.current.sections).map(([sectionId, section]) => ({ sectionId, createdAt: section.createdAt, revision: section.revision, name: section.name, color: section.color, startTick: section.startTick, endTick: section.endTick, ...(section.energy === undefined ? {} : { energy: section.energy }), ...(section.prompt === undefined ? {} : { prompt: section.prompt }) })), variantMarkers: Object.entries(branch.current.markers).map(([markerId, marker]) => ({ markerId, createdAt: marker.createdAt, revision: marker.revision, name: marker.name, color: marker.color, kind: marker.kind, tick: marker.tick, ...(marker.endTick === undefined ? {} : { endTick: marker.endTick }) })), variantAudioCompTakeLanes: Object.entries(branch.current.takeLanes).flatMap(([takeLaneId, lane]) => { const track = Object.hasOwn(branch.current.tracks, lane.trackId) ? branch.current.tracks[lane.trackId] : undefined; return lane.id === takeLaneId && track && track.id === lane.trackId && track.kind === 'audio' ? [{ takeLaneId, createdAt: lane.createdAt, revision: lane.revision, name: lane.name, trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds], track: { trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: 'audio' as const } }] : []; }), variantCompSegments: Object.entries(branch.current.compSegments).flatMap(([segmentId, segment]) => Object.hasOwn(branch.current.tracks, segment.trackId) && branch.current.tracks[segment.trackId].kind === 'audio' && Object.hasOwn(branch.current.takeLanes, segment.takeLaneId) && branch.current.takeLanes[segment.takeLaneId].trackId === segment.trackId ? [{ segmentId, createdAt: segment.createdAt, revision: segment.revision, trackId: segment.trackId, takeLaneId: segment.takeLaneId, startTick: segment.startTick, endTick: segment.endTick }] : []), variantTakeLaneNames: Object.entries(branch.current.takeLanes).map(([takeLaneId, lane]) => ({ takeLaneId, createdAt: lane.createdAt, revision: lane.revision, name: lane.name, trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds] })), variantSettings: clone(branch.current.settings), variantProjectName: branch.current.name, variantLyrics: branch.current.lyrics, variantTempoEvents: branch.current.tempoOrder.map(eventId => { const event = branch.current.tempoEvents[eventId]; return { eventId, createdAt: event.createdAt, revision: event.revision, tick: event.tick, bpm: event.bpm, curve: event.curve }; }), variantMeterEvents: branch.current.timeSignatureOrder.map(eventId => { const event = branch.current.timeSignatureEvents[eventId]; return { eventId, createdAt: event.createdAt, revision: event.revision, tick: event.tick, numerator: event.numerator, denominator: event.denominator }; }), textChanges, ...(settingsChanges ? { settingsChanges } : {}), ...(Object.keys(orderChanges).length ? { orderChanges } : {}), ...(trackChanges.length ? { trackChanges } : {}), ...(clipChanges.length ? { clipChanges } : {}), ...(takeLaneChanges.length ? { takeLaneChanges } : {}), ...(compSegmentChanges.length ? { compSegmentChanges } : {}), ...(deviceChanges.length ? { deviceChanges } : {}), ...(routingChanges.length ? { routingChanges } : {}), ...(automationChanges.length ? { automationChanges } : {}), ...(sfxChanges.length ? { sfxChanges } : {}), ...(markerChanges.length ? { markerChanges } : {}), ...(sectionChanges.length ? { sectionChanges } : {}), ...(timingChanges.length ? { timingChanges } : {}) } };
      }
      if (isFramePropertyAction(request.action)) return await this.editHumanVariantFrameProperty(request as FramePropertyRequest, main, variant);
      if (isSfxDeliverableEditAction(request.action)) return await this.editHumanVariantSfxDeliverable(request as SfxDeliverableEditRequest, main, variant);
      if (isSamplerZonePropertyEditAction(request.action)) return await this.editHumanVariantSamplerZoneProperty(request as SamplerZonePropertyEditRequest, main, variant);
      if (isDrumPadPropertyEditAction(request.action)) return await this.editHumanVariantDrumPadProperty(request as DrumPadPropertyEditRequest, main, variant);
      if (isDrumLayerPropertyEditAction(request.action)) return await this.editHumanVariantDrumLayerProperty(request as DrumLayerPropertyEditRequest, main, variant);
      if (isMidiNoteGroupEditAction(request.action)) return await this.editHumanVariantMidiNoteGroup(request as MidiNoteGroupEditRequest, main, variant);
      if (isMidiEventGroupEditAction(request.action)) return await this.editHumanVariantMidiEventGroup(request as MidiEventGroupEditRequest, main, variant);
      if (request.action === 'edit-take-lane-name') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the take lane name.', branch => {
          const expected = request.expectedTakeLane;
          const lane = branch && Object.prototype.hasOwnProperty.call(branch.current.takeLanes, expected.takeLaneId) ? branch.current.takeLanes[expected.takeLaneId] : undefined;
          if (!lane || lane.id !== expected.takeLaneId || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision) throw new HumanVariantObservationError('Variant take lane changed. Compare the current variant before editing its name.');
          const track = Object.prototype.hasOwnProperty.call(branch!.current.tracks, lane.trackId) ? branch!.current.tracks[lane.trackId] : undefined;
          if (!track || track.id !== lane.trackId || !['audio', 'instrument'].includes(track.kind)) throw new HumanVariantObservationError('Variant take lane track changed or is unsupported. Compare again before editing its name.');
          return { ...editHeader(main.id, 'human-variant-take-lane-name', 'Edit variant take lane name: ' + variant.name), operations: [{ kind: 'take-lane.update', laneId: lane.id, changes: { name: request.name }, expectedRevision: expected.revision, expectedTrackId: lane.trackId, expectedCreatedAt: expected.createdAt }] };
        });
      }
      if (request.action === 'edit-take-lane-active') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the take lane active state.', branch => {
          const expected = request.expectedTakeLane;
          const lane = branch && Object.prototype.hasOwnProperty.call(branch.current.takeLanes, expected.takeLaneId) ? branch.current.takeLanes[expected.takeLaneId] : undefined;
          if (!lane || lane.id !== expected.takeLaneId || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision) throw new HumanVariantObservationError('Variant take lane changed. Compare the current variant before editing its active state.');
          const track = Object.prototype.hasOwnProperty.call(branch!.current.tracks, lane.trackId) ? branch!.current.tracks[lane.trackId] : undefined;
          if (!track || track.id !== lane.trackId || !['audio', 'instrument'].includes(track.kind)) throw new HumanVariantObservationError('Variant take lane track changed or is unsupported. Compare again before editing its active state.');
          return { ...editHeader(main.id, 'human-variant-take-lane-active', 'Edit variant take lane active state: ' + variant.name), operations: [{ kind: 'take-lane.update', laneId: lane.id, changes: { active: request.active }, expectedRevision: expected.revision, expectedTrackId: lane.trackId, expectedCreatedAt: expected.createdAt }] };
        });
      }
      if (request.action === 'delete-clip') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a clip.', branch => {
          const context = branch && buildHumanVariantClipRemovalContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedClipRemoval)) throw new HumanVariantObservationError('Variant clip originals, track membership or take-lane references changed. Compare again before removing this clip.');
          const clip = context.clips.find(original => original.clipId === expected.clipId);
          if (!clip || clip.createdAt !== expected.createdAt || clip.revision !== expected.revision || !isHumanVariantClipRemovalEligible(context, clip)) throw new HumanVariantObservationError('Choose one audio or MIDI clip on an ordinary track with exact membership and no take-lane links.');
          return { ...editHeader(main.id, 'human-variant-clip-remove', 'Remove variant clip: ' + variant.name), operations: [{ kind: 'clip.delete', clipId: clip.clipId, expectedRevision: clip.revision }] };
        });
      }
      if (request.action === 'delete-track') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a track.', branch => {
          const context = branch && buildHumanVariantTrackRemovalContext(branch.current), expected = request.expectedTrack;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackRemoval)) throw new HumanVariantObservationError('Variant track originals or references changed. Compare again before removing the track.');
          const track = context.tracks.find(original => original.trackId === expected.trackId);
          if (!track || track.createdAt !== expected.createdAt || track.revision !== expected.revision || (track.kind !== 'audio' && track.kind !== 'instrument') || !track.empty || !track.unreferenced) throw new HumanVariantObservationError('Choose an empty top-level audio or instrument track without content or references.');
          return { ...editHeader(main.id, 'human-variant-track-remove', 'Remove empty variant track: ' + variant.name), operations: [{ kind: 'track.delete', trackId: track.trackId, expectedRevision: track.revision, cascade: false }] };
        });
      }
      if (request.action === 'delete-midi-pitch-bend') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a MIDI pitch bend.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiPitchBendRemoval)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before removing this pitch bend.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), pitchBend = clip?.pitchBends.find(original => original.id === request.expectedPitchBend.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !pitchBend || JSON.stringify(pitchBend) !== JSON.stringify(request.expectedPitchBend)) throw new HumanVariantObservationError('Choose one captured original MIDI pitch bend on an instrument or MIDI owner.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-pitch-bend-delete', 'Remove variant MIDI pitch bend: ' + variant.name),
            operations: [{ kind: 'midi.pitch-bend.delete', clipId: clip.original.clipId, eventId: pitchBend.id, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'delete-midi-control') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a MIDI controller.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiControlRemoval)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before removing this controller.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), control = clip?.controls.find(original => original.id === request.expectedControl.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !control || JSON.stringify(control) !== JSON.stringify(request.expectedControl)) throw new HumanVariantObservationError('Choose one captured original MIDI controller on an instrument or MIDI owner.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-control-delete', 'Remove variant MIDI controller: ' + variant.name),
            operations: [{ kind: 'midi.control.delete', clipId: clip.original.clipId, eventId: control.id, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'delete-midi-note') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a MIDI note.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiNoteRemoval)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before removing this note.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), note = clip?.notes.find(original => original.id === request.expectedNote.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !note || JSON.stringify(note) !== JSON.stringify(request.expectedNote)) throw new HumanVariantObservationError('Choose one captured original MIDI note on an instrument or MIDI owner.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-note-delete', 'Remove variant MIDI note: ' + variant.name),
            operations: [{ kind: 'midi.note.delete', clipId: clip.original.clipId, noteId: note.id, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }

      if (request.action === 'move-device-owner') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before moving a recorded device to another owner.', branch => {
          const context = branch && buildHumanVariantDeviceRemovalContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceOwnerMove)) throw new HumanVariantObservationError('Variant recorded devices, owners, automation or sidechains changed. Compare again before moving this device.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), source = device && context.tracks.find(owner => owner.id === device.trackId), destination = context.tracks.find(owner => owner.id === request.expectedDestinationOwner.id);
          if (!device || !source || !destination || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(source) !== JSON.stringify(request.expectedSourceOwner) || JSON.stringify(destination) !== JSON.stringify(request.expectedDestinationOwner) || !isHumanVariantDeviceOwnerMoveEligible(context, device, destination)) throw new HumanVariantObservationError('Choose one captured recorded device and a different captured audio, instrument, aux or master destination owner.');
          if (!isHumanVariantDeviceOwnerMoveIndexValid(context, device, destination, request.index)) throw new HumanVariantObservationError('Choose a final position within this captured destination device chain.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-device-owner-move', 'Move variant recorded device to another owner: ' + variant.name),
            operations: [{ kind: 'device.move', deviceId: device.id, trackId: destination.id, index: request.index, expectedRevision: device.revision, expectedDestinationOrder: [...destination.deviceIds] }] };
          return edit;
        });
      }
      if (request.action === 'add-builtin-device') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding a built-in device.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceCreation)) throw new HumanVariantObservationError('Variant recorded devices or owners changed. Compare again before adding a built-in device.');
          const owner = context.tracks.find(original => original.id === request.expectedOwner.id);
          if (!owner || JSON.stringify(owner) !== JSON.stringify(request.expectedOwner) || !isHumanVariantBuiltinDeviceCreationEligible(context, owner)) throw new HumanVariantObservationError('Choose one captured audio, instrument, aux or master owner before adding a built-in device.');
          if (!isHumanVariantBuiltinDeviceCreationValueValid(context, owner, request.builtinKind)) throw new HumanVariantObservationError('This instrument insertion exceeds the canonical transaction limit. Compare and reduce the active instrument count before adding it.');
          const timestamp = nowIso(), device = { id: createId('device'), revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, trackId: owner.id, ...builtinDeviceDefaults(request.builtinKind) };
          const operations: ProjectOperation[] = humanVariantBuiltinInstrumentBypassOriginals(context, owner, request.builtinKind).map(original => ({ kind: 'device.update', deviceId: original.id, changes: { bypassed: true }, expectedRevision: original.revision }));
          operations.push({ kind: 'device.add', device, expectedDestinationOrder: [...owner.deviceIds], ...(isBuiltinInstrumentKind(request.builtinKind) ? { index: 0 } : {}) });
          return { ...editHeader(main.id, 'human-variant-builtin-device-creation', 'Add variant built-in device: ' + device.name, timestamp), operations };
        });
      }
      if (request.action === 'delete-device') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a recorded device.', branch => {
          const context = branch && buildHumanVariantDeviceRemovalContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceRemoval)) throw new HumanVariantObservationError('Variant recorded device, owners, automation or sidechains changed. Compare again before removal.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id);
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured recorded device on its declared owner before removal.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-device-removal', 'Remove variant recorded device: ' + variant.name),
            operations: [{ kind: 'device.delete', deviceId: device.id, expectedRevision: device.revision }] };
          return edit;
        });
      }
      if (request.action === 'move-device-chain') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before reordering a recorded device.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceChainMove)) throw new HumanVariantObservationError('Variant recorded device content or owner chain changed. Compare again before reordering this device.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), owner = device && context.tracks.find(track => track.id === device.trackId);
          if (!device || !owner || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantDeviceChainMoveEligible(context, device)) throw new HumanVariantObservationError('Choose one captured recorded device with another member in its declared owner chain.');
          if (!isHumanVariantDeviceChainMoveIndexValid(context, device, request.index)) throw new HumanVariantObservationError('Choose a final position within this captured owner device chain.');
          if (owner.deviceIds.indexOf(device.id) === request.index) throw new HumanVariantObservationError('Change the recorded device chain position before submitting this move.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-device-chain-move', 'Reorder variant recorded device chain: ' + variant.name),
            operations: [{ kind: 'device.move', deviceId: device.id, trackId: device.trackId, index: request.index, expectedRevision: device.revision, expectedDestinationOrder: [...owner.deviceIds] }] };
          return edit;
        });
      }

      if (request.action === 'delete-sfx-deliverable') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before deleting the recorded SFX deliverable.', branch => {
          const context = branch && buildHumanVariantSfxDeliverableEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSfxDeliverableEdit)) throw new HumanVariantObservationError('Variant complete SFX deliverable originals changed. Compare again before deleting a deliverable.');
          const deliverable = context.deliverables.find(original => original.id === request.expectedDeliverable.id);
          if (!deliverable || JSON.stringify(deliverable) !== JSON.stringify(request.expectedDeliverable)) throw new HumanVariantObservationError('Choose one captured original SFX deliverable.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sfx-deliverable-removal', 'Delete variant recorded SFX deliverable: ' + variant.name),
            operations: [{ kind: 'sfx-deliverable.delete', deliverableId: deliverable.id, expectedRevision: deliverable.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-sfx-deliverable') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before adding a recorded SFX deliverable.', branch => {
          const context = branch && buildHumanVariantSfxDeliverableEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSfxDeliverableEdit)) throw new HumanVariantObservationError('Variant complete SFX deliverable originals changed. Compare again before adding a deliverable.');
          const defaults = buildHumanVariantSfxDeliverableCreationDefaults(context);
          if (!defaults) throw new HumanVariantObservationError('The captured SFX deliverable context has no capacity for a new deliverable.');
          const deliverable = { ...entityBase('sfx-deliverable', HUMAN_ACTOR), ...defaults, ...request.value };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sfx-deliverable-add', 'Add variant SFX deliverable: ' + variant.name),
            operations: [{ kind: 'sfx-deliverable.add', deliverable }] };
          return edit;
        });
      }
      if (request.action === 'edit-sfx-deliverable-custom-loop-range') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the Custom loop range of the recorded SFX deliverable.', branch => {
          const context = branch && buildHumanVariantSfxDeliverableLoopRangeEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSfxDeliverableLoopRangeEdit)) throw new HumanVariantObservationError('Variant complete SFX deliverable originals changed. Compare again before changing the Custom loop range of a deliverable.');
          const deliverable = context.deliverables.find(original => original.id === request.expectedDeliverable.id);
          if (!deliverable || JSON.stringify(deliverable) !== JSON.stringify(request.expectedDeliverable)) throw new HumanVariantObservationError('Choose one captured original SFX deliverable.');
          const hasStart = deliverable.loopStartSample !== undefined, hasEnd = deliverable.loopEndSample !== undefined;
          if (hasStart !== hasEnd || (hasStart && (!Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample! >= deliverable.loopEndSample!))) throw new HumanVariantObservationError('The recorded SFX deliverable needs absent or complete safe custom loop bounds.');
          if (request.customLoopRange === (hasStart && hasEnd)) throw new HumanVariantObservationError('Change the recorded SFX deliverable Custom loop range before submitting this edit.');
          const frameRange = context.frameRanges.find(range => range.deliverableId === deliverable.id);
          if (request.customLoopRange && (!frameRange || frameRange.initializationFrameCount === null)) throw new HumanVariantObservationError('A positive safe observed frame range is required to initialize custom loop bounds.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sfx-deliverable-custom-loop-range', 'Set variant SFX deliverable Custom loop range: ' + variant.name),
            operations: [{ kind: 'sfx-deliverable.update', deliverableId: deliverable.id, changes: request.customLoopRange ? { loopStartSample: 0, loopEndSample: frameRange!.initializationFrameCount! } : { loopStartSample: undefined, loopEndSample: undefined }, expectedRevision: deliverable.revision }] };
          return edit;
        });
      }




      if (request.action === 'edit-midi-note-group-property') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before editing recorded MIDI note properties.', branch => {
          const context = branch && buildHumanVariantMidiNoteGroupPropertyContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiNoteGroupProperty)) throw new HumanVariantObservationError('Variant complete MIDI note group property originals changed. Compare again before editing.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          if (!track || !clip || clip.kind !== 'midi' || !isHumanVariantMidiNoteGroupPropertyEligible(context, request.expectedTrack, request.expectedClip, request.noteIds)) throw new HumanVariantObservationError('Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.');
          let preview: ReturnType<typeof humanVariantMidiNoteGroupPropertyPreview>;
          try { preview = humanVariantMidiNoteGroupPropertyPreview(clip, request.noteIds, request.primaryNoteId, request.change); }
          catch { throw new HumanVariantObservationError('Choose complete recorded source notes with safe original timing, order and clip revision steps.'); }
          if (!preview.changedCount) throw new HumanVariantObservationError('Choose a property value that changes selected MIDI notes before saving.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-note-group-property', 'Edit variant MIDI note group: ' + variant.name),
            operations: preview.canonicalUpdates.map((row, index) => ({ kind: 'midi.note.update', clipId: clip.id, noteId: row.sourceNoteId, changes: row.changes, expectedRevision: clip.revision + index })) };
          return edit;
        });
      }



      if (request.action === 'groove-midi-notes') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before applying Groove.', branch => {
          const current = this.projects.get(main.id), context = branch && buildHumanVariantMidiGrooveContext(branch.current);
          if (!branch || !current || !context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiGroove) || !this.matchesVariantComparison(current, variant.id, branch, request.expectedComparison)) throw new HumanVariantObservationError('Variant complete Groove source originals or comparison changed. Compare again.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          const scope = request.scope === 'selected' ? { scope: request.scope, noteIds: request.noteIds! } : { scope: request.scope };
          if (!track || !clip || clip.kind !== 'midi' || !isHumanVariantMidiGrooveEligible(context, request.expectedTrack, request.expectedClip, scope)) throw new HumanVariantObservationError('Choose one complete compatible recorded MIDI clip and explicit selected/all scope.');
          let preview: ReturnType<typeof humanVariantMidiGroovePreview>;
          try { preview = humanVariantMidiGroovePreview(clip, { ...scope, gridTicks: request.gridTicks, grooveOffsetsTicks: request.grooveOffsetsTicks, strength: request.strength }); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Author safe complete Groove settings and source timing.'); }
          if (!preview.changedCount) throw new HumanVariantObservationError('Groove leaves every captured note start unchanged. No proposal was saved.');
          const currentVariant = current.variants[variant.id];
          if (!currentVariant || [current.revision, currentVariant.revision, branch.current.revision].some(revision => !Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(revision + 1))) throw new HumanVariantObservationError('The complete Groove branch, Main project or variant revision budget is unavailable.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-groove', 'Groove variant MIDI notes: ' + currentVariant.name),
            operations: [{ kind: 'midi.semantic', action: 'groove', clipId: clip.id, expectedRevision: clip.revision, ...scope, gridTicks: request.gridTicks, grooveOffsetsTicks: [...request.grooveOffsetsTicks], strength: request.strength }] };
          return edit;
        });
      }


      if (request.action === 'duplicate-midi-note-phrase') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before duplicating recorded MIDI notes.', branch => {
          const context = branch && buildHumanVariantMidiNotePhraseDuplicationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiNotePhraseDuplication)) throw new HumanVariantObservationError('Variant complete MIDI note phrase source originals changed. Compare again before duplicating.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          if (!track || !clip || clip.kind !== 'midi' || !isHumanVariantMidiNotePhraseDuplicationEligible(context, request.expectedTrack, request.expectedClip, request.noteIds)
            || !isHumanVariantMidiNotePhraseDuplicationDestinationValid(clip, request.noteIds, request.destinationTick)) throw new HumanVariantObservationError('Choose one complete compatible MIDI clip, one to 512 unique recorded notes and a safe whole destination tick.');
          const timestamp = nowIso(), sourceStart = Math.min(...request.noteIds.map(id => clip.notes[id].startTick));
          const operations: ProjectTransaction['operations'] = request.noteIds.map((noteId, index) => ({ kind: 'midi.note.add', clipId: clip.id, expectedRevision: clip.revision + index,
            note: { ...musicalNoteValues(clip.notes[noteId]), id: createId('note'), startTick: request.destinationTick + (clip.notes[noteId].startTick - sourceStart),
              revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id } }));
          return { ...editHeader(main.id, 'human-variant-midi-note-phrase-duplication', 'Duplicate variant MIDI note phrase: ' + variant.name, timestamp), operations };
        });
      }
      if (request.action === 'split-audio-clip-midpoint') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before splitting a recorded audio clip at its midpoint.', branch => {
          const context = branch && buildHumanVariantAudioClipMidpointSplitContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAudioClipMidpointSplit)) throw new HumanVariantObservationError('Variant complete track, clip, lane, comp, asset, settings and tempo originals changed. Compare again before splitting an audio clip.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          if (!track || !clip || clip.kind !== 'audio' || !isHumanVariantAudioClipMidpointSplitEligible(context, request.expectedTrack, request.expectedClip)) throw new HumanVariantObservationError('Choose one full compatible unlooped audio clip with valid memberships, safe midpoint and fades, valid WAV source/sample bounds and a valid automatic right name.');
          const timestamp = nowIso(), tick = clip.startTick + Math.floor(clip.durationTicks / 2), rightClip = { ...structuredClone(clip), id: createId('clip'), name: clip.name + ' (right)', revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id };
          return { ...editHeader(main.id, 'human-variant-audio-midpoint-split', 'Split variant audio clip at midpoint: ' + variant.name, timestamp), operations: [{ kind: 'clip.split', clipId: clip.id, tick, rightClip, preserveSource: true, expectedRevision: clip.revision }] };
        });
      }
      if (request.action === 'split-midi-clip-midpoint') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before splitting a recorded MIDI clip at its midpoint.', branch => {
          const context = branch && buildHumanVariantMidiClipMidpointSplitContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiClipMidpointSplit)) throw new HumanVariantObservationError('Variant complete track, clip, lane and comp originals changed. Compare again before splitting a MIDI clip.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          if (!track || !clip || clip.kind !== 'midi' || !isHumanVariantMidiClipMidpointSplitEligible(context, request.expectedTrack, request.expectedClip)) throw new HumanVariantObservationError('Choose one full compatible unlooped MIDI clip with valid memberships, safe midpoint and fades, ordered notes/controllers and a valid automatic right name.');
          const timestamp = nowIso(), tick = clip.startTick + Math.floor(clip.durationTicks / 2), rightClip = { ...structuredClone(clip), id: createId('clip'), name: clip.name + ' (right)', revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id };
          return { ...editHeader(main.id, 'human-variant-midi-midpoint-split', 'Split variant MIDI clip at midpoint: ' + variant.name, timestamp), operations: [{ kind: 'clip.split', clipId: clip.id, tick, rightClip, preserveMidiState: true, expectedRevision: clip.revision }] };
        });
      }
      if (request.action === 'assign-clip-take-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before assigning a recorded clip to a take lane or unlaned.', branch => {
          const context = branch && buildHumanVariantClipTakeLaneAssignmentContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedClipTakeLaneAssignment)) throw new HumanVariantObservationError('Variant complete track, clip, lane and comp originals changed. Compare again before assigning a clip take.');
          const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
          if (!track || !clip || !isHumanVariantClipTakeLaneAssignmentEligible(context, request.expectedTrack, request.expectedClip, request.expectedTakeLane)) throw new HumanVariantObservationError('Choose a complete original audio or instrument track, compatible full clip and changed full recorded lane or explicit unlaned.');
          const operation = clipTakeLaneAssignment(captureClipTakeLane(branch.current, clip.id), request.expectedTakeLane?.id ?? null);
          return { ...editHeader(main.id, 'human-variant-clip-take-assign', 'Assign variant clip take: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'select-take-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before selecting a recorded active take or None.', branch => {
          const context = branch && buildHumanVariantTakeLaneSelectionContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTakeLaneSelection)) throw new HumanVariantObservationError('Variant complete track, clip, lane and comp originals changed. Compare again before selecting an active take.');
          const track = context.tracks[request.expectedTrack.id];
          if (!track || !isHumanVariantTakeLaneSelectionEligible(context, request.expectedTrack, request.expectedTakeLane)) throw new HumanVariantObservationError('Choose a complete original audio or instrument track and a changed full recorded lane or explicit None.');
          const operation = takeLaneSelection(captureTakeLaneSelection(branch.current, track.id), request.expectedTakeLane?.id ?? null);
          return { ...editHeader(main.id, 'human-variant-take-lane-select', 'Select variant active take: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'edit-audio-comp-playback') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before choosing audio comp playback mode.', branch => {
          const context = branch && buildHumanVariantAudioCompPlaybackContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAudioCompPlayback)) throw new HumanVariantObservationError('Variant complete track, clip, lane and comp originals changed. Compare again before choosing audio comp playback mode.');
          const track = context.tracks[request.expectedTrack.id];
          if (!track || !isHumanVariantAudioCompPlaybackEditEligible(context, request.expectedTrack, request.compPlaybackEnabled)) throw new HumanVariantObservationError('Choose a complete original audio track and a different valid Comp or Legacy playback mode.');
          const expectedAudioComp = captureAudioCompPlayback(branch.current, track.id);
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-audio-comp-playback', 'Set variant audio comp playback: ' + variant.name),
            operations: [{ kind: 'track.update', trackId: track.id, changes: { compPlaybackEnabled: request.compPlaybackEnabled }, expectedRevision: track.revision, expectedAudioComp }] };
          return edit;
        });
      }
      if (request.action === 'move-track-sibling') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before moving a track within its sibling order.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackSiblingEdit)) throw new HumanVariantObservationError('Variant complete hierarchy and routing originals changed. Compare again before moving the track within its siblings.');
          const track = context.tracks[request.expectedTrack.id];
          if (!track || !isHumanVariantTrackSiblingEditEligible(context, request.expectedTrack, request.direction)) throw new HumanVariantObservationError('Choose a complete original track and an available Earlier or Later position within its captured siblings.');
          const siblings = track.parentId ? context.tracks[track.parentId].childTrackIds : context.trackOrder, index = siblings.indexOf(track.id) + (request.direction === 'earlier' ? -1 : 1);
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-track-sibling', 'Move variant track sibling: ' + variant.name),
            operations: [{ kind: 'track.move', trackId: track.id, parentId: track.parentId, index, expectedRevision: track.revision, expectedDestinationOrder: [...siblings] }] };
          return edit;
        });
      }
      if (request.action === 'move-track-parent') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before moving a track to another parent.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackParentEdit)) throw new HumanVariantObservationError('Variant complete hierarchy and routing originals changed. Compare again before moving the track.');
          const track = context.tracks[request.expectedTrack.id], parent = request.expectedParent;
          if (!track || !isHumanVariantTrackParentEditEligible(context, request.expectedTrack, parent)) throw new HumanVariantObservationError('Choose a complete original non-Master track and another full folder outside its subtree, or explicit Top level.');
          const destination = parent ? context.tracks[parent.id].childTrackIds : context.trackOrder;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-track-parent', 'Move variant track parent: ' + variant.name),
            operations: [{ kind: 'track.move', trackId: track.id, parentId: parent?.id, index: destination.length, expectedRevision: track.revision, expectedDestinationOrder: [...destination] }] };
          return edit;
        });
      }
      if (request.action === 'edit-track-armed') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the saved track arm state.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackArmedEdit)) throw new HumanVariantObservationError('Variant complete track and routing originals changed. Compare again before changing the saved arm state.');
          const track = context.tracks[request.expectedTrack.id];
          if (!track || !isHumanVariantTrackArmedEditEligible(context, request.expectedTrack)) throw new HumanVariantObservationError('Choose one complete original recorded non-Master track.');
          if (request.armed === track.armed) throw new HumanVariantObservationError('Change the recorded track arm state before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-track-armed', 'Set variant track arm state: ' + variant.name),
            operations: [{ kind: 'track.update', trackId: track.id, changes: { armed: request.armed }, expectedRevision: track.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-track-collapsed') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the saved track collapse state.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackCollapsedEdit)) throw new HumanVariantObservationError('Variant complete track and routing originals changed. Compare again before changing the saved collapse state.');
          const track = context.tracks[request.expectedTrack.id];
          if (!track || !isHumanVariantTrackCollapsedEditEligible(context, request.expectedTrack)) throw new HumanVariantObservationError('Choose one complete original recorded track.');
          if (request.collapsed === track.collapsed) throw new HumanVariantObservationError('Change the recorded track collapse state before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-track-collapsed', 'Set variant track collapse state: ' + variant.name),
            operations: [{ kind: 'track.update', trackId: track.id, changes: { collapsed: request.collapsed }, expectedRevision: track.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-track-output') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before routing a track output.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackOutputEdit)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before routing a track output.');
          const source = context.tracks[request.expectedSource.id], destination = context.tracks[request.expectedDestination.id];
          if (!source || !destination || !isHumanVariantTrackOutputEditEligible(context, request.expectedSource, request.expectedDestination)) throw new HumanVariantObservationError('Choose a captured non-master track and a different valid original aux or Master output without send, output or detector feedback.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-track-output', 'Route variant track: ' + variant.name),
            operations: [{ kind: 'track.update', trackId: source.id, changes: { routing: { ...source.routing, outputTrackId: destination.id } }, expectedRevision: source.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-sidechain') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before adding a Compressor key.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSidechainCreation)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before adding a Compressor key.');
          const device = context.devices[request.expectedDevice.id], source = context.tracks[request.expectedSource.id];
          if (!device || !source || !isHumanVariantSidechainCreationEligible(context, request.expectedDevice, request.expectedSource)) throw new HumanVariantObservationError('Choose a captured owned Compressor with no bus 0 or enabled key, and a valid recorded non-master source without output, send or detector feedback.');
          const route = { ...entityBase('sidechain', HUMAN_ACTOR), sourceTrackId: source.id, destinationDeviceId: device.id, busIndex: 0, enabled: true };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sidechain-creation', 'Add variant Compressor key: ' + variant.name),
            operations: [{ kind: 'sidechain.upsert', route, expectedDeviceRevision: device.revision, expectedSourceTrackRevision: source.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-sidechain-source') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing a Compressor key source.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSidechainSourceEdit)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before changing a Compressor key source.');
          const route = context.sidechains[request.expectedRoute.id], source = context.tracks[request.expectedSource.id];
          if (!route || !source || !isHumanVariantSidechainSourceEditEligible(context, request.expectedRoute, request.expectedSource)) throw new HumanVariantObservationError('Choose one original bus 0 Compressor key and a different recorded non-master source without output, send or detector feedback.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sidechain-source', 'Set variant Compressor key source: ' + variant.name),
            operations: [{ kind: 'sidechain.upsert', route: { ...route, sourceTrackId: source.id }, expectedRevision: route.revision, expectedDeviceRevision: context.devices[route.destinationDeviceId].revision, expectedSourceTrackRevision: source.revision }] };
          return edit;
        });
      }
      if (request.action === 'delete-sidechain') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before removing a Compressor key.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSidechainRemoval)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before removing a Compressor key.');
          const route = context.sidechains[request.expectedRoute.id];
          if (!route || !isHumanVariantSidechainEnabledEditEligible(context, request.expectedRoute)) throw new HumanVariantObservationError('Choose one captured original route to an owned built-in Compressor.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sidechain-removal', 'Remove variant Compressor key: ' + variant.name),
            operations: [{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: route.revision, expectedDeviceRevision: context.devices[route.destinationDeviceId].revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-sidechain-enabled') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing a Compressor key enabled state.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSidechainEnabledEdit)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before changing a Compressor key.');
          const route = context.sidechains[request.expectedRoute.id];
          if (!route || !isHumanVariantSidechainEnabledEditEligible(context, request.expectedRoute)) throw new HumanVariantObservationError('Choose one captured original route to an owned built-in Compressor.');
          if (route.enabled === request.enabled) throw new HumanVariantObservationError('Change the recorded Compressor key enabled state before submitting this edit.');
          if (request.enabled && !canEnableHumanVariantSidechain(context, route)) throw new HumanVariantObservationError('This recorded Compressor key cannot be enabled. It requires bus 0, a non-master audio-producing source, no other enabled key for this insert, and no output, send or detector feedback path.');
          const device = context.devices[route.destinationDeviceId];
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sidechain-enabled', 'Set variant Compressor key enabled state: ' + variant.name),
            operations: [{ kind: 'sidechain.upsert', route: { ...route, enabled: request.enabled }, expectedRevision: route.revision, expectedDeviceRevision: device.revision,
              ...(request.enabled ? { expectedSourceTrackRevision: context.tracks[route.sourceTrackId].revision } : {}) }] };
          return edit;
        });
      }
      if (request.action === 'add-return-send') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before creating a return and send.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedReturnSendCreation)) throw new HumanVariantObservationError('Variant complete routing originals changed. Compare again before creating a return and send.');
          const source = context.tracks[request.expectedSource.id], defaults = buildHumanVariantReturnSendCreationDefaults(context);
          if (!source || !defaults || !isHumanVariantReturnSendCreationEligible(context, request.expectedSource)) throw new HumanVariantObservationError('Choose one original audio-producing non-master source and capture the current Master and complete root order.');
          const track = createTrack('aux', defaults.name, defaults.color, HUMAN_ACTOR); track.routing.outputTrackId = defaults.master.id;
          const send = { ...entityBase('send', HUMAN_ACTOR), sourceTrackId: source.id, destinationTrackId: track.id, gainDb: -12, preFader: false, enabled: true };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-return-send', 'Create variant return and send: ' + variant.name),
            operations: [{ kind: 'track.add', track, expectedDestinationOrder: [...context.trackOrder] }, { kind: 'send.upsert', send }] };
          return edit;
        });
      }
      if (request.action === 'edit-send-destination') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing a send destination.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSendDestinationEdit)) throw new HumanVariantObservationError('Variant routing originals changed. Compare again before changing a send destination.');
          const send = context.sends[request.expectedSend.id], destination = context.tracks[request.expectedDestination.id];
          if (!send || !destination || !isHumanVariantSendDestinationEditEligible(context, request.expectedSend, request.expectedDestination)) throw new HumanVariantObservationError('Choose one original recorded send and a different valid aux destination without output, send or detector feedback.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-send-destination', 'Set variant send destination: ' + variant.name),
            operations: [{ kind: 'send.upsert', send: { ...send, destinationTrackId: destination.id }, expectedRevision: send.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-send') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before adding a send.', branch => {
          const context = branch && buildHumanVariantSendCreationContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSendCreation)) throw new HumanVariantObservationError('Variant routing originals changed. Compare again before adding a send.');
          const source = context.tracks[request.expectedSource.id], destination = context.tracks[request.expectedDestination.id];
          if (!source || !destination || !isHumanVariantSendCreationEligible(context, request.expectedSource, request.expectedDestination)) throw new HumanVariantObservationError('Choose original send endpoints with an unused aux destination and no output, send or detector feedback path.');
          const send = { ...entityBase('send', HUMAN_ACTOR), sourceTrackId: source.id, destinationTrackId: destination.id, gainDb: -12, preFader: false, enabled: true };
          return { ...editHeader(main.id, 'human-variant-add-send', 'Add variant send: ' + variant.name), operations: [{ kind: 'send.upsert', send }] };
        });
      }
      if (request.action === 'delete-send') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before removing the recorded send.', branch => {
          const context = branch && buildHumanVariantSendEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSendEdit)) throw new HumanVariantObservationError('Variant complete send originals changed. Compare again before removing a send.');
          const send = context.sends.find(original => original.id === request.expectedSend.id);
          if (!send || JSON.stringify(send) !== JSON.stringify(request.expectedSend)) throw new HumanVariantObservationError('Choose one captured original send.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-send-removal', 'Remove variant send: ' + variant.name),
            operations: [{ kind: 'send.delete', sendId: send.id, expectedRevision: send.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-send-enabled') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the enabled state of the recorded send.', branch => {
          const context = branch && buildHumanVariantSendEditContext(branch.current);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedSendEdit)) throw new HumanVariantObservationError('Variant complete send originals changed. Compare again before changing the enabled state of a send.');
          const send = context.sends.find(original => original.id === request.expectedSend.id);
          if (!send || JSON.stringify(send) !== JSON.stringify(request.expectedSend)) throw new HumanVariantObservationError('Choose one captured original send.');
          if (send.enabled === request.enabled) throw new HumanVariantObservationError('Change the recorded send enabled state before submitting this edit.');
          if (request.enabled && !canEnableHumanVariantSend(branch.current, send)) throw new HumanVariantObservationError('This recorded send cannot be enabled. It requires a non-master audio-producing source, an aux destination, and no output, send or detector feedback path.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-send-enabled', 'Set variant send enabled state: ' + variant.name),
            operations: [{ kind: 'send.upsert', send: { ...send, enabled: request.enabled }, expectedRevision: send.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-send-pre-fader') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the pre-fader setting of the recorded send.', branch => {
          const context = branch && buildHumanVariantSendEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSendEdit)) throw new HumanVariantObservationError('Variant complete send originals changed. Compare again before changing the pre-fader setting of a send.');
          const send = context.sends.find(original => original.id === request.expectedSend.id);
          if (!send || JSON.stringify(send) !== JSON.stringify(request.expectedSend)) throw new HumanVariantObservationError('Choose one captured original send.');
          if (send.preFader === request.preFader) throw new HumanVariantObservationError('Change the recorded send pre-fader setting before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-send-pre-fader', 'Set variant send pre-fader setting: ' + variant.name),
            operations: [{ kind: 'send.upsert', send: { ...send, preFader: request.preFader }, expectedRevision: send.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-send-gain') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before changing the gain of the recorded send.', branch => {
          const context = branch && buildHumanVariantSendEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSendEdit)) throw new HumanVariantObservationError('Variant complete send originals changed. Compare again before changing the gain of a send.');
          const send = context.sends.find(original => original.id === request.expectedSend.id);
          if (!send || JSON.stringify(send) !== JSON.stringify(request.expectedSend)) throw new HumanVariantObservationError('Choose one captured original send.');
          if (send.gainDb === request.gainDb) throw new HumanVariantObservationError('Change the recorded send gain before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-send-gain', 'Set variant send gain: ' + variant.name),
            operations: [{ kind: 'send.upsert', send: { ...send, gainDb: request.gainDb }, expectedRevision: send.revision }] };
          return edit;
        });
      }

      if (request.action === 'edit-soundfont-library') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before selecting a recorded SoundFont library.', branch => {
          const context = branch && buildHumanVariantSoundFontLibraryEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSoundFontLibraryEdit)) throw new HumanVariantObservationError('Variant recorded devices, owners or complete SoundFont library/catalog originals changed. Compare again before selecting a library.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id);
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice)) throw new HumanVariantObservationError('Choose one captured original configured SoundFont device.');
          const changes = humanVariantSoundFontLibraryEditChanges(context, device, request.librarySelection);
          if (!changes) throw new HumanVariantObservationError('Choose the fixed bundled library or one complete recorded imported library and preserve a valid SoundFont.');
          if (!isHumanVariantSoundFontLibraryEditChanged(device, changes)) throw new HumanVariantObservationError('Change the recorded SoundFont library or its default preset before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-soundfont-library-edit', 'Select variant SoundFont library: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-imported-soundfont-preset') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before selecting a recorded imported SoundFont preset.', branch => {
          const context = branch && buildHumanVariantImportedSoundFontPresetEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedImportedSoundFontPresetEdit)) throw new HumanVariantObservationError('Variant recorded devices, owners or imported SoundFont library/catalog originals changed. Compare again before selecting a preset.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), library = device && context.libraries.find(original => original.id === device.soundfont?.assetId), preset = library?.soundfontPresets.find(original => original.bank === request.preset.bank && original.program === request.preset.program);
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !preset || JSON.stringify(preset) !== JSON.stringify(request.preset) || !isHumanVariantImportedSoundFontPresetEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured imported SoundFont and one original preset from its recorded library.');
          if (!isHumanVariantImportedSoundFontPresetValid(context, device, preset)) throw new HumanVariantObservationError('Choose an available captured imported preset and preserve a valid recorded SoundFont.');
          if (device.soundfont!.bank === preset.bank && device.soundfont!.program === preset.program && device.presetName === preset.name) throw new HumanVariantObservationError('Change the recorded imported SoundFont preset before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-imported-soundfont-preset-edit', 'Select variant imported SoundFont preset: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { soundfont: { ...device.soundfont!, bank: preset.bank, program: preset.program }, presetName: preset.name }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-soundfont-preset') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before selecting a bundled SoundFont preset.', branch => {
          const deviceContext = branch && buildHumanVariantDeviceBypassEditContext(branch.current), context = deviceContext && buildHumanVariantSoundFontPresetEditContext(deviceContext);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSoundFontPresetEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or bundled SoundFont catalog changed. Compare again before selecting this preset.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), preset = context.library.presets.find(original => original.bank === request.preset.bank && original.program === request.preset.program);
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !preset || JSON.stringify(preset) !== JSON.stringify(request.preset) || !isHumanVariantSoundFontPresetEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured bundled SoundFont and one original catalog preset.');
          if (!isHumanVariantSoundFontPresetValid(context, device, preset)) throw new HumanVariantObservationError('Choose an available captured bundled preset and preserve a valid recorded SoundFont.');
          if (device.soundfont!.bank === preset.bank && device.soundfont!.program === preset.program && device.presetName === preset.name) throw new HumanVariantObservationError('Change the recorded SoundFont preset before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-soundfont-preset-edit', 'Select variant bundled SoundFont preset: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { soundfont: { ...device.soundfont!, bank: preset.bank, program: preset.program }, presetName: preset.name }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }

      if (request.action === 'edit-device-parameter') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a recorded device parameter.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceParameterEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing this parameter.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), parameter = device && Object.hasOwn(device.parameters, request.expectedParameter.id) ? device.parameters[request.expectedParameter.id] : undefined;
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !parameter || JSON.stringify(parameter) !== JSON.stringify(request.expectedParameter) || !isHumanVariantDeviceParameterEditEligible(context, device, parameter)) throw new HumanVariantObservationError('Choose one captured own parameter on its declared recorded device and owner.');
          if (!isHumanVariantDeviceParameterValueValid(device, parameter, request.value)) throw new HumanVariantObservationError('Choose a finite value within the captured parameter and canonical builtin bounds.');
          if (parameter.value === request.value) throw new HumanVariantObservationError('Change the recorded parameter value before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-device-parameter-edit', 'Edit variant recorded device parameter: ' + variant.name),
            operations: [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: parameter.id, value: request.value, expectedRevision: device.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-reverse') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing Sampler reverse.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerReverseEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing Sampler reverse.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerReverseEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler on its declared owner.');
          if ((sampler.reverse ?? false) === request.reverse) throw new HumanVariantObservationError('Change base Sampler reverse before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-reverse-edit', 'Edit variant base Sampler reverse: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, reverse: request.reverse } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-loop') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing Sampler loop.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerLoopEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing Sampler loop.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerLoopEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler on its declared owner.');
          if ((sampler.loopEnabled ?? false) === request.loopEnabled) throw new HumanVariantObservationError('Change base Sampler loop before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-loop-edit', 'Edit variant base Sampler loop: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, loopEnabled: request.loopEnabled } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-root-note') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing Sampler root MIDI note.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerRootNoteEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing Sampler root MIDI note.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerRootNoteEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler on its declared owner.');
          if (sampler.rootNote === request.rootNote) throw new HumanVariantObservationError('Change base Sampler root MIDI note before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-root-note-edit', 'Edit variant base Sampler root MIDI note: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, rootNote: request.rootNote } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }

      if (request.action === 'remove-sampler-zone') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a Sampler key zone.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneRemoval)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before removing a Sampler key zone.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneRemovalEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot on the declared owner.');
          if (!isHumanVariantSamplerZoneRemovalValid(device, request.zoneIndex)) throw new HumanVariantObservationError('Remove only the recorded slot and retain the complete original Sampler settings and surviving zones.');
          const keyZones = sampler.keyZones!.filter((_, index) => index !== request.zoneIndex);
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-removal', 'Remove variant Sampler key zone: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'move-sampler-zone') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone order.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneMoveEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone order.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneMoveEditEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot on the declared owner.');
          if (!isHumanVariantSamplerZoneMoveValid(device, request.zoneIndex, request.direction)) throw new HumanVariantObservationError('Move the recorded zone one position within the saved mapping order and retain every original zone.');
          const keyZones = [...sampler.keyZones!], moved = keyZones[request.zoneIndex]; keyZones.splice(request.zoneIndex, 1); keyZones.splice(request.zoneIndex + request.direction, 0, moved);
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-move', 'Move variant Sampler key zone: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-zone-crossfade') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone source crossfade.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneCrossfadeEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before editing a Sampler key-zone source crossfade.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneCrossfadeEditEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot with a valid recorded source region.');
          if ((zone.loopCrossfadeSamples ?? 0) === request.loopCrossfadeSamples) throw new HumanVariantObservationError('Change the recorded Sampler key-zone source crossfade before submitting this edit.');
          if (!isHumanVariantSamplerZoneCrossfadeValid(context, device, request.zoneIndex, request.loopCrossfadeSamples)) throw new HumanVariantObservationError('Keep an integer crossfade from zero to half the selected recorded source frames.');
          const source = context.sources.find(original => original.assetId === zone.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-crossfade-edit', 'Edit variant Sampler key-zone source crossfade: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === request.zoneIndex ? { ...original, loopCrossfadeSamples: request.loopCrossfadeSamples } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-crossfade') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Sampler base source crossfade.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerCrossfadeEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before editing a Sampler base source crossfade.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerCrossfadeEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler with a valid recorded base source region.');
          if ((sampler.loopCrossfadeSamples ?? 0) === request.loopCrossfadeSamples) throw new HumanVariantObservationError('Change the recorded Sampler base source crossfade before submitting this edit.');
          if (!isHumanVariantSamplerCrossfadeValid(context, device, request.loopCrossfadeSamples)) throw new HumanVariantObservationError('Keep an integer crossfade from zero to half the effective recorded base source frames.');
          const source = context.sources.find(original => original.assetId === sampler.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-crossfade-edit', 'Edit variant Sampler base source crossfade: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, loopCrossfadeSamples: request.loopCrossfadeSamples } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'reset-sampler-zone-region') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before resetting a Sampler key-zone source region.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneRegionReset)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before resetting a Sampler key-zone source region.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneRegionResetEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original key-zone slot with saved source bounds and a valid recorded region.');
          if (!isHumanVariantSamplerZoneRegionResetValid(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Reset only the saved key-zone source bounds and preserve the recorded WAV, crossfade and other settings.');
          const reset = { ...zone }; delete reset.sourceStartSample; delete reset.sourceDurationSamples;
          const source = context.sources.find(original => original.assetId === zone.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-region-reset', 'Reset variant Sampler key-zone source region: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === request.zoneIndex ? reset : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'reset-sampler-region') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before resetting a Sampler base source region.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerRegionReset)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before resetting a Sampler base source region.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerRegionResetEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler with saved base source bounds and a valid recorded region.');
          if (!isHumanVariantSamplerRegionResetValid(context, device)) throw new HumanVariantObservationError('Reset only the saved base source bounds and preserve the recorded WAV, crossfade and other settings.');
          const reset = { ...sampler }; delete reset.sourceStartSample; delete reset.sourceDurationSamples;
          const source = context.sources.find(original => original.assetId === sampler.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-region-reset', 'Reset variant Sampler base source region: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: reset }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-region') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Sampler base source region.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerRegionEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before editing a Sampler base source region.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler;
          if (!device || !sampler || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantSamplerRegionEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured configured Sampler with a valid recorded base source region.');
          const original = humanVariantSamplerRegion(context, device)!;
          if (original.sourceStartSample === request.sourceStartSample && original.sourceDurationSamples === request.sourceDurationSamples) throw new HumanVariantObservationError('Change the recorded Sampler base source region before submitting this edit.');
          if (!isHumanVariantSamplerRegionValid(context, device, request.sourceStartSample, request.sourceDurationSamples)) throw new HumanVariantObservationError('Keep a nonempty integer region within the captured base source frames and preserve the saved crossfade.');
          const source = context.sources.find(original => original.assetId === sampler.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-region-edit', 'Edit variant Sampler base source region: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, sourceStartSample: request.sourceStartSample, sourceDurationSamples: request.sourceDurationSamples } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'edit-sampler-zone-region') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone source region.', branch => {
          const context = branch && buildHumanVariantSamplerSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneRegionEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV source descriptors changed. Compare again before editing a Sampler key-zone source region.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneRegionEditEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot with a valid recorded source region.');
          const original = humanVariantSamplerZoneRegion(context, device, request.zoneIndex)!;
          if (original.sourceStartSample === request.sourceStartSample && original.sourceDurationSamples === request.sourceDurationSamples) throw new HumanVariantObservationError('Change the recorded Sampler key-zone source region before submitting this edit.');
          if (!isHumanVariantSamplerZoneRegionValid(context, device, request.zoneIndex, request.sourceStartSample, request.sourceDurationSamples)) throw new HumanVariantObservationError('Keep a nonempty integer region within the captured source frames and preserve the saved crossfade.');
          const source = context.sources.find(original => original.assetId === zone.assetId)!;
          const expectedSamplerSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-region-edit', 'Edit variant Sampler key-zone source region: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === request.zoneIndex ? { ...original, sourceStartSample: request.sourceStartSample, sourceDurationSamples: request.sourceDurationSamples } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedSamplerSource }] };
          return edit;
        });
      }
      if (request.action === 'reset-drum-layer-level-tune') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before resetting Drum Rack velocity-layer level and tuning.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumLayerLevelTuneReset)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before resetting Drum Rack velocity-layer level and tuning.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote), layer = pad?.velocityLayers?.[request.layerIndex];
          if (!device || !rack || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(request.expectedLayer) || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !isHumanVariantDrumLayerLevelTuneResetEligible(context, device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note and velocity-layer position with recorded level or tuning on the declared owner.');
          if (!isHumanVariantDrumLayerLevelTuneResetValid(device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Reset only recorded velocity-layer level and tuning while retaining the canonical Drum Rack settings.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-layer-level-tune-reset', 'Reset variant Drum Rack velocity-layer level/tuning: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: original.velocityLayers!.map((layer, slot) => { if (slot !== request.layerIndex) return layer; const next = { ...layer }; delete next.gainDb; delete next.tuneSemitones; return next; }) } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-drum-layer-band') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity band.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumLayerBandEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity band.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote), layer = pad?.velocityLayers?.[request.layerIndex];
          if (!device || !rack || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(request.expectedLayer) || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !isHumanVariantDrumLayerBandEditEligible(context, device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note and velocity-layer position on the declared owner.');
          if (layer.lower === request.lower && layer.upper === request.upper) throw new HumanVariantObservationError('Change the recorded Drum Rack velocity band before submitting this edit.');
          if (!isHumanVariantDrumLayerBandValid(device, request.padNote, request.layerIndex, request.lower, request.upper)) throw new HumanVariantObservationError('Use finite velocity bounds from 0 to 1 with lower below upper and no overlap with another saved layer.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-layer-band-edit', 'Edit variant Drum Rack velocity band: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: original.velocityLayers!.map((layer, slot) => slot === request.layerIndex ? { ...layer, lower: request.lower, upper: request.upper } : layer) } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'remove-drum-layer') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a Drum Rack velocity layer.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumLayerRemoval)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before removing a Drum Rack velocity layer.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote), layer = pad?.velocityLayers?.[request.layerIndex];
          if (!device || !rack || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(request.expectedLayer) || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !isHumanVariantDrumLayerRemovalEligible(context, device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note and velocity-layer position on the declared owner.');
          if (!isHumanVariantDrumLayerRemovalValid(device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one existing saved velocity-layer position before removing it.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-layer-removal', 'Remove variant Drum Rack velocity layer: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: original.velocityLayers!.filter((_layer, slot) => slot !== request.layerIndex) } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }


      if (request.action === 'create-drum-pad') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before assigning an empty Drum Rack pad.', branch => {
          const context = branch && buildHumanVariantDrumSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumPadCreation)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV choices changed. Compare again before assigning an empty Drum Rack pad.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), source = context.sources.find(original => original.assetId === request.assetId);
          if (!device || !source || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(source) !== JSON.stringify(request.expectedSource) || !isHumanVariantDrumPadCreationEligible(context, device, request.padNote)) throw new HumanVariantObservationError('Choose one captured recorded Drum Rack, an empty MIDI note and an available recorded project WAV.');
          if (!isHumanVariantDrumPadCreationValid(context, device, request.padNote, request.assetId)) throw new HumanVariantObservationError('Choose an available captured WAV for an empty note and preserve a valid Drum Rack.');
          const expectedDrumSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-pad-creation', 'Assign variant Drum Rack pad: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: [...(device.drumRack?.pads ?? []), { note: request.padNote, assetId: request.assetId, gainDb: 0 }].sort((a, b) => a.note - b.note) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedDrumSource }] };
          return edit;
        });
      }
      if (request.action === 'create-drum-layer') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding a Drum Rack velocity layer.', branch => {
          const context = branch && buildHumanVariantDrumSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumLayerCreation)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV choices changed. Compare again before adding a Drum Rack velocity layer.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), pad = device?.drumRack?.pads.find(original => original.note === request.padNote), source = context.sources.find(original => original.assetId === request.layer.assetId);
          if (!device || !pad || !source || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || JSON.stringify(source) !== JSON.stringify(request.expectedSource) || !isHumanVariantDrumLayerCreationEligible(context, device, request.padNote)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack pad with space for a new layer and an available recorded project WAV.');
          if (!isHumanVariantDrumLayerCreationValid(context, device, request.padNote, request.layer)) throw new HumanVariantObservationError('Choose a finite unused velocity band and valid layer settings for this captured Drum Rack.');
          const expectedDrumSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-layer-creation', 'Add variant Drum Rack velocity layer: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: device.drumRack!.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: [...(original.velocityLayers ?? []), { ...request.layer }] } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedDrumSource }] };
          return edit;
        });
      }
      if (request.action === 'edit-drum-layer-source') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before selecting a Drum Rack velocity-layer WAV.', branch => {
          const context = branch && buildHumanVariantDrumSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumLayerSourceEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV choices changed. Compare again before selecting a Drum Rack velocity-layer WAV.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), pad = device?.drumRack?.pads.find(original => original.note === request.padNote), layer = pad?.velocityLayers?.[request.layerIndex], source = context.sources.find(original => original.assetId === request.assetId);
          if (!device || !pad || !layer || !source || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || JSON.stringify(layer) !== JSON.stringify(request.expectedLayer) || JSON.stringify(source) !== JSON.stringify(request.expectedSource) || !isHumanVariantDrumLayerSourceEditEligible(context, device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack velocity-layer position and an available recorded project WAV.');
          if (layer.assetId === request.assetId) throw new HumanVariantObservationError('Choose a different recorded Drum Rack velocity-layer WAV before submitting this edit.');
          if (!isHumanVariantDrumLayerSourceValid(context, device, request.padNote, request.layerIndex, request.assetId)) throw new HumanVariantObservationError('Keep a valid captured Drum Rack and choose an available recorded project WAV.');
          const expectedDrumSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-layer-source-edit', 'Edit variant Drum Rack velocity-layer WAV: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: device.drumRack!.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: original.velocityLayers!.map((saved, slot) => slot === request.layerIndex ? { ...saved, assetId: request.assetId } : saved) } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedDrumSource }] };
          return edit;
        });
      }
      if (request.action === 'edit-drum-pad-source') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before selecting a Drum Rack pad base WAV.', branch => {
          const context = branch && buildHumanVariantDrumSourceContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumPadSourceEdit)) throw new HumanVariantObservationError('Variant recorded devices, ownership or WAV choices changed. Compare again before selecting a Drum Rack pad base WAV.');
          const device = context.deviceContext.devices.find(original => original.id === request.expectedDevice.id), pad = device?.drumRack?.pads.find(original => original.note === request.padNote), source = context.sources.find(original => original.assetId === request.assetId);
          if (!device || !pad || !source || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || JSON.stringify(source) !== JSON.stringify(request.expectedSource) || !isHumanVariantDrumPadSourceEditEligible(context, device, request.padNote)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack pad and an available recorded project WAV.');
          if (pad.assetId === request.assetId) throw new HumanVariantObservationError('Choose a different recorded Drum Rack pad base WAV before submitting this edit.');
          if (!isHumanVariantDrumPadSourceValid(context, device, request.padNote, request.assetId)) throw new HumanVariantObservationError('Keep a valid captured Drum Rack and choose an available recorded project WAV.');
          const expectedDrumSource = { assetId: source.assetId, reference: { ...source.reference } };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-pad-source-edit', 'Edit variant Drum Rack pad base WAV: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { pads: device.drumRack!.pads.map(original => original.note === request.padNote ? { ...original, assetId: request.assetId } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, expectedDrumSource }] };
          return edit;
        });
      }
      if (request.action === 'remove-drum-pad') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing a Drum Rack pad.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDrumPadRemoval)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before removing a Drum Rack pad.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote);
          if (!device || !rack || !pad || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !isHumanVariantDrumPadRemovalEligible(context, device, request.padNote)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note on the declared owner.');
          if (!isHumanVariantDrumPadRemovalValid(device, request.padNote)) throw new HumanVariantObservationError('Remove only the selected recorded pad note and preserve a valid configured Drum Rack.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-drum-pad-removal', 'Remove variant Drum Rack pad: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.filter(original => original.note !== request.padNote) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'reset-sampler-zone-envelope-shape') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before resetting a Sampler key-zone envelope shape.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSamplerZoneEnvelopeShapeReset)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before resetting a Sampler key-zone envelope shape.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
          if (!device || !sampler || !zone?.envelope || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !isHumanVariantSamplerZoneEnvelopeShapeResetEligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot on the declared owner.');
          if (!isHumanVariantSamplerZoneEnvelopeShapeResetValid(device, request.zoneIndex)) throw new HumanVariantObservationError('Choose a recorded Zone envelope with saved decay or sustain before resetting its shape.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-sampler-zone-envelope-shape-reset', 'Reset variant Sampler key-zone decay/sustain: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => { if (index !== request.zoneIndex) return original; const envelope = { ...original.envelope! }; delete envelope.decaySeconds; delete envelope.sustainLevel; return { ...original, envelope }; }) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-device-bypass') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing recorded device bypass.', branch => {
          const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedDeviceBypassEdit)) throw new HumanVariantObservationError('Variant recorded device content or ownership changed. Compare again before editing bypass.');
          const device = context.devices.find(original => original.id === request.expectedDevice.id);
          if (!device || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new HumanVariantObservationError('Choose one captured recorded device on its declared owner.');
          if (device.bypassed === request.bypassed) throw new HumanVariantObservationError('Change device bypass before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-device-bypass-edit', 'Edit variant recorded device bypass: ' + variant.name),
            operations: [{ kind: 'device.update', deviceId: device.id, changes: { bypassed: request.bypassed }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
          return edit;
        });
      }
      if (request.action === 'edit-automation-lane-bypass') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing automation lane bypass.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationLaneBypassEdit.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationLaneBypassEdit)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before editing this lane bypass.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation lane on its declared owner and target.');
          if ((lane.bypassed === true) === request.bypassed) throw new HumanVariantObservationError('Change lane bypass before submitting this edit.');
          const label = 'Edit variant automation lane bypass: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-lane-bypass-edit', label.length <= 500 ? label : 'Edit variant automation lane bypass'),
            operations: [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: request.bypassed }, expectedRevision: lane.revision }] };
          return edit;
        });
      }
      if (request.action === 'delete-automation-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing an automation lane.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationLaneRemoval.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationLaneRemoval)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before removing this lane.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation lane on its declared owner and target.');
          const label = 'Remove variant automation lane: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-lane-removal', label.length <= 500 ? label : 'Remove variant automation lane'),
            operations: [{ kind: 'automation.lane.delete', laneId: lane.id, expectedRevision: lane.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-automation-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing an automation lane.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationLaneEdit.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationLaneEdit)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before editing this lane.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation lane on its declared owner and target.');
          if (lane.armed === request.flags.armed && lane.visible === request.flags.visible) throw new HumanVariantObservationError('Change at least one lane flag before submitting this edit.');
          const label = 'Edit variant automation lane: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-lane-edit', label.length <= 500 ? label : 'Edit variant automation lane'),
            operations: [{ kind: 'automation.lane.update', laneId: lane.id, changes: { armed: request.flags.armed, visible: request.flags.visible }, expectedRevision: lane.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-automation-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating an automation lane.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationLaneCreation.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationLaneCreation)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before creating this lane.');
          const owner = context.tracks.find(original => original.id === request.expectedTrack.id);
          if (!owner || JSON.stringify(owner) !== JSON.stringify(request.expectedTrack) || !(isHumanVariantAutomationLaneCreationEligible(context, owner.id, request.target) || isHumanVariantSamplerZoneLaneCreationEligible(context, owner.id, request.target))) throw new HumanVariantObservationError('Choose one captured non-folder owner and an eligible target without an existing lane.');
          const target = request.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const lane = { ...entityBase('lane', HUMAN_ACTOR), trackId: owner.id, target: { ...target }, armed: false, visible: true, points: {}, pointOrder: [] };
          const label = 'Add variant automation lane: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-lane-add', label.length <= 500 ? label : 'Add variant automation lane'),
            operations: [{ kind: 'automation.lane.add', lane, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) }] };
          return edit;
        });
      }
      if (request.action === 'add-automation-point') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating an automation point.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationPointCreation.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointCreation)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before creating this point.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation lane on its declared owner and target.');
          if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined && (request.point.value < 0 || request.point.value > 1)) throw new HumanVariantObservationError('Sampler zone point values must be normalized from 0 to 1.');
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const point = { ...entityBase('point', HUMAN_ACTOR), ...request.point };
          if (lane.points.some(original => original.id === point.id)) throw new HumanVariantObservationError('Could not allocate a fresh automation point identity. Compare again before creating it.');
          const label = 'Add variant automation point: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-add', label.length <= 500 ? label : 'Add variant automation point'),
            operations: [{ kind: 'automation.point.upsert', laneId: lane.id, point, expectedRevision: lane.revision, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) }] };
          return edit;
        });
      }



      if (request.action === 'copy-automation-points-to-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before copying recorded automation to another lane.', branch => {
          const current = this.projects.get(main.id), context = branch && buildHumanVariantAutomationPointLaneCopyContext(branch.current, lane => automationClipboardTarget(branch.current, lane), request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices !== undefined);
          if (!branch || !current || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointLaneCopy) || !this.matchesVariantComparison(current, variant.id, branch, request.expectedComparison)) throw new HumanVariantObservationError('Variant complete source/target originals, transfer capabilities or comparison changed. Compare again.');
          const source = context.automation.lanes.find(row => row.id === request.expectedSourceLane.id), destination = context.automation.lanes.find(row => row.id === request.expectedDestinationLane.id);
          if (!source || !destination || JSON.stringify(source) !== JSON.stringify(request.expectedSourceLane) || JSON.stringify(destination) !== JSON.stringify(request.expectedDestinationLane) || !isHumanVariantAutomationPointLaneCopyEligible(context, source, destination, request.pointIds, request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose distinct compatible complete source/target lanes and explicit normalized sources with a safe full target budget.');
          try { humanVariantAutomationPointLaneCopyPreview(context, source, destination, request.pointIds, request.destinationTick, request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices !== undefined); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Choose a safe free destination for the complete converted phrase.'); }
          const sourceLane = branch.current.automationLanes[source.id], targetLane = branch.current.automationLanes[destination.id], target = destination.target, targetDevice = target.kind === 'device' ? context.automation.devices.find(device => device.id === target.deviceId) : undefined;
          let copied: ReturnType<typeof duplicateAutomationPhrase>;
          try { copied = duplicateAutomationPhrase(targetLane, automationPhraseFromClipboard(automationClipboardFromSelection(sourceLane, request.pointIds, branch.current), automationClipboardTarget(branch.current, targetLane)), String(request.destinationTick)); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Could not allocate safe converted copies.'); }
          const label = 'Copy variant automation points to lane: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-lane-copy', label.length <= 500 ? label : 'Copy variant automation points to lane'),
            operations: copied.operations.map(operation => ({ ...operation, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) })) };
          return edit;
        });
      }

      if (request.action === 'scale-automation-points') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before scaling recorded automation points.', branch => {
          const context = branch && buildHumanVariantAutomationPointGroupScaleContext(branch.current, request.expectedAutomationPointGroupScale.samplerZoneDevices !== undefined), current = this.projects.get(main.id);
          if (!branch || !current || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupScale) || !this.matchesVariantComparison(current, variant.id, branch, request.expectedComparison)) throw new HumanVariantObservationError('Variant complete automation originals, range, ownership or comparison changed. Compare again before scaling.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !isHumanVariantAutomationPointGroupScaleEligible(context, lane, request.pointIds, request.expectedAutomationPointGroupScale.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose complete normalized recorded points and an available native range.');
          let preview: ReturnType<typeof humanVariantAutomationPointGroupScalePreview>;
          try { preview = humanVariantAutomationPointGroupScalePreview(context, lane, request.pointIds, request.settings, request.expectedAutomationPointGroupScale.samplerZoneDevices !== undefined); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Reload valid scaling originals, native range and authored settings.'); }
          if (!preview.changedPointCount) throw new HumanVariantObservationError('Choose an effectful explicit scaling before saving a proposal.');
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          let scaled: ReturnType<typeof scaleAutomationPoints>;
          try { scaled = scaleAutomationPoints(captureAutomationScale(branch.current.automationLanes[lane.id], request.pointIds, humanVariantAutomationPointGroupScaleRange(context, lane, request.expectedAutomationPointGroupScale.samplerZoneDevices !== undefined)), { startTick: String(request.settings.startTick), timeScale: String(request.settings.timeScale), valueScale: String(request.settings.valueScale), valueCenter: String(request.settings.valueCenter) }); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Reload complete scaling originals and settings.'); }
          const label = 'Scale variant automation points: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-group-scale', label.length <= 500 ? label : 'Scale variant automation points'),
            operations: scaled.operations.map(operation => { if (operation.kind !== 'automation.point.upsert') throw new HumanVariantObservationError('Scaling requires canonical point updates.'); return { ...operation, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) }; }) };
          return edit;
        });
      }

      if (request.action === 'duplicate-automation-points') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before duplicating recorded automation points.', branch => {
          const context = branch && buildHumanVariantAutomationPointGroupDuplicationContext(branch.current, request.expectedAutomationPointGroupDuplication.samplerZoneDevices !== undefined), current = this.projects.get(main.id);
          if (!branch || !current || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupDuplication) || !this.matchesVariantComparison(current, variant.id, branch, request.expectedComparison)) throw new HumanVariantObservationError('Variant complete automation originals, ownership or comparison changed. Compare again before duplication.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !isHumanVariantAutomationPointGroupDuplicationEligible(context, lane, request.pointIds, request.expectedAutomationPointGroupDuplication.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose complete normalized source points and a safe full lane revision budget.');
          try { humanVariantAutomationPointGroupDuplicationPreview(context, lane, request.pointIds, request.destinationTick, request.expectedAutomationPointGroupDuplication.samplerZoneDevices !== undefined); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Choose a safe unoccupied absolute duplicate destination.'); }
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const recordedLane = branch.current.automationLanes[lane.id];
          let duplicated: ReturnType<typeof duplicateAutomationPhrase>;
          try { duplicated = duplicateAutomationPhrase(recordedLane, captureAutomationPhrase(recordedLane, request.pointIds), String(request.destinationTick)); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Could not allocate safe unique automation copies.'); }
          const label = 'Duplicate variant automation points: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-group-duplication', label.length <= 500 ? label : 'Duplicate variant automation points'),
            operations: duplicated.operations.map(operation => ({ ...operation, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) })) };
          return edit;
        });
      }

      if (request.action === 'edit-automation-point-group') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before editing an automation point group property.', branch => {
          const context = branch && buildHumanVariantAutomationPointGroupPropertyContext(branch.current, request.expectedAutomationPointGroupProperty.samplerZoneDevices !== undefined);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupProperty)) throw new HumanVariantObservationError('Variant complete automation originals or target ownership changed. Compare again before a group property edit.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !isHumanVariantAutomationPointGroupPropertyEligible(context, lane, request.pointIds, request.primaryPointId, request.expectedAutomationPointGroupProperty.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose complete normalized recorded points and an explicit selected primary.');
          let preview: ReturnType<typeof humanVariantAutomationPointGroupPropertyPreview>;
          try { preview = humanVariantAutomationPointGroupPropertyPreview(context, lane, request.pointIds, request.primaryPointId, request.change, request.expectedAutomationPointGroupProperty.samplerZoneDevices !== undefined); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Reload valid group property originals, primary and setting.'); }
          if (!preview.changedPointCount) throw new HumanVariantObservationError('Choose an effectful explicit curve or tension before editing the group.');
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const label = 'Edit variant automation point group property: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-group-property', label.length <= 500 ? label : 'Edit variant automation point group property'),
            operations: preview.canonicalPointUpdates.map((point, index) => ({ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point }, expectedRevision: lane.revision + index, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) })) };
          return edit;
        });
      }

      if (request.action === 'move-automation-points') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before moving recorded automation points.', branch => {
          const context = branch && buildHumanVariantAutomationPointGroupMoveContext(branch.current, request.expectedAutomationPointGroupMove.samplerZoneDevices !== undefined);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupMove)) throw new HumanVariantObservationError('Variant complete automation originals or target ownership changed. Compare again before movement.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !isHumanVariantAutomationPointGroupMoveEligible(context, lane, request.pointIds, request.expectedAutomationPointGroupMove.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose one complete compatible lane and explicit unique recorded points with normalized source values.');
          let preview: ReturnType<typeof humanVariantAutomationPointGroupMovePreview>;
          try { preview = humanVariantAutomationPointGroupMovePreview(context, lane, request.pointIds, request.deltaTicks, request.deltaValue, request.expectedAutomationPointGroupMove.samplerZoneDevices !== undefined); }
          catch (cause) { throw new HumanVariantObservationError(cause instanceof Error ? cause.message : 'Reload valid automation movement originals and settings.'); }
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          if (!preview.changedPointCount) throw new HumanVariantObservationError('Choose an effectful explicit time or value shift before moving recorded points.');
          const label = 'Move variant automation points: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-points-move', label.length <= 500 ? label : 'Move variant automation points'),
            operations: preview.canonicalPointUpdates.map((point, index) => ({ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point }, expectedRevision: lane.revision + index, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) })) };
          return edit;
        });
      }

      if (request.action === 'delete-automation-points') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare again before removing recorded automation points.', branch => {
          const context = branch && buildHumanVariantAutomationPointGroupRemovalContext(branch.current, request.expectedAutomationPointGroupRemoval.samplerZoneDevices !== undefined);
          if (!branch || !context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupRemoval)) throw new HumanVariantObservationError('Variant complete automation originals or target ownership changed. Compare again before removal.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !isHumanVariantAutomationPointGroupRemovalEligible(context, lane, request.pointIds, request.expectedAutomationPointGroupRemoval.samplerZoneDevices !== undefined)) throw new HumanVariantObservationError('Choose one complete compatible lane and one to512 unique recorded point IDs with a safe complete lane revision budget.');
          const preview = humanVariantAutomationPointGroupRemovalPreview(lane, request.pointIds), target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const label = 'Remove variant automation points: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-points-delete', label.length <= 500 ? label : 'Remove variant automation points'),
            operations: preview.canonicalRemovedPointIds.map((pointId, index) => ({ kind: 'automation.point.delete', laneId: lane.id, pointId, expectedRevision: lane.revision + index, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) })) };
          return edit;
        });
      }

      if (request.action === 'delete-automation-point') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing an automation point.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationPointRemoval.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointRemoval)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before removing this point.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id), point = lane?.points.find(original => original.id === request.expectedPoint.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !point || JSON.stringify(point) !== JSON.stringify(request.expectedPoint) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation point on its declared owner and target.');
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const label = 'Remove variant automation point: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-delete', label.length <= 500 ? label : 'Remove variant automation point'),
            operations: [{ kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: lane.revision, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) }] };
          return edit;
        });
      }
      if (request.action === 'edit-automation-point') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing an automation point.', branch => {
          const context = branch && buildHumanVariantAutomationPointEditContext(branch.current, request.expectedAutomationPointEdit.samplerZoneDevices !== undefined);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointEdit)) throw new HumanVariantObservationError('Variant automation content or target ownership changed. Compare again before editing this point.');
          const lane = context.lanes.find(original => original.id === request.expectedLane.id), point = lane?.points.find(original => original.id === request.expectedPoint.id);
          if (!lane || JSON.stringify(lane) !== JSON.stringify(request.expectedLane) || !point || JSON.stringify(point) !== JSON.stringify(request.expectedPoint) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new HumanVariantObservationError('Choose one captured original automation point on its declared owner and target.');
          if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined && (request.point.value < 0 || request.point.value > 1)) throw new HumanVariantObservationError('Sampler zone point values must be normalized from 0 to 1.');
          if (sameHumanVariantAutomationPointValue(point, request.point)) throw new HumanVariantObservationError('Change at least one automation point value before submitting this edit.');
          const target = lane.target, targetDevice = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId) : undefined;
          const editedPoint = { id: point.id, revision: point.revision, createdAt: point.createdAt, updatedAt: point.updatedAt, createdBy: point.createdBy, updatedBy: point.updatedBy,
            tick: request.point.tick, value: request.point.value, curve: request.point.curve, ...(request.point.tension === undefined ? {} : { tension: request.point.tension }) };
          const label = 'Edit variant automation point: ' + variant.name;
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-automation-point-edit', label.length <= 500 ? label : 'Edit variant automation point'),
            operations: [{ kind: 'automation.point.upsert', laneId: lane.id, point: editedPoint, expectedRevision: lane.revision, ...(targetDevice ? { expectedDeviceRevision: targetDevice.revision } : {}) }] };
          return edit;
        });
      }
      if (request.action === 'edit-midi-pitch-bend') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a MIDI pitch bend.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiPitchBendEdit)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before editing this pitch bend.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), pitchBend = clip?.pitchBends.find(original => original.id === request.expectedPitchBend.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !pitchBend || JSON.stringify(pitchBend) !== JSON.stringify(request.expectedPitchBend)) throw new HumanVariantObservationError('Choose one captured original MIDI pitch bend on an instrument or MIDI owner.');
          if (sameHumanVariantMidiPitchBendValue(pitchBend, request.pitchBend)) throw new HumanVariantObservationError('Change at least one musical pitch-bend value before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-pitch-bend-edit', 'Edit variant MIDI pitch bend: ' + variant.name),
            operations: [{ kind: 'midi.pitch-bend.update', clipId: clip.original.clipId, eventId: pitchBend.id, changes: { ...request.pitchBend }, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-midi-control') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a MIDI controller.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiControlEdit)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before editing this control.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), control = clip?.controls.find(original => original.id === request.expectedControl.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !control || JSON.stringify(control) !== JSON.stringify(request.expectedControl)) throw new HumanVariantObservationError('Choose one captured original MIDI controller on an instrument or MIDI owner.');
          if (sameHumanVariantMidiControlValue(control, request.control)) throw new HumanVariantObservationError('Change at least one musical controller value before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-control-edit', 'Edit variant MIDI controller: ' + variant.name),
            operations: [{ kind: 'midi.control.update', clipId: clip.original.clipId, eventId: control.id, changes: { ...request.control }, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'edit-midi-note') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing a MIDI note.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiNoteEdit)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before editing this note.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId), note = clip?.notes.find(original => original.id === request.expectedNote.id);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip) || !note || JSON.stringify(note) !== JSON.stringify(request.expectedNote)) throw new HumanVariantObservationError('Choose one captured original MIDI note on an instrument or MIDI owner.');
          if (sameHumanVariantMidiNoteValue(note, request.note)) throw new HumanVariantObservationError('Change at least one musical note value before submitting this edit.');
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-note-edit', 'Edit variant MIDI note: ' + variant.name),
            operations: [{ kind: 'midi.note.update', clipId: clip.original.clipId, noteId: note.id, changes: { ...request.note }, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-midi-pitch-bend') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a MIDI pitch bend.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiPitchBendCreation)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before creating this pitch bend.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new HumanVariantObservationError('Choose one original MIDI clip on an instrument or MIDI owner.');
          const pitchBend = { ...entityBase('bend', HUMAN_ACTOR), ...request.pitchBend };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-pitch-bend-add', 'Add variant MIDI pitch bend: ' + variant.name),
            operations: [{ kind: 'midi.pitch-bend.add', clipId: clip.original.clipId, event: pitchBend, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-midi-control') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a MIDI controller.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiControlCreation)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before creating this controller.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new HumanVariantObservationError('Choose one original MIDI clip on an instrument or MIDI owner.');
          const control = { ...entityBase('control', HUMAN_ACTOR), ...request.control };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-control-add', 'Add variant MIDI controller: ' + variant.name),
            operations: [{ kind: 'midi.control.add', clipId: clip.original.clipId, event: control, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-midi-note') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a MIDI note.', branch => {
          const context = branch && buildHumanVariantMidiNoteCreationContext(branch.current), expected = request.expectedClip;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiNoteCreation)) throw new HumanVariantObservationError('Variant MIDI content or owner membership changed. Compare again before creating this note.');
          const clip = context.clips.find(original => original.original.clipId === expected.original.clipId);
          if (!clip || JSON.stringify(clip) !== JSON.stringify(expected) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new HumanVariantObservationError('Choose one original MIDI clip on an instrument or MIDI owner.');
          const note = { ...entityBase('note', HUMAN_ACTOR), ...request.note };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-note-add', 'Add variant MIDI note: ' + variant.name),
            operations: [{ kind: 'midi.note.add', clipId: clip.original.clipId, note, expectedRevision: clip.original.revision }] };
          return edit;
        });
      }
      if (request.action === 'add-midi-clip') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a MIDI clip.', branch => {
          const context = branch && buildHumanVariantMidiClipCreationContext(branch.current), expected = request.expectedTrack;
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedMidiClipCreation)) throw new HumanVariantObservationError('Variant clip originals or owner membership changed. Compare again before creating this MIDI clip.');
          const track = context.tracks.find(original => original.trackId === expected.trackId);
          if (!track || JSON.stringify(track) !== JSON.stringify(expected) || !isHumanVariantMidiClipCreationEligible(context, track)) throw new HumanVariantObservationError('Choose one original instrument or MIDI owner track.');
          const clip = { ...entityBase('clip', HUMAN_ACTOR), kind: 'midi' as const, trackId: track.trackId, name: request.name, color: '#8b5cf6',
            startTick: request.range.startTick, durationTicks: request.range.durationTicks, muted: false, gainDb: 0,
            fadeIn: { durationTicks: 0, curve: 'linear' as const }, fadeOut: { durationTicks: 0, curve: 'linear' as const }, loopEnabled: false,
            notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
          const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-midi-clip-add', 'Add variant MIDI clip: ' + variant.name),
            operations: [{ kind: 'clip.add', clip, index: track.clipIds.length, expectedTrackReference: { revision: track.revision, kind: track.kind, createdAt: track.createdAt, createdBy: track.createdBy } }] };
          return edit;
        });
      }
      if (request.action === 'add-track') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a track.', branch => {
          const context = branch && buildHumanVariantTrackCreationContext(branch.current);
          if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedTrackCreation)) throw new HumanVariantObservationError('Variant track order or master changed. Compare again before creating the track.');
          const track = createTrack(request.kind, request.name, request.color, HUMAN_ACTOR); track.routing.outputTrackId = context.master.trackId;
          return { ...editHeader(main.id, 'human-variant-track-add', 'Add variant track: ' + variant.name), operations: [{ kind: 'track.add', track, expectedDestinationOrder: context.trackOrder.map(original => original.trackId) }] };
        });
      }
      if (request.action === 'add-take-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before creating a take lane.', branch => {
          const expected = request.expectedTrack;
          const track = branch && Object.hasOwn(branch.current.tracks, expected.trackId) ? branch.current.tracks[expected.trackId] : undefined;
          if (!track || track.id !== expected.trackId || track.createdAt !== expected.createdAt || track.revision !== expected.revision || (track.kind !== 'audio' && track.kind !== 'instrument')) throw new HumanVariantObservationError('Choose a compared current audio or instrument track before creating the take lane.');
          const lane = { ...entityBase('take', HUMAN_ACTOR), name: request.name, trackId: track.id, active: false, clipIds: [] };
          let operation: ReturnType<typeof takeLaneCreation>;
          try { operation = takeLaneCreation(captureTakeLaneAuthoring(branch!.current, track.id), lane); }
          catch (error) { throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error)); }
          return { ...editHeader(main.id, 'human-variant-take-lane-add', 'Add variant take lane: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'delete-take-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing the empty take lane.', branch => {
          const expected = request.expectedTakeLane;
          const lane = branch && Object.hasOwn(branch.current.takeLanes, expected.takeLaneId) ? branch.current.takeLanes[expected.takeLaneId] : undefined;
          if (!lane || lane.id !== expected.takeLaneId || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision) throw new HumanVariantObservationError('Variant take lane changed. Compare again before removing it.');
          const track = Object.hasOwn(branch!.current.tracks, lane.trackId) ? branch!.current.tracks[lane.trackId] : undefined;
          if (!track || track.id !== lane.trackId || (track.kind !== 'audio' && track.kind !== 'instrument')) throw new HumanVariantObservationError('Choose a compared current audio or instrument take lane before removing it.');
          let operation: ReturnType<typeof takeLaneRemoval>;
          try { operation = takeLaneRemoval(branch!.current, captureTakeLaneRemoval(branch!.current, track.id, lane.id)); }
          catch (error) { throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error)); }
          return { ...editHeader(main.id, 'human-variant-take-lane-remove', 'Remove empty inactive variant take lane: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'add-comp-segment') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding an audio comp segment.', branch => {
          const expected = request.expectedTrack, target = request.expectedTakeLane;
          const track = branch && Object.hasOwn(branch.current.tracks, expected.trackId) ? branch.current.tracks[expected.trackId] : undefined;
          const lane = branch && Object.hasOwn(branch.current.takeLanes, target.takeLaneId) ? branch.current.takeLanes[target.takeLaneId] : undefined;
          if (!track || track.id !== expected.trackId || track.createdAt !== expected.createdAt || track.revision !== expected.revision || track.kind !== 'audio') throw new HumanVariantObservationError('Choose a compared current audio track before adding the comp segment.');
          if (!lane || lane.id !== target.takeLaneId || lane.createdAt !== target.createdAt || lane.revision !== target.revision || lane.trackId !== track.id) throw new HumanVariantObservationError('Choose a compared existing take lane on this audio track.');
          let operation: ReturnType<typeof audioCompRange>;
          try {
            const original = captureAudioCompRange(branch!.current, track.id);
            operation = audioCompRange(branch!.current, original, lane.id, request.startTick, request.endTick);
          } catch (error) {
            throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error));
          }
          return { ...editHeader(main.id, 'human-variant-comp-segment-add', 'Add variant audio comp segment: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'delete-comp-segment') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing the audio comp segment.', branch => {
          const expected = request.expectedCompSegment;
          const segment = branch && Object.hasOwn(branch.current.compSegments, expected.segmentId) ? branch.current.compSegments[expected.segmentId] : undefined;
          if (!segment || segment.id !== expected.segmentId || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision) throw new HumanVariantObservationError('Variant comp segment changed. Compare the current variant before removing it.');
          const track = Object.hasOwn(branch!.current.tracks, segment.trackId) ? branch!.current.tracks[segment.trackId] : undefined;
          if (!track || track.id !== segment.trackId || track.kind !== 'audio') throw new HumanVariantObservationError('Choose a current comp segment on its audio track.');
          let operation: ReturnType<typeof audioCompRemoval>;
          try {
            const original = captureAudioCompRemoval(branch!.current, track.id, segment.id);
            operation = audioCompRemoval(branch!.current, original);
          } catch (error) {
            throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error));
          }
          return { ...editHeader(main.id, 'human-variant-comp-segment-remove', 'Remove variant audio comp segment: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'edit-comp-segment-take-lane') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the audio comp take lane.', branch => {
          const expected = request.expectedCompSegment;
          const segment = branch && Object.hasOwn(branch.current.compSegments, expected.segmentId) ? branch.current.compSegments[expected.segmentId] : undefined;
          if (!segment || segment.id !== expected.segmentId || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision) throw new HumanVariantObservationError('Variant comp segment changed. Compare the current variant before editing its take lane.');
          const track = Object.hasOwn(branch!.current.tracks, segment.trackId) ? branch!.current.tracks[segment.trackId] : undefined;
          const originalLane = Object.hasOwn(branch!.current.takeLanes, segment.takeLaneId) ? branch!.current.takeLanes[segment.takeLaneId] : undefined;
          const target = request.expectedTakeLane, lane = Object.hasOwn(branch!.current.takeLanes, target.takeLaneId) ? branch!.current.takeLanes[target.takeLaneId] : undefined;
          if (!track || track.id !== segment.trackId || track.kind !== 'audio' || !originalLane || originalLane.id !== segment.takeLaneId || originalLane.trackId !== track.id) throw new HumanVariantObservationError('Choose a current audio comp segment on its existing take lane.');
          if (!lane || lane.id !== target.takeLaneId || lane.createdAt !== target.createdAt || lane.revision !== target.revision || lane.trackId !== track.id) throw new HumanVariantObservationError('Choose a compared existing take lane on this audio track.');
          if (lane.id === segment.takeLaneId) throw new HumanVariantObservationError('Choose a different take lane for this existing audio comp segment.');
          let operation: ReturnType<typeof audioCompRange>;
          try {
            const original = captureAudioCompRange(branch!.current, track.id, segment.id);
            operation = audioCompRange(branch!.current, original, lane.id, segment.startTick, segment.endTick);
          } catch (error) {
            throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error));
          }
          return { ...editHeader(main.id, 'human-variant-comp-segment-take-lane', 'Edit variant audio comp take lane: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'edit-comp-segment-range') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the audio comp range.', branch => {
          const expected = request.expectedCompSegment;
          const segment = branch && Object.hasOwn(branch.current.compSegments, expected.segmentId) ? branch.current.compSegments[expected.segmentId] : undefined;
          if (!segment || segment.id !== expected.segmentId || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision) throw new HumanVariantObservationError('Variant comp segment changed. Compare the current variant before editing its range.');
          const track = Object.hasOwn(branch!.current.tracks, segment.trackId) ? branch!.current.tracks[segment.trackId] : undefined;
          const lane = Object.hasOwn(branch!.current.takeLanes, segment.takeLaneId) ? branch!.current.takeLanes[segment.takeLaneId] : undefined;
          if (!track || track.id !== segment.trackId || track.kind !== 'audio' || !lane || lane.id !== segment.takeLaneId || lane.trackId !== track.id) throw new HumanVariantObservationError('Choose a current audio comp segment on its existing take lane.');
          if (segment.startTick === request.startTick && segment.endTick === request.endTick) throw new HumanVariantObservationError('Choose a different range for this existing audio comp segment.');
          let operation: ReturnType<typeof audioCompRange>;
          try {
            const original = captureAudioCompRange(branch!.current, track.id, segment.id);
            operation = audioCompRange(branch!.current, original, lane.id, request.startTick, request.endTick);
          } catch (error) {
            throw new HumanVariantObservationError(error instanceof Error ? error.message : String(error));
          }
          return { ...editHeader(main.id, 'human-variant-comp-segment-range', 'Edit variant audio comp range: ' + variant.name), operations: [operation] };
        });
      }
      if (request.action === 'edit-take-lane-clip-order') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the take lane clip order.', branch => {
          const expected = request.expectedTakeLane;
          const lane = branch && Object.prototype.hasOwnProperty.call(branch.current.takeLanes, expected.takeLaneId) ? branch.current.takeLanes[expected.takeLaneId] : undefined;
          if (!lane || lane.id !== expected.takeLaneId || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision) throw new HumanVariantObservationError('Variant take lane changed. Compare the current variant before editing its clip order.');
          const track = Object.prototype.hasOwnProperty.call(branch!.current.tracks, lane.trackId) ? branch!.current.tracks[lane.trackId] : undefined;
          if (!track || track.id !== lane.trackId || !['audio', 'instrument'].includes(track.kind)) throw new HumanVariantObservationError('Variant take lane track changed or is unsupported. Compare again before editing its clip order.');
          if (!sameVariantTakeLaneClipMembers(lane.clipIds, request.clipIds) || lane.clipIds.every((id, index) => id === request.clipIds[index])) throw new HumanVariantObservationError('Choose a different order of the same existing take lane clips.');
          return { ...editHeader(main.id, 'human-variant-take-lane-clip-order', 'Edit variant take lane clip order: ' + variant.name), operations: [{ kind: 'take-lane.update', laneId: lane.id, changes: { clipIds: [...request.clipIds] }, expectedRevision: expected.revision, expectedTrackId: lane.trackId, expectedCreatedAt: expected.createdAt }] };
        });
      }
      if (request.action === 'edit-clip-warp-marker') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing an audio warp marker.', branch => {
          const expected = request.expectedClip, expectedMarker = request.expectedWarpMarker;
          const clip = branch && Object.prototype.hasOwnProperty.call(branch.current.clips, expected.clipId) ? branch.current.clips[expected.clipId] : undefined;
          if (!clip || clip.kind !== 'audio' || clip.id !== expected.clipId || clip.createdAt !== expected.createdAt || clip.revision !== expected.revision || !Array.isArray(clip.warpMarkers)) throw new HumanVariantObservationError('Variant clip changed. Compare the current variant before editing its warp markers.');
          const matches = clip.warpMarkers.filter(marker => marker?.id === expectedMarker.warpMarkerId), marker = matches[0];
          if (matches.length !== 1 || marker.createdAt !== expectedMarker.createdAt || marker.revision !== expectedMarker.revision) throw new HumanVariantObservationError('Variant warp marker changed. Compare again and choose an existing marker.');
          const warpMarkers = clip.warpMarkers.map(value => value.id === marker.id ? { ...value, sourceSample: request.sourceSample, projectTick: request.projectTick } : { ...value });
          return { ...editHeader(main.id, 'human-variant-clip-warp-marker', 'Edit variant audio warp marker: ' + variant.name), operations: [{ kind: 'clip.update', clipId: clip.id, changes: { warpMarkers }, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'delete-section') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing the section.', branch => {
          const expected = request.expectedSection;
          const section = branch && Object.prototype.hasOwnProperty.call(branch.current.sections, expected.sectionId) ? branch.current.sections[expected.sectionId] : undefined;
          if (!section || section.id !== expected.sectionId || section.createdAt !== expected.createdAt || section.revision !== expected.revision) throw new HumanVariantObservationError('Variant section changed. Compare the current variant before removing it.');
          return { ...editHeader(main.id, 'human-variant-section-delete', `Remove variant section: ${variant.name}`), operations: [{ kind: 'section.delete', sectionId: section.id, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'add-section') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding a section.', () => {
          const section = { ...entityBase('section', HUMAN_ACTOR), name: request.name, color: request.color, startTick: request.startTick, endTick: request.endTick };
          return { ...editHeader(main.id, 'human-variant-section-add', 'Add variant section: ' + variant.name), operations: [{ kind: 'section.add', section }] };
        });
      }
      if (request.action === 'add-marker') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding a marker.', () => {
          const marker = { ...entityBase('marker', HUMAN_ACTOR), name: request.name, kind: request.kind, color: request.color, tick: request.tick, ...(request.endTick === null ? {} : { endTick: request.endTick }) };
          return { ...editHeader(main.id, 'human-variant-marker-add', 'Add variant marker: ' + variant.name), operations: [{ kind: 'marker.add', marker }] };
        });
      }
      if (request.action === 'delete-marker') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing the marker.', branch => {
          const expected = request.expectedMarker;
          const marker = branch && Object.prototype.hasOwnProperty.call(branch.current.markers, expected.markerId) ? branch.current.markers[expected.markerId] : undefined;
          if (!marker || marker.id !== expected.markerId || marker.createdAt !== expected.createdAt || marker.revision !== expected.revision) throw new HumanVariantObservationError('Variant marker changed. Compare the current variant before removing it.');
          return { ...editHeader(main.id, 'human-variant-marker-delete', `Remove variant marker: ${variant.name}`), operations: [{ kind: 'marker.delete', markerId: marker.id, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'edit-settings') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing project settings.', () => {
          return { ...editHeader(main.id, 'human-variant-settings', `Edit variant project settings: ${variant.name}`), operations: [{ kind: 'project.settings.update', changes: request.settings }] };
        });
      }
      if (request.action === 'edit-project-name') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing the project name.', branch => {
          if (!branch) throw new HumanVariantObservationError('Variant project name is unavailable. Compare the current variant before editing the project name.');
          return { ...editHeader(main.id, 'human-variant-project-name', `Edit variant project name: ${variant.name}`), operations: [{ kind: 'project.rename', name: request.name, expectedName: branch.current.name }] };
        });
      }
      if (request.action === 'edit-lyrics') {
        assertComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing lyrics.');
        const edit: ProjectTransaction = { ...editHeader(main.id, 'human-variant-lyrics', `Edit variant lyrics: ${variant.name}`), operations: [{ kind: 'lyrics.set', lyrics: request.lyrics }] };
        return await this.installComparedEdit(request, main, variant, () => edit);
      }
      if (request.action === 'add-tempo') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding tempo.', () => {
          const event = { ...entityBase('tempo', HUMAN_ACTOR), tick: request.tick, bpm: request.bpm, curve: request.curve };
          return { ...editHeader(main.id, 'human-variant-tempo-add', `Add variant tempo point: ${variant.name}`), operations: [{ kind: 'tempo.upsert', event }] };
        });
      }
      if (request.action === 'delete-tempo') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing tempo.', branch => {
          const expected = request.expectedTempoEvent;
          const event = branch && Object.prototype.hasOwnProperty.call(branch.current.tempoEvents, expected.eventId) ? branch.current.tempoEvents[expected.eventId] : undefined;
          if (!event || event.id !== expected.eventId || event.createdAt !== expected.createdAt || event.revision !== expected.revision) throw new HumanVariantObservationError('Variant tempo event changed. Compare the current variant before removing tempo.');
          return { ...editHeader(main.id, 'human-variant-tempo-delete', `Remove variant tempo point: ${variant.name}`), operations: [{ kind: 'tempo.delete', eventId: event.id, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'add-meter') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before adding meter.', () => {
          const event = { ...entityBase('meter', HUMAN_ACTOR), tick: request.tick, numerator: request.numerator, denominator: request.denominator };
          return { ...editHeader(main.id, 'human-variant-meter-add', `Add variant meter point: ${variant.name}`), operations: [{ kind: 'meter.upsert', event }] };
        });
      }
      if (request.action === 'delete-meter') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before removing meter.', branch => {
          const expected = request.expectedMeterEvent;
          const event = branch && Object.prototype.hasOwnProperty.call(branch.current.timeSignatureEvents, expected.eventId) ? branch.current.timeSignatureEvents[expected.eventId] : undefined;
          if (!event || event.id !== expected.eventId || event.createdAt !== expected.createdAt || event.revision !== expected.revision) throw new HumanVariantObservationError('Variant meter event changed. Compare the current variant before removing meter.');
          return { ...editHeader(main.id, 'human-variant-meter-delete', `Remove variant meter point: ${variant.name}`), operations: [{ kind: 'meter.delete', eventId: event.id, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'edit-meter') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing meter.', branch => {
          const expected = request.expectedMeterEvent;
          const event = branch && Object.prototype.hasOwnProperty.call(branch.current.timeSignatureEvents, expected.eventId) ? branch.current.timeSignatureEvents[expected.eventId] : undefined;
          if (!event || event.id !== expected.eventId || event.createdAt !== expected.createdAt || event.revision !== expected.revision) throw new HumanVariantObservationError('Variant meter event changed. Compare the current variant before editing meter.');
          if (request.tick !== undefined && request.tick !== 0 && event.tick === 0 && !branch!.current.timeSignatureOrder.some(id => id !== event.id && branch!.current.timeSignatureEvents[id]?.tick === 0)) throw new HumanVariantObservationError('Keep a point at tick zero. Move another point to zero first.');
          return { ...editHeader(main.id, 'human-variant-meter', `Edit variant meter: ${variant.name}`), operations: [{ kind: 'meter.upsert', event: { ...event, numerator: request.numerator, denominator: request.denominator, tick: request.tick ?? event.tick }, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'edit-tempo') {
        return await this.commitComparedEdit(request, main, variant, 'Variant comparison changed. Compare the current variant before editing tempo.', branch => {
          const expected = request.expectedTempoEvent;
          const event = branch && Object.prototype.hasOwnProperty.call(branch.current.tempoEvents, expected.eventId) ? branch.current.tempoEvents[expected.eventId] : undefined;
          if (!event || event.id !== expected.eventId || event.createdAt !== expected.createdAt || event.revision !== expected.revision) throw new HumanVariantObservationError('Variant tempo event changed. Compare the current variant before editing tempo.');
          if (request.tick !== undefined && request.tick !== 0 && event.tick === 0 && !branch!.current.tempoOrder.some(id => id !== event.id && branch!.current.tempoEvents[id]?.tick === 0)) throw new HumanVariantObservationError('Keep a point at tick zero. Move another point to zero first.');
          return { ...editHeader(main.id, 'human-variant-tempo', `Edit variant tempo: ${variant.name}`), operations: [{ kind: 'tempo.upsert', event: { ...event, bpm: request.bpm, curve: request.curve ?? event.curve, tick: request.tick ?? event.tick }, expectedRevision: expected.revision }] };
        });
      }
      if (request.action === 'merge') {
        const capture = request.expectedComparison;
        if (capture.projectId !== main.id || capture.projectRevision !== request.expectedProject.revision || capture.variantId !== variant.id || capture.variantRevision !== request.expectedVariant.revision) throw new HumanVariantObservationError('Variant comparison changed. Compare the current variant before merging.');
        return { kind: 'edit', result: request.selection ? await this.mergeSelectedHumanBranch(variant.id, capture, request.selection) : await this.mergeBranch(variant.id, HUMAN_ACTOR, capture) };
      }
      const result = await this.applyDerived(main.id, current => {
        assertHumanVariantProject(current, request.expectedProject); const observed = assertHumanVariant(current, request.expectedVariant);
        return { id: createId('tx'), clientOperationId: createId('human-variant'), projectId: current.id, actor: HUMAN_ACTOR, label: `${request.action === 'rename' ? 'Rename' : 'Discard'} variant: ${observed.name}`, createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'variant.update', variantId: observed.id, changes: request.action === 'rename' ? { name: request.name } : { status: 'discarded' }, expectedRevision: request.expectedVariant.revision, expectedCreatedAt: request.expectedVariant.createdAt, expectedStatus: request.expectedVariant.status }] };
      }, HUMAN_ACTOR);
      if (request.action === 'discard' && result.status === 'committed') this.branches.delete(variant.id);
      return { kind: 'edit', result };
    } catch (error) {
      if (error instanceof HumanVariantObservationError) return { kind: 'edit', result: { status: 'conflict', message: error.message, conflict: { retryable: false } } };
      return { kind: 'edit', result: { status: 'engine-error', message: 'Variant action was not confirmed. Check the current values before retrying.', conflict: { retryable: false } } };
    }
  }

  /** The shared steps of every table-driven MIDI note group edit (see human-variant-midi-note-group-edits.ts). */
  private async editHumanVariantMidiNoteGroup(request: MidiNoteGroupEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = MIDI_NOTE_GROUP_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && spec.build(branch.current);
      if (!branch || !context || JSON.stringify(context) !== JSON.stringify(spec.expected(request))) throw new HumanVariantObservationError(spec.changed);
      const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
      if (!track || !clip || clip.kind !== 'midi' || !spec.eligible(context, request.expectedTrack, request.expectedClip, request.noteIds)) throw new HumanVariantObservationError(spec.slot);
      let preview: ReturnType<MidiNoteGroupEdit['preview']>;
      try { preview = spec.preview(clip, request); }
      catch { throw new HumanVariantObservationError(spec.invalid); }
      if (spec.unchanged !== undefined && !preview.changedCount) throw new HumanVariantObservationError(spec.unchanged);
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: spec.operations(clip, request, preview) };
      if (spec.identities?.conflicts(edit, clip, request)) throw new HumanVariantObservationError(spec.identities.conflict);
      return edit;
    });
  }

  /** The shared steps of every table-driven MIDI event edit (see human-variant-midi-event-group-edits.ts). */
  private async editHumanVariantMidiEventGroup(request: MidiEventGroupEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = MIDI_EVENT_GROUP_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && spec.build(branch.current);
      if (!branch || !context || JSON.stringify(context) !== JSON.stringify(spec.expected(request))) throw new HumanVariantObservationError(spec.changed);
      const track = context.tracks[request.expectedTrack.id], clip = context.clips[request.expectedClip.id];
      if (!track || !clip || clip.kind !== 'midi' || !spec.eligible(context, request.expectedTrack, request.expectedClip, request.eventKind, request.eventIds)
        || (spec.destination !== undefined && !spec.destination(clip, request))) throw new HumanVariantObservationError(spec.slot);
      let preview: ReturnType<MidiEventGroupEdit['preview']>;
      if (spec.invalid === undefined) preview = spec.preview(clip, request);
      else {
        try { preview = spec.preview(clip, request); }
        catch { throw new HumanVariantObservationError(spec.invalid); }
      }
      if (spec.unchanged !== undefined && !preview.changedCount) throw new HumanVariantObservationError(spec.unchanged);
      const timestamp = nowIso(), allocated = new Set([...Object.keys(clip.controls), ...Object.keys(clip.pitchBends)]), copies = spec.copies;
      const base = (prefix: string) => {
        if (copies === undefined) throw new Error('Only an edit that adds copies allocates event identities.');
        const id = createId(prefix);
        if (allocated.has(id)) throw new HumanVariantObservationError(copies);
        allocated.add(id);
        return { id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id };
      };
      const operations = spec.operations(clip, request, preview, base);
      return { ...editHeader(main.id, spec.operationId, spec.label + variant.name, timestamp), operations };
    });
  }

  /** The shared steps of every table-driven Drum Rack pad property edit (see human-variant-drum-rack-edits.ts). */
  private async editHumanVariantDrumPadProperty(request: DrumPadPropertyEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = DRUM_PAD_PROPERTY_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
      if (!context || JSON.stringify(context) !== JSON.stringify(spec.expected(request))) throw new HumanVariantObservationError(spec.changed);
      const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote);
      if (!device || !rack || !pad || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !spec.eligible(context, device, request.padNote)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note on the declared owner.');
      for (const [refuses, message] of spec.guards) if (refuses(pad, request, device)) throw new HumanVariantObservationError(message);
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.map(original => original.note === request.padNote ? spec.pad(original, request, device) : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
      return edit;
    });
  }

  /** The shared steps of every table-driven Drum Rack velocity-layer property edit (see human-variant-drum-rack-edits.ts). */
  private async editHumanVariantDrumLayerProperty(request: DrumLayerPropertyEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = DRUM_LAYER_PROPERTY_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
      if (!context || JSON.stringify(context) !== JSON.stringify(spec.expected(request))) throw new HumanVariantObservationError(spec.changed);
      const device = context.devices.find(original => original.id === request.expectedDevice.id), rack = device?.drumRack, pad = rack?.pads.find(pad => pad.note === request.padNote), layer = pad?.velocityLayers?.[request.layerIndex];
      if (!device || !rack || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(request.expectedLayer) || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(pad) !== JSON.stringify(request.expectedPad) || !spec.eligible(context, device, request.padNote, request.layerIndex)) throw new HumanVariantObservationError('Choose one captured configured Drum Rack and its original recorded pad note and velocity-layer position on the declared owner.');
      for (const [refuses, message] of spec.guards) if (refuses(layer, request, device)) throw new HumanVariantObservationError(message);
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: [{ kind: 'device.update', deviceId: device.id, changes: { drumRack: { ...rack, pads: rack.pads.map(original => original.note === request.padNote ? { ...original, velocityLayers: original.velocityLayers!.map((layer, slot) => slot === request.layerIndex ? spec.layer(layer, request, device) : layer) } : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt }] };
      return edit;
    });
  }

  /** The shared steps of every table-driven Sampler key-zone property edit (see human-variant-sampler-zone-edits.ts). */
  private async editHumanVariantSamplerZoneProperty(request: SamplerZonePropertyEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = SAMPLER_ZONE_PROPERTY_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && buildHumanVariantDeviceBypassEditContext(branch.current);
      if (!context || JSON.stringify(context) !== JSON.stringify(spec.expected(request))) throw new HumanVariantObservationError(spec.changed);
      const device = context.devices.find(original => original.id === request.expectedDevice.id), sampler = device?.sampler, zone = sampler?.keyZones?.[request.zoneIndex];
      if (!device || !sampler || !zone || JSON.stringify(device) !== JSON.stringify(request.expectedDevice) || JSON.stringify(zone) !== JSON.stringify(request.expectedZone) || !spec.eligible(context, device, request.zoneIndex)) throw new HumanVariantObservationError('Choose one captured configured Sampler and its original recorded key-zone slot on the declared owner.');
      for (const [refuses, message] of spec.guards) if (refuses(zone, request, device)) throw new HumanVariantObservationError(message);
      let expectedSamplerSource: Extract<ProjectOperation, { kind: 'device.update' }>['expectedSamplerSource'];
      if (spec.wavSource) {
        const source = branch!.current.assets[zone.assetId];
        if (!source || source.id !== zone.assetId || !['audio', 'audition'].includes(source.kind) || !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(source.mimeType.toLowerCase())) throw new HumanVariantObservationError(spec.wavSource);
        const { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = source;
        expectedSamplerSource = { assetId: source.id, reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } };
      }
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: [{ kind: 'device.update', deviceId: device.id, changes: { sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === request.zoneIndex ? spec.zone(original, request, device) : original) } }, expectedRevision: device.revision, expectedDeviceCreatedAt: device.createdAt, ...(expectedSamplerSource ? { expectedSamplerSource } : {}) }] };
      return edit;
    });
  }

  /** The shared steps of every table-driven SFX deliverable property edit (see human-variant-sfx-deliverable-edits.ts). */
  private async editHumanVariantSfxDeliverable(request: SfxDeliverableEditRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = SFX_DELIVERABLE_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const context = branch && buildHumanVariantSfxDeliverableEditContext(branch.current);
      if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedSfxDeliverableEdit)) throw new HumanVariantObservationError(spec.changed);
      const deliverable = context.deliverables.find(original => original.id === request.expectedDeliverable.id);
      if (!deliverable || JSON.stringify(deliverable) !== JSON.stringify(request.expectedDeliverable)) throw new HumanVariantObservationError('Choose one captured original SFX deliverable.');
      for (const [refuses, message] of spec.guards) if (refuses(deliverable, request)) throw new HumanVariantObservationError(message);
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: [{ kind: 'sfx-deliverable.update', deliverableId: deliverable.id, changes: spec.changes(deliverable, request), expectedRevision: deliverable.revision } as ProjectOperation] };
      return edit;
    });
  }

  /** The shared steps of every table-driven track, clip, section and marker property edit (see human-variant-frame-edits.ts). */
  private async editHumanVariantFrameProperty(request: FramePropertyRequest, main: AIMuseProject, variant: Variant): Promise<HumanVariantResponse> {
    const spec = FRAME_PROPERTY_EDITS[request.action];
    return await this.commitComparedEdit(request, main, variant, spec.stale, branch => {
      const expected = (request as Record<string, any>)[spec.expectedKey], entities = branch?.current[spec.collection] as Record<Id, any> | undefined;
      const entity = branch && Object.prototype.hasOwnProperty.call(entities, expected[spec.idKey]) ? entities![expected[spec.idKey]] : undefined;
      if (!entity || (spec.requiredKind !== undefined && entity.kind !== spec.requiredKind) || entity.id !== expected[spec.idKey] || entity.createdAt !== expected.createdAt || entity.revision !== expected.revision) throw new HumanVariantObservationError(spec.changed);
      const edit: ProjectTransaction = { ...editHeader(main.id, spec.operationId, spec.label + variant.name),
        operations: [{ kind: spec.operationKind, [spec.operationIdKey]: entity.id, changes: spec.changes(entity, request), expectedRevision: expected.revision } as ProjectOperation] };
      return edit;
    });
  }

  private commitComparedEdit(request: ComparedEdit, main: AIMuseProject, variant: Variant, stale: string,
    prepare: PrepareComparedEdit): Promise<HumanVariantResponse> {
    assertComparedEdit(request, main, variant, stale);
    return this.installComparedEdit(request, main, variant, prepare);
  }

  // Acquire in one order. Build from the locked branch, then check the full
  // observation again at apply and after preparation before publishing it.
  private async installComparedEdit(request: ComparedEdit, main: AIMuseProject, variant: Variant,
    prepare: PrepareComparedEdit): Promise<HumanVariantResponse> {
    const result = await this.mutateProject('branch:' + variant.id, () => this.mutateProject(main.id, async () => {
      const branch = await this.loadBranch(variant.id);
      return this.applyBranchUnlocked(variant.id, prepare(branch), HUMAN_ACTOR, request);
    }));
    return { kind: 'edit', result };
  }

  async getBranch(variantId: Id): Promise<AIMuseProject | undefined> { const value = await this.loadBranch(variantId); return value ? clone(value.current) : undefined; }

  async applyBranch(variantId: Id, rawTransaction: ProjectTransaction, actor: Actor): Promise<ApplyTransactionResponse> {
    return this.mutateProject(`branch:${variantId}`, () => this.applyBranchUnlocked(variantId, rawTransaction, actor));
  }

  private async applyBranchUnlocked(variantId: Id, rawTransaction: ProjectTransaction, actor: Actor, humanObservation?: ComparedEdit): Promise<ApplyTransactionResponse> {
    if (hasTrackBounceOriginWrite((rawTransaction as { operations?: unknown } | null)?.operations)) return trackBounceOriginWriteRefusal();
    if (hasVariantRenderOriginWrite((rawTransaction as { operations?: unknown } | null)?.operations)) return renderOriginWriteRefusal();
    const branch = await this.loadBranch(variantId); if (!branch) return { status: 'conflict', message: 'Branch is unavailable.', conflict: { retryable: false } }; const main = this.projects.get(rawTransaction.projectId); const variant = main?.variants[variantId]; if (!main || !variant || variant.status !== 'active') return { status: 'conflict', message: 'Branch is not active.', conflict: { retryable: false } };
    const references = this.branchSnapshotReferences(variantId);
    if (!references || references.projectId !== main.id || references.snapshotBinding !== branch.snapshotBinding) return { status: 'conflict', message: 'Branch snapshot references changed. Observe the current variant before retrying.', conflict: { retryable: false } };
    const observationGuard = humanObservation ? (): ApplyTransactionResponse | undefined => {
      try {
        const current = this.projects.get(main.id); assertHumanVariantProject(current, humanObservation.expectedProject); assertHumanVariant(current, humanObservation.expectedVariant);
        if (!this.matchesVariantComparison(current, variantId, branch, humanObservation.expectedComparison)) throw new HumanVariantObservationError(`Variant comparison changed. Compare the current variant before editing ${comparisonSubject[humanObservation.action]}.`);
        return undefined;
      } catch (cause) { return { status: 'conflict', message: cause instanceof Error ? cause.message : 'Variant observation changed.', conflict: { retryable: false } }; }
    } : undefined;
    const observationConflict = observationGuard?.(); if (observationConflict) return observationConflict;
    const compatibilityWrite = passiveCompatibilityWrite((rawTransaction as { operations?: unknown } | null)?.operations);
    if (compatibilityWrite) return { status: 'conflict', message: `${compatibilityWrite} is retained only to read and recover already-authored project data; live branch mutations cannot write historical generation metadata.`, conflict: { retryable: false } };
    let transaction: ProjectTransaction; try { transaction = validateTransaction(rawTransaction); } catch (error) { return { status: 'conflict', message: error instanceof Error ? error.message : String(error), conflict: { retryable: false } }; }
    if (branch.operationIds.has(transaction.clientOperationId)) return { status: 'duplicate', revision: branch.operationIds.get(transaction.clientOperationId), message: 'This branch operation was already committed.' };
    try {
      const reduced = applyProjectTransaction(branch.current, transaction, { authenticatedActor: actor, maxOperations: 512 }); const data = Buffer.from(`${JSON.stringify(reduced.project)}\n`); const sha256 = createHash('sha256').update(data).digest('hex'); const path = join(this.options.checkpointRoot, `${sha256}.json`); await atomicWriteFile(path, data, (bytes) => { migrateProject(JSON.parse(bytes.toString('utf8'))); }); const asset: MediaAsset = { revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: actor.id, updatedBy: actor.id, id: createId('asset'), kind: 'checkpoint', name: `${variant.name} r${reduced.project.revision}.json`, mimeType: 'application/vnd.aimuse.branch+json', sha256, byteLength: data.byteLength, storage: 'managed-cache', externalPath: path, source: 'system' };
      const metadataTx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('branch-snapshot'), projectId: main.id, actor, label: `Update branch: ${variant.name}`, createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }, { kind: 'variant.update', variantId, changes: { snapshotAssetId: asset.id, projectRevision: reduced.project.revision }, expectedRevision: variant.revision, expectedCreatedAt: variant.createdAt, expectedStatus: 'active' }], checkpointPolicy: 'none' }; const committed = humanObservation ? await this.applyUnlocked(metadataTx, actor, true, observationGuard) : await this.apply(metadataTx, actor, true); if (committed.status !== 'committed') return committed;
      this.assetSources.set(asset.id, path);
      const committedReferences = this.branchSnapshotReferences(variantId);
      if (committedReferences && committedReferences.variantRevision === variant.revision + 1 && committedReferences.baseBinding === references.baseBinding && committedReferences.projectRevision === reduced.project.revision && committedReferences.currentAsset.id === asset.id && committedReferences.currentAsset.sha256 === sha256 && committedReferences.currentAsset.byteLength === data.byteLength && committedReferences.currentPath === path) {
        branch.current = reduced.project; branch.snapshotBinding = committedReferences.snapshotBinding; branch.operationIds.set(transaction.clientOperationId, reduced.project.revision); if (branch.operationIds.size > 20_000) branch.operationIds.delete(branch.operationIds.keys().next().value!);
      } else this.branches.delete(variantId);
      return { status: 'committed', revision: reduced.project.revision, transactionId: reduced.transaction.id };
    } catch (error) { if (error instanceof TransactionConflictError) return { status: 'conflict', message: error.message, conflict: { operationIndex: error.conflict.operationIndex, entityId: error.conflict.entityId, expectedRevision: error.conflict.expectedRevision, actualRevision: error.conflict.actualRevision, retryable: error.conflict.retryable } }; return { status: 'engine-error', message: error instanceof Error ? error.message : String(error), conflict: { retryable: true } }; }
  }

  async compareBranch(variantId: Id): Promise<{ variantId: Id; changes: Record<string, { added: number; removed: number; changed: number }>; rootChanges: Record<typeof BRANCH_ROOT_FIELDS[number], BranchRootChange>; comparisonCapture: VariantComparisonCapture; conflicts: string[] }> {
    const branch = await this.loadBranch(variantId); if (!branch) throw new Error('Branch is unavailable.'); const main = this.projects.get(branch.current.id); if (!main) throw new Error('Project is not open.'); const changes: Record<string, { added: number; removed: number; changed: number }> = {}; const conflicts: string[] = [];
    const references = this.branchSnapshotReferences(variantId); const variant = main.variants[variantId];
    if (!references || !variant || references.projectId !== main.id || references.snapshotBinding !== branch.snapshotBinding) throw new Error('Branch snapshot references changed. Observe the current variant before retrying.');
    const rootChanges = {} as Record<typeof BRANCH_ROOT_FIELDS[number], BranchRootChange>;
    for (const field of BRANCH_ROOT_FIELDS) {
      const base = branch.base[field]; const current = main[field]; const proposed = branch.current[field];
      const branchChanged = !sameContent(proposed, base); const mainChanged = !sameContent(current, base);
      const conflict = branchChanged && mainChanged && !sameContent(current, proposed);
      rootChanges[field] = { branchChanged, mainChanged, conflict };
      if (conflict) conflicts.push(field);
    }
    for (const field of ENTITY_MAPS) { const base = branch.base[field] as Record<string, unknown>; const current = main[field] as Record<string, unknown>; const proposed = branch.current[field] as Record<string, unknown>; let added = 0; let removed = 0; let changed = 0; for (const id of new Set([...Object.keys(base), ...Object.keys(proposed)])) { if (!(id in base)) added += 1; else if (!(id in proposed)) removed += 1; else if (!sameContent(base[id], proposed[id])) changed += 1; if (!sameContent(current[id], base[id]) && !sameContent(proposed[id], base[id]) && !sameContent(current[id], proposed[id])) conflicts.push(`${field}.${id}`); } changes[field] = { added, removed, changed }; }
    return { variantId, changes, rootChanges, comparisonCapture: captureVariantComparison(main, variant, branch), conflicts };
  }

  private async mergeSelectedHumanBranch(variantId: Id, capture: VariantComparisonCapture, selection: VariantMergeSelection): Promise<ApplyTransactionResponse & { conflicts?: string[] }> {
    const owner = this.projects.get(capture.projectId);
    return this.mutateProject('branch:' + variantId, () => this.mutateProject(capture.projectId, () => {
      if (this.projects.get(capture.projectId) !== owner) return Promise.resolve<ApplyTransactionResponse>({ status: 'conflict', message: 'Variant comparison is stale. Compare the current variant before merging.', conflict: { retryable: false } });
      return this.mergeBranchUnlocked(variantId, HUMAN_ACTOR, capture, selection);
    }));
  }

  async mergeBranch(variantId: Id, actor: Actor = HUMAN_ACTOR, expectedComparison?: VariantComparisonCapture): Promise<ApplyTransactionResponse & { conflicts?: string[] }> {
    let captured: VariantComparisonCapture | undefined;
    if (expectedComparison !== undefined) {
      const parsed = VariantComparisonCaptureSchema.safeParse(expectedComparison);
      if (!parsed.success) return { status: 'conflict', message: 'Invalid variant comparison capture.', conflict: { retryable: false } };
      captured = parsed.data;
    }
    const main = [...this.projects.values()].find((project) => project.variants[variantId]);
    if (!main) return { status: 'conflict', message: 'Branch is unavailable.', conflict: { retryable: false } };
    return this.mutateProject(main.id, () => this.mergeBranchUnlocked(variantId, actor, captured));
  }

  private matchesVariantComparison(project: AIMuseProject, variantId: Id, branch: BranchState, expected: VariantComparisonCapture): boolean {
    const references = this.branchSnapshotReferences(variantId); const variant = project.variants[variantId];
    if (this.projects.get(project.id) !== project || !references || !variant || references.projectId !== project.id || references.snapshotBinding !== branch.snapshotBinding) return false;
    return expected.projectId === project.id && expected.projectRevision === project.revision && expected.variantId === variantId && expected.variantRevision === variant.revision && expected.stateSha256 === captureVariantComparison(project, variant, branch).stateSha256;
  }

  private async mergeBranchUnlocked(variantId: Id, actor: Actor = HUMAN_ACTOR, expectedComparison?: VariantComparisonCapture, selection?: VariantMergeSelection): Promise<ApplyTransactionResponse & { conflicts?: string[] }> {
    const branch = await this.loadBranch(variantId); if (!branch) return { status: 'conflict', message: 'Branch is unavailable.', conflict: { retryable: false } }; const current = this.projects.get(branch.current.id); const variant = current?.variants[variantId]; if (!current || !variant || variant.status !== 'active') return { status: 'conflict', message: 'Branch is not active.', conflict: { retryable: false } }; let next = clone(current); const conflicts: string[] = [];
    if (selection) {
      const plan = planSelectedVariantMerge(branch.base, current, branch.current, selection, HUMAN_ACTOR, nowIso());
      if (plan.status === 'conflict') return { status: 'conflict', message: plan.message, conflict: { retryable: false }, conflicts: plan.conflicts };
      next = plan.project;
    } else {
      const mergeRoot = (field: string, base: unknown, human: unknown, proposed: unknown): unknown => { if (sameContent(human, base)) return clone(proposed); if (sameContent(proposed, base) || sameContent(human, proposed)) return clone(human); conflicts.push(field); return clone(human); };
      next.name = mergeRoot('name', branch.base.name, current.name, branch.current.name) as string; next.settings = mergeRoot('settings', branch.base.settings, current.settings, branch.current.settings) as AIMuseProject['settings']; next.lyrics = mergeRoot('lyrics', branch.base.lyrics, current.lyrics, branch.current.lyrics) as string;
      for (const field of ORDER_FIELDS) (next as unknown as Record<string, unknown>)[field] = mergeRoot(field, branch.base[field], current[field], branch.current[field]);
      for (const field of ENTITY_MAPS) { const destination = (next as unknown as Record<string, Record<string, unknown>>)[field]; const base = branch.base[field] as Record<string, unknown>; const human = current[field] as Record<string, unknown>; const proposed = branch.current[field] as Record<string, unknown>; for (const id of new Set([...Object.keys(base), ...Object.keys(human), ...Object.keys(proposed)])) { if (sameContent(human[id], base[id])) { if (proposed[id] === undefined) delete destination[id]; else { const value = clone(proposed[id]) as Record<string, unknown>; if (base[id] !== undefined) { value.revision = Number((human[id] as { revision?: number } | undefined)?.revision ?? (base[id] as { revision?: number }).revision ?? 0) + 1; value.updatedAt = nowIso(); value.updatedBy = actor.id; } destination[id] = value; } } else if (!sameContent(proposed[id], base[id]) && !sameContent(human[id], proposed[id])) conflicts.push(`${field}.${id}`); } }
    }
    if (conflicts.length) return { status: 'conflict', message: 'Branch and main both changed the same project fields.', conflict: { retryable: false }, conflicts: [...new Set(conflicts)] };
    const label = selection ? ('Merge selected variant changes: ' + variant.name).slice(0, 500) : `Merge branch: ${variant.name}`;
    const before = clone(current); next.revision = current.revision + 1; next.updatedAt = nowIso(); next.dirty = true; next.projectPath = current.projectPath; next.variants[variantId] = { ...next.variants[variantId], status: selection ? 'active' : 'merged', revision: next.variants[variantId].revision + 1, updatedAt: nowIso(), updatedBy: actor.id }; next.activity.push({ id: createId('activity'), actor: clone(actor), label, status: 'committed', createdAt: nowIso(), revision: next.revision });
    try {
      const installable = preservePassiveCompatibility(current, next);
      const protectedChange = this.changedLockConflict(current, installable, actor);
      if (protectedChange) return protectedChange;
      if (expectedComparison && !this.matchesVariantComparison(current, variantId, branch, expectedComparison)) return { status: 'conflict', message: 'Variant comparison is stale. Compare the current variant before merging.', conflict: { retryable: false } };
      return await this.withProjectGraph<ApplyTransactionResponse>(async () => {
        await this.options.audio.prepareProject(installable);
        const lateConflict = this.changedLockConflict(current, installable, actor);
        if (lateConflict) { await this.options.audio.abortPreparedProject(installable); return lateConflict; }
        if (expectedComparison && !this.matchesVariantComparison(current, variantId, branch, expectedComparison)) { await this.options.audio.abortPreparedProject(installable); return { status: 'conflict', message: 'Variant comparison is stale. Compare the current variant before merging.', conflict: { retryable: false } }; }
        try { await this.options.journal.appendSnapshot(installable); } catch (error) { await this.options.audio.abortPreparedProject(installable); throw error; }
        await this.finishEditGraph(installable); this.projects.set(installable.id, installable);
        const history = this.getHistory(installable.id, actor.id); history.undo.push({ kind: 'snapshot', label, before, after: clone(installable) }); history.redo.length = 0;
        await this.options.trace.append({ version: 1, projectId: installable.id, revision: installable.revision, recordedAt: nowIso(), outcome: 'merge', actor, label, details: { variantId, ...(selection ? { selection: clone(selection) } : {}) } }).catch(() => undefined);
        if (!selection) this.branches.delete(variantId); this.publish(); return { status: 'committed', revision: installable.revision };
      });
    } catch (error) { return { status: 'engine-error', message: error instanceof Error ? error.message : String(error), conflict: { retryable: true } }; }
  }

  async discardBranch(variantId: Id, actor: Actor = HUMAN_ACTOR): Promise<ApplyTransactionResponse> {
    const main = [...this.projects.values()].find((project) => project.variants[variantId]); const variant = main?.variants[variantId];
    if (!main || !variant) return { status: 'conflict', message: 'Branch does not exist.', conflict: { retryable: false } };
    if (variant.status !== 'active') return { status: 'conflict', message: 'Only an active branch can be discarded.', conflict: { retryable: false } };
    const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('branch-discard'), projectId: main.id, actor, label: `Discard branch: ${variant.name}`, createdAt: nowIso(), operations: [{ kind: 'variant.update', variantId, changes: { status: 'discarded' }, expectedRevision: variant.revision, expectedCreatedAt: variant.createdAt, expectedStatus: 'active' }], checkpointPolicy: 'none' };
    const result = await this.apply(tx, actor, true); if (result.status === 'committed') this.branches.delete(variantId); return result;
  }

  private branchSnapshotReferences(variantId: Id): BranchSnapshotReferences | undefined {
    const main = [...this.projects.values()].find((project) => project.variants[variantId]); const variant = main?.variants[variantId]; const checkpoint = variant && main?.checkpoints[variant.baseCheckpointId];
    if (!main || !variant || !checkpoint || variant.status !== 'active') return undefined;
    const baseAsset = main.assets[checkpoint.snapshotAssetId]; const currentAsset = main.assets[variant.snapshotAssetId ?? checkpoint.snapshotAssetId];
    const basePath = this.getAssetSource(main.id, checkpoint.snapshotAssetId); const currentPath = this.getAssetSource(main.id, variant.snapshotAssetId ?? checkpoint.snapshotAssetId);
    if (!baseAsset || !currentAsset || !basePath || !currentPath) return undefined;
    const baseBinding = branchBaseBinding(main.id, variant.createdAt, checkpoint, baseAsset, basePath);
    const snapshotBinding = JSON.stringify({ baseBinding, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision, currentAsset, currentPath });
    return { snapshotBinding, baseBinding, projectId: main.id, variantCreatedAt: variant.createdAt, variantRevision: variant.revision, projectRevision: variant.projectRevision, baseAsset, currentAsset, basePath, currentPath };
  }

  private async loadBranch(variantId: Id): Promise<BranchState | undefined> {
    const references = this.branchSnapshotReferences(variantId);
    if (!references) { this.branches.delete(variantId); return undefined; }
    const cached = this.branches.get(variantId);
    if (cached?.snapshotBinding === references.snapshotBinding) return cached;
    this.branches.delete(variantId);
    const base = await readProjectSnapshot(references.basePath, references.baseAsset, references.projectId);
    const current = await readProjectSnapshot(references.currentPath, references.currentAsset, references.projectId);
    if (this.branchSnapshotReferences(variantId)?.snapshotBinding !== references.snapshotBinding) throw new Error('Branch snapshot references changed while loading. Observe the current variant before retrying.');
    const value = { base, current, operationIds: new Map<string, number>(), snapshotBinding: references.snapshotBinding };
    this.branches.set(variantId, value); return value;
  }

  async open(paths: Array<string | undefined>): Promise<{ opened: Id[]; warnings: string[] }> {
    const opened: Id[] = []; const warnings: string[] = [];
    for (const path of paths) {
      if (!path) { warnings.push('A requested project path was empty.'); continue; }
      try { const loaded = await readProjectFolder(path); await this.mutateProject(loaded.project.id, () => this.withProjectGraph(async () => { this.addProject(loaded.project, false, loaded.fileAudit); opened.push(loaded.project.id); warnings.push(...loaded.warnings); await this.options.journal.compact(loaded.project); })); }
      catch (error) { warnings.push(`${basename(path)}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (opened.length) await this.withProjectGraph(async () => { const project = this.projects.get(opened.at(-1)!); if (project) await this.options.audio.synchronizeProject(project); });
    this.publish(); return { opened, warnings };
  }

  async save(projectId: Id, path?: string, actor: Actor = HUMAN_ACTOR): Promise<{ projectPath: string; warnings: string[]; audit: FileSavedAuditEvent }> {
    return this.mutateProject(projectId, () => this.saveUnlocked(projectId, path, actor));
  }

  private async saveUnlocked(projectId: Id, path: string | undefined, actor: Actor): Promise<{ projectPath: string; warnings: string[]; audit: FileSavedAuditEvent }> {
    const project = this.projects.get(projectId); if (!project) throw new Error('Project is not open.'); const destination = path ?? project.projectPath; if (!destination) throw new Error('A project folder has not been selected.');
    const known = new Map((this.fileAudit.get(projectId) ?? []).map((entry) => [entry.id, entry]));
    for (const source of new Set([project.projectPath, destination].filter((value): value is string => Boolean(value)))) {
      for (const entry of await readProjectFileAudit(source, projectId)) known.set(entry.id, entry);
    }
    const audit: FileSavedAuditEvent = { version: 1, id: createId('file-audit'), type: 'file.saved', projectId, actor: clone(actor), recordedAt: nowIso(), outcome: 'succeeded' };
    const entries = [...known.values(), audit];
    const result = await saveProjectFolder(project, destination, { appVersion: this.options.appVersion, resolveAssetSource: async (asset) => this.resolveAssetSource(project, asset), traceNdjson: await this.options.trace.ndjson(projectId), fileAuditNdjson: `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n` });
    const saved = clone(project); saved.projectPath = result.projectPath; saved.dirty = false;
    try { await this.options.journal.compact(saved); } catch (error) { result.warnings.push(`Project files were saved, but recovery compaction failed: ${error instanceof Error ? error.message : String(error)}`); }
    this.projects.set(projectId, saved); this.fileAudit.set(projectId, entries.map(clone)); this.publish(); return { ...result, audit: clone(audit) };
  }

  async close(projectId: Id, force = false): Promise<{ closed: boolean; reason?: string }> {
    return this.mutateProject(projectId, () => this.closeUnlocked(projectId, force));
  }

  private async closeUnlocked(projectId: Id, force = false): Promise<{ closed: boolean; reason?: string }> {
    const project = this.projects.get(projectId); if (!project) return { closed: true }; if (project.dirty && !force) return { closed: false, reason: 'Project has unsaved changes.' };
    return this.withProjectGraph(async () => {
      await this.options.journal.remove(projectId);
      this.projects.delete(projectId); this.histories.delete(projectId); this.operationIds.delete(projectId); this.changes.delete(projectId); this.fileAudit.delete(projectId); for (const [id, lock] of this.locks) if (lock.projectId === projectId) this.deleteLock(id);
      if (this.activeProjectId && this.projects.has(this.activeProjectId)) { this.publish(); return { closed: true }; }
      this.activeProjectId = this.projects.keys().next().value;
      const active = this.activeProjectId ? this.projects.get(this.activeProjectId) : undefined; if (active) await this.options.audio.synchronizeProject(active); else await this.options.audio.clearProject(); this.publish(); return { closed: true };
    });
  }

  acquireLock(request: HumanLockRequest): { acquired: boolean; lockId?: Id; lock?: HumanLock; reason?: string } {
    this.expireLocks(); const candidate: HumanLock = { id: createId('lock'), projectId: request.projectId, actorId: HUMAN_ACTOR.id, entityIds: [...(request.entityIds ?? [])], range: request.range ? clone(request.range) : undefined, parameter: request.parameter ? clone(request.parameter) : undefined, phase: 'gesture', acquiredAt: nowIso(), expiresAt: new Date(Date.now() + HUMAN_LOCK_GESTURE_LEASE_MS).toISOString() };
    if (this.locksCollide(candidate, [...this.locks.values()])) return { acquired: false, reason: 'The region is already locked.' }; this.locks.set(candidate.id, candidate); this.scheduleLockExpiry(candidate); this.publish(); return { acquired: true, lockId: candidate.id, lock: clone(candidate) };
  }
  refreshLock(lockId: Id): { refreshed: boolean; expiresAt?: string } {
    this.expireLocks(); const lock = this.locks.get(lockId); if (!lock || lock.phase !== 'gesture') return { refreshed: false };
    lock.expiresAt = new Date(Date.now() + HUMAN_LOCK_GESTURE_LEASE_MS).toISOString(); this.scheduleLockExpiry(lock); this.publish(); return { refreshed: true, expiresAt: lock.expiresAt };
  }
  holdLock(lockId: Id): { held: boolean; expiresAt?: string } {
    this.expireLocks(); const lock = this.locks.get(lockId); if (!lock) return { held: false };
    if (lock.phase === 'grace') return { held: true, expiresAt: lock.expiresAt };
    lock.phase = 'grace'; lock.expiresAt = new Date(Date.now() + HUMAN_LOCK_GRACE_MS).toISOString(); this.scheduleLockExpiry(lock); this.publish(); return { held: true, expiresAt: lock.expiresAt };
  }
  releaseLock(lockId: Id): void { if (this.deleteLock(lockId)) this.publish(); }
  setSelection(selection?: TimelineSelection): void { this.selection = selection ? clone(selection) : undefined; this.publish(); }

  updatePresence(presence: AgentPresence): void { this.presence.set(presence.actor.id, clone(presence)); this.emitEvent({ type: 'presence', presence: clone(presence) }); this.publish(); }
  removePresence(actorId: Id): void { this.presence.delete(actorId); this.publish(); }
  stopAgents(projectId?: Id, cancelJob?: (jobId: Id) => void): number {
    const stopped = new Set<Id>(); let count = 0;
    for (const [id, presence] of this.presence) if (!projectId || presence.projectId === projectId) { this.presence.delete(id); stopped.add(id); count += 1; }
    for (const job of this.jobs.values()) if ((!projectId || job.projectId === projectId) && !['completed', 'failed', 'cancelled'].includes(job.status) && stopped.has(job.ownerActorId)) {
      if (cancelJob) cancelJob(job.id);
      else this.upsertJob({ ...job, status: 'cancelled', message: 'Cancelled by Stop Agents.', updatedAt: nowIso() });
    }
    this.publish(); return count;
  }

  reserveApproval(ownerActorId: Id): { reservationId: Id } | undefined { this.expireApprovals(); if (this.approvalReservation || [...this.jobs.values()].some((job) => job.status === 'waiting-for-user')) return undefined; const id = createId('approval-reservation'); this.approvalReservation = { id, ownerActorId }; return { reservationId: id }; }
  bindApprovalReservation(reservationId: Id, jobId: Id, ownerActorId: Id): boolean { const reservation = this.approvalReservation; if (!reservation || reservation.id !== reservationId || reservation.ownerActorId !== ownerActorId || (reservation.jobId !== undefined && reservation.jobId !== jobId)) return false; reservation.jobId = jobId; const job = this.jobs.get(jobId); if (job && job.status !== 'queued') this.approvalReservation = undefined; return true; }
  releaseApprovalReservation(reservationId: Id): void { if (this.approvalReservation?.id === reservationId) this.approvalReservation = undefined; }
  upsertJob(job: AsyncJob): void {
    this.expireApprovals();
    if (this.jobs.get(job.id)?.error?.code === 'approval-expired') return;
    let next = clone(job); const reservation = this.approvalReservation;
    if (this.approvalExpired(next)) next = this.expiredApproval(next);
    if (next.status === 'waiting-for-user') {
      const incumbent = [...this.jobs.values()].find((candidate) => candidate.id !== next.id && candidate.status === 'waiting-for-user');
      const reservedForJob = reservation?.jobId === next.id;
      if (incumbent || (reservation && !reservedForJob)) {
        const message = 'Another approval-capable request is being prepared or awaits human review.';
        if (reservedForJob) this.approvalReservation = undefined;
        next = { ...next, status: 'failed', message, approval: undefined, error: { code: 'approval_pending', message, retryable: true } };
      } else if (reservedForJob) this.approvalReservation = undefined;
    } else if (reservation?.jobId === next.id && next.status !== 'queued') this.approvalReservation = undefined;
    if (['completed', 'failed', 'cancelled'].includes(next.status)) delete next.approval;
    const timer = this.approvalExpiryTimers.get(next.id);
    if (timer) clearTimeout(timer);
    this.approvalExpiryTimers.delete(next.id);
    this.jobs.set(next.id, clone(next));
    if (next.status === 'waiting-for-user' && next.approval) {
      const delay = Math.min(2_147_483_647, Math.max(1, Date.parse(next.approval.expiresAt) - Date.now()));
      const timer = setTimeout(() => { this.approvalExpiryTimers.delete(next.id); this.expireApprovals(); const current = this.jobs.get(next.id); if (current?.status === 'waiting-for-user') this.upsertJob(current); }, delay);
      timer.unref?.(); this.approvalExpiryTimers.set(next.id, timer);
    }
    if (next.error?.code === 'approval-expired') this.emit('approval-expired', clone(next));
    this.emitEvent({ type: 'job', job: clone(next) }); this.publish();
  }
  private approvalExpired(job: AsyncJob): boolean { return job.status === 'waiting-for-user' && Boolean(job.approval) && (!Number.isFinite(Date.parse(job.approval!.expiresAt)) || Date.parse(job.approval!.expiresAt) <= Date.now()); }
  private expiredApproval(job: AsyncJob): AsyncJob {
    const message = 'Approval expired before a decision. No approved action was started. Submit a new request if it is still needed.';
    return { ...job, status: 'cancelled', cancellable: false, approval: undefined, updatedAt: nowIso(), message, error: { code: 'approval-expired', message, retryable: false } };
  }
  private expireApprovals(): void {
    if (this.expiringApprovals) return;
    this.expiringApprovals = true;
    try { for (const job of this.jobs.values()) if (this.approvalExpired(job)) this.upsertJob(this.expiredApproval(job)); }
    finally { this.expiringApprovals = false; }
  }
  cancelPendingApprovals(): void {
    for (const job of this.jobs.values()) if (job.status === 'waiting-for-user') this.cancelJob(job.id);
    for (const timer of this.approvalExpiryTimers.values()) clearTimeout(timer);
    this.approvalExpiryTimers.clear(); this.approvalReservation = undefined;
  }
  getJob<T = unknown>(jobId: Id): AsyncJob<T> | undefined { this.expireApprovals(); const job = this.jobs.get(jobId); return job ? clone(job) as AsyncJob<T> : undefined; }
  listJobs(ownerActorId?: Id): AsyncJob[] { this.expireApprovals(); return [...this.jobs.values()].filter((job) => !ownerActorId || job.ownerActorId === ownerActorId).map(clone); }
  cancelJob(jobId: Id): AsyncJob | undefined { this.expireApprovals(); const job = this.jobs.get(jobId); if (!job || ['completed', 'failed', 'cancelled'].includes(job.status)) return job ? clone(job) : undefined; const next = { ...job, status: 'cancelled' as const, updatedAt: nowIso(), message: 'Cancelled.' }; this.upsertJob(next); return this.getJob(jobId); }
  resolveJob(jobId: Id, decision: 'allow-once' | 'allow-session' | 'allow-always' | 'deny'): AsyncJob | undefined { this.expireApprovals(); const job = this.jobs.get(jobId); if (!job || job.status !== 'waiting-for-user') return job ? clone(job) : undefined; const next: AsyncJob = decision === 'deny' ? { ...job, status: 'cancelled', message: 'Denied by user.', updatedAt: nowIso(), approval: undefined } : { ...job, status: 'queued', message: `Approved (${decision}).`, updatedAt: nowIso(), approval: undefined, result: { ...(typeof job.result === 'object' && job.result ? job.result : {}), approvalDecision: decision } }; this.upsertJob(next); const committed = this.getJob(jobId)!; if (committed.error?.code !== 'approval-expired') this.emit('approval-resolved', clone(committed), decision); return committed; }

  getChanges(projectId: Id, afterRevision: number): ChangeEntry[] { return (this.changes.get(projectId) ?? []).filter((entry) => entry.revision > afterRevision).map(clone); }
  listTrace(projectId: Id, limit?: number): Promise<TransactionTraceEntry[]> { return this.options.trace.list(projectId, limit); }
  findTrace(projectId: Id, transactionId: Id): Promise<TransactionTraceEntry | undefined> { return this.options.trace.find(projectId, transactionId); }
  listFileAudit(projectId: Id, limit = Number.POSITIVE_INFINITY): FileSavedAuditEvent[] { return (this.fileAudit.get(projectId) ?? []).slice(-limit).map(clone); }
  async compactRecovery(): Promise<void> {
    for (const projectId of [...this.projects.keys()]) {
      await this.mutateProject(projectId, async () => {
        const project = this.projects.get(projectId);
        if (project) await this.options.journal.compact(project);
      });
    }
  }
  async replayTrace(projectId: Id, transactionId: Id): Promise<{ replaying: boolean; reason?: string }> { const entry = await this.findTrace(projectId, transactionId); if (!entry?.transaction) return { replaying: false, reason: 'Transaction trace entry is unavailable.' }; const operations = entry.transaction.operations.length; for (let index = 0; index <= operations; index += 1) { this.emitEvent({ type: 'trace-replay', projectId, transactionId, progress: operations ? index / operations : 1, status: index === operations ? 'completed' : 'playing' }); if (index < operations) await new Promise((resolvePromise) => setTimeout(resolvePromise, Math.min(120, Math.max(20, 800 / Math.max(1, operations))))); } return { replaying: true }; }
  registerAssetSource(assetId: Id, path: string): void { this.assetSources.set(assetId, resolve(path)); }

  getAssetSource(projectId: Id, assetId: Id): string | undefined {
    const project = this.projects.get(projectId); const asset = project?.assets[assetId];
    return project && asset ? this.resolveAssetSource(project, asset) : undefined;
  }

  private resolveAssetSource(project: AIMuseProject, asset: MediaAsset): string | undefined {
    const registered = this.assetSources.get(asset.id); if (registered) return registered;
    if (asset.externalPath) return resolve(asset.externalPath);
    if (project.projectPath && asset.relativePath) return resolve(project.projectPath, asset.relativePath);
    return undefined;
  }

  private getHistory(projectId: Id, actorId: Id): HistoryState { const actors = this.histories.get(projectId) ?? new Map<Id, HistoryState>(); this.histories.set(projectId, actors); let value = actors.get(actorId); if (!value) { value = { undo: [], redo: [] }; actors.set(actorId, value); } return value; }
  /** Hold the single prepared graph through persistence, commit and live installation. */
  private async withProjectGraph<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.graphTail;
    let release!: () => void;
    const current = new Promise<void>((resolvePromise) => { release = resolvePromise; });
    this.graphTail = previous.then(() => current);
    await previous;
    try { return await work(); }
    finally { release(); }
  }
  private async mutateProject<T>(projectId: Id, work: () => Promise<T>): Promise<T> {
    const previous = this.mutationTails.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolvePromise) => { release = resolvePromise; });
    const tail = previous.then(() => current);
    this.mutationTails.set(projectId, tail);
    await previous;
    try { return await work(); }
    finally { release(); if (this.mutationTails.get(projectId) === tail) this.mutationTails.delete(projectId); }
  }
  private deleteLock(lockId: Id): boolean {
    const timer = this.lockExpiryTimers.get(lockId); if (timer) clearTimeout(timer); this.lockExpiryTimers.delete(lockId); return this.locks.delete(lockId);
  }
  private scheduleLockExpiry(lock: HumanLock): void {
    const previous = this.lockExpiryTimers.get(lock.id); if (previous) clearTimeout(previous);
    const expectedExpiry = lock.expiresAt;
    const timer = setTimeout(() => {
      this.lockExpiryTimers.delete(lock.id);
      const current = this.locks.get(lock.id); if (!current || current.expiresAt !== expectedExpiry) return;
      if (new Date(current.expiresAt).getTime() > Date.now()) { this.scheduleLockExpiry(current); return; }
      this.locks.delete(lock.id); this.publish();
    }, Math.max(0, new Date(expectedExpiry).getTime() - Date.now()));
    timer.unref?.(); this.lockExpiryTimers.set(lock.id, timer);
  }
  private expireLocks(): void { const now = Date.now(); for (const [id, lock] of this.locks) if (new Date(lock.expiresAt).getTime() <= now) this.deleteLock(id); }

  private findLockCollision(project: AIMuseProject, operations: ProjectOperation[]): HumanLock | undefined {
    this.expireLocks(); const locks = [...this.locks.values()].filter((lock) => lock.projectId === project.id);
    for (const operation of operations) {
      const record = operation as unknown as Record<string, unknown>; const ids = new Set<string>();
      for (const key of ['trackId', 'clipId', 'deviceId', 'laneId', 'markerId', 'sectionId', 'assetId', 'deliverableId']) if (typeof record[key] === 'string') ids.add(String(record[key]));
      if ('clip' in record && record.clip && typeof record.clip === 'object' && 'id' in record.clip) ids.add(String((record.clip as { id: unknown }).id));
      if (operation.kind === 'device.add') { ids.add(operation.device.id); ids.add(operation.device.trackId); }
      if (operation.kind === 'take-lane.create') { ids.add(operation.lane.id); ids.add(operation.lane.trackId); }
      if (operation.kind === 'take-lane.assign') { const sourceLaneId = project.clips[operation.clipId]?.takeLaneId; if (sourceLaneId && sourceLaneId !== operation.laneId) ids.add(sourceLaneId); }
      if (operation.kind === 'take-lane.select') {
        ids.add(operation.trackId);
        for (const lane of Object.values(project.takeLanes)) if (lane.trackId === operation.trackId && lane.active !== (lane.id === operation.laneId)) ids.add(lane.id);
      }
      // Ranges are checked against actual old/new clips after pure reduction.
      const candidate: HumanLock = { id: 'candidate', projectId: project.id, actorId: 'agent', entityIds: [...ids], parameter: operation.kind === 'device.parameter.set' ? { deviceId: operation.deviceId, parameterId: operation.parameterId } : undefined, phase: 'gesture', acquiredAt: '', expiresAt: '' };
      const collision = locks.find((lock) => this.locksCollide(candidate, [lock])); if (collision) return collision;
    }
    return undefined;
  }

  /** A pure preview preserves lock-before-stale-read precedence; its state is never installed. */
  private revisionIndependentLockConflict(project: AIMuseProject, transaction: ProjectTransaction, actor: Actor): ApplyTransactionResponse | undefined {
    if (actor.kind !== 'agent') return;
    this.expireLocks();
    if (![...this.locks.values()].some(lock => lock.projectId === project.id)) return;
    const operations = transaction.operations.map(operation => {
      const candidate = { ...operation }; if ('expectedRevision' in candidate) delete candidate.expectedRevision; if ('expectedDeviceRevision' in candidate) delete candidate.expectedDeviceRevision; if ('expectedSourceTrackRevision' in candidate) delete candidate.expectedSourceTrackRevision; if ('expectedDestinationOrder' in candidate) delete candidate.expectedDestinationOrder; if (candidate.kind === 'clip.add') { delete candidate.expectedTrackReference; delete candidate.expectedAssetReference; }
      if (candidate.kind === 'take-lane.delete') { delete candidate.expectedTrackId; delete candidate.expectedCreatedAt; } // Discarded lock preview retains the empty/inactive safety policy.
      if (candidate.kind === 'device.update') { delete candidate.expectedSamplerSource; delete candidate.expectedDrumSource; delete candidate.expectedDeviceCreatedAt; }
      if (candidate.kind === 'take-lane.select') {
        candidate.expectedTrackRevision = project.tracks[candidate.trackId]?.revision ?? candidate.expectedTrackRevision;
        candidate.expectedLanes = Object.values(project.takeLanes).filter(lane => lane.trackId === candidate.trackId).map(lane => ({ laneId: lane.id, expectedRevision: lane.revision }));
      }
      if (candidate.kind === 'take-lane.create' || candidate.kind === 'take-lane.assign') {
        const trackId = candidate.kind === 'take-lane.create' ? candidate.lane.trackId : candidate.trackId;
        if (project.tracks[trackId]) { const captured = captureTakeLaneAuthoring(project, trackId); candidate.expectedTrackRevision = captured.expectedTrackRevision; candidate.expectedLanes = captured.expectedLanes; }
        if (candidate.kind === 'take-lane.assign') { const clip = project.clips[candidate.clipId]; if (clip) { candidate.expectedClipRevision = clip.revision; candidate.expectedTakeLaneId = clip.takeLaneId ?? null; } }
      }
      return candidate;
    });
    try {
      const preview = applyProjectTransaction(project, { ...transaction, operations }, { authenticatedActor: actor, maxOperations: 512 });
      return this.changedLockConflict(project, preview.project, actor);
    } catch { return undefined; } // Invalid proposed content retains its original validation conflict.
  }

  /** Compare the proposed state before any journal/audio commit, including cascades and snapshot paths. */
  private changedLockConflict(before: AIMuseProject, after: AIMuseProject, actor: Actor): ApplyTransactionResponse | undefined {
    if (actor.kind !== 'agent') return;
    this.expireLocks();
    const locks = [...this.locks.values()].filter(lock => lock.projectId === before.id);
    if (!locks.length) return;
    const changed = (left: unknown, right: unknown) => left !== right && !sameContent(left, right);
    const deviceLanes = (project: AIMuseProject, deviceId: Id, parameterId?: string) => Object.fromEntries(Object.entries(project.automationLanes)
      .filter(([, lane]) => lane.target.kind === 'device' && lane.target.deviceId === deviceId && (parameterId === undefined || lane.target.parameterId === parameterId))
      .sort(([left], [right]) => left.localeCompare(right)));
    const deviceSidechains = (project: AIMuseProject, deviceId: Id) => Object.fromEntries(Object.entries(project.sidechains).filter(([, route]) => route.destinationDeviceId === deviceId).sort(([left], [right]) => left.localeCompare(right)));
    const entity = (project: AIMuseProject, id: Id): unknown => {
      if (Object.hasOwn(project.devices, id)) return { device: project.devices[id], automation: deviceLanes(project, id), sidechains: deviceSidechains(project, id) };
      if (Object.hasOwn(project.tracks, id)) return { track: project.tracks[id], takes: takeLanePlaybackState(project, id) };
      for (const field of LOCK_ENTITY_MAPS) if (Object.hasOwn(project[field], id)) return project[field][id];
      for (const clip of Object.values(project.clips)) if (clip.kind === 'midi') {
        for (const field of ['notes', 'controls', 'pitchBends'] as const) if (Object.hasOwn(clip[field], id)) return clip[field][id];
      }
      for (const lane of Object.values(project.automationLanes)) if (Object.hasOwn(lane.points, id)) return lane.points[id];
      return undefined;
    };
    const changedClips = locks.some(lock => lock.range) ? [...new Set([...Object.keys(before.clips), ...Object.keys(after.clips)])].filter(id => changed(before.clips[id], after.clips[id])) : [];
    const changedTakeTracks = locks.some(lock => lock.range) ? [...new Set([...Object.values(before.takeLanes), ...Object.values(after.takeLanes), ...Object.values(before.compSegments), ...Object.values(after.compSegments)].map(value => value.trackId))].filter(id => changed(takeLanePlaybackState(before, id), takeLanePlaybackState(after, id))) : [];
    for (const lock of locks) {
      let collision = lock.entityIds.some(id => changed(entity(before, id), entity(after, id)));
      if (!collision && lock.parameter) {
        const { deviceId, parameterId } = lock.parameter;
        const parameterState = (project: AIMuseProject) => {
          const device = project.devices[deviceId];
          return device ? { ...device, parameters: { [parameterId]: device.parameters[parameterId] }, automation: deviceLanes(project, deviceId, parameterId), sidechains: deviceSidechains(project, deviceId) } : undefined;
        };
        collision = changed(parameterState(before), parameterState(after));
      }
      if (!collision && lock.range) {
        const range = lock.range;
        collision = Boolean(range.trackId && before.tracks[range.trackId] && !after.tracks[range.trackId]);
        collision ||= changedTakeTracks.some(id => !range.trackId || range.trackId === id);
        collision ||= changedClips.some(id => [before.clips[id], after.clips[id]].some(clip => clip && (!range.trackId || clip.trackId === range.trackId) && clip.startTick < range.endTick && clip.startTick + clip.durationTicks > range.startTick));
      }
      if (collision) return { status: 'locked', message: 'A human is actively editing this entity or timeline range.', conflict: { entityId: lock.entityIds[0], retryable: true } };
    }
    return undefined;
  }

  private locksCollide(candidate: HumanLock, locks: HumanLock[]): boolean {
    return locks.some((lock) => {
      if (candidate.projectId !== lock.projectId) return false;
      if (candidate.entityIds.some((id) => lock.entityIds.includes(id))) return true;
      if (candidate.parameter && lock.parameter && candidate.parameter.deviceId === lock.parameter.deviceId && candidate.parameter.parameterId === lock.parameter.parameterId) return true;
      if (candidate.range && lock.range && (!candidate.range.trackId || !lock.range.trackId || candidate.range.trackId === lock.range.trackId)) return candidate.range.startTick < lock.range.endTick && candidate.range.endTick > lock.range.startTick;
      return false;
    });
  }

  private publish(): void { this.emitEvent({ type: 'workspace', snapshot: this.snapshot() }); }
  private emitEvent(event: WorkspaceEvent): void { this.emit('event', event); }
}
