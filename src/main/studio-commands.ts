import { compileStarter, starterNames, StarterSchema } from '../common/music-starters';
import { transformClip, TransformSchema } from './agent-workflows';
import { EditPreview } from './edit-preview';
import { compileScore, ScoreSchema } from '../common/musical-score';
import { findTasks, findPresets, readProjectView, scoreExample, ViewSchema } from './agent-workflows';
import { BUNDLED_SOUNDFONT, DEFAULT_SOUNDFONT } from '../common/soundfont-library';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readBoundedFileBytes } from './read-bounded-file-bytes';
import { z } from 'zod';
import { VariantComparisonCaptureSchema } from '../common/variant-comparison';
import {
  createId, entityBase, HUMAN_ACTOR, nowIso,
  type Actor, type AIMuseProject, type AsyncJob, type Id, type MediaAsset, type ProjectOperation, type ProjectTransaction,
} from '@aimuse/core';
import type { ExportRequest, MediaRenderSubject, SfxPreviewSelection } from '../common/contracts';
import { processSfxWav, sfxRenderEndTick, type ProcessedSfxWav } from './sfx-processing';
import { RENDER_CAPABILITIES } from '../common/render-capabilities';
import { COMPOSITION_RULES, compositionExample, OPERATION_SCHEMAS, PUBLIC_OPERATION_KINDS } from './composition-help';
import { FairAgentMutationScheduler, type AgentMutationResult } from './agent-mutation-scheduler';
import { AudioEngineController } from './audio-engine';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { AuthorityManager } from './authority-manager';
import { ExportManager } from './export-manager';
import { MediaManager, type MediaImportFileEffect } from './media-manager';
import { sha256File, unpackProjectPack, type ProjectPackUnpackEffect, type UnpackProjectPackOptions } from './persistence';
import { PluginManager, type PluginScanJobResult } from './plugin-manager';
import { ProjectService } from './project-service';
import { buildTraceReplayAudit, sha256Json, type ReplayableTraceEntry } from './trace-replay-audit';

const SfxPreviewSelectionSchema = z.object({ deliverableId: z.string().min(1).max(240), expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), variantIndex: z.number().int().min(1).max(1000) }).strict().describe('Render one SFX variant with export processing. Requires the observed deliverable revision; omit direct tick/track selection.');
const HumanMediaRenderSchema = z.object({ projectId: z.string().min(1), startTick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(), endTick: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), trackIds: z.array(z.string().min(1).max(240)).min(1).max(100_000).refine(ids => new Set(ids).size === ids.length, 'Selected tracks must be unique.').optional(), sfx: SfxPreviewSelectionSchema.optional() }).strict().refine(value => (value.startTick === undefined && value.endTick === undefined) || (value.startTick !== undefined && value.endTick !== undefined && value.endTick > value.startTick), 'Media rendering requires a complete positive tick range.').refine(value => !value.sfx || (value.startTick === undefined && value.endTick === undefined && value.trackIds === undefined), 'SFX preview uses the captured deliverable range and its own mix scope.');

function captureSfxPreview(project: AIMuseProject | undefined, selection: SfxPreviewSelection): NonNullable<MediaRenderSubject['sfx']> {
  if (!project) throw new Error('Project is not open.');
  const deliverable = project.sfxDeliverables[selection.deliverableId];
  if (!deliverable || deliverable.revision !== selection.expectedRevision) throw new Error('SFX deliverable changed. Observe it before rendering another preview.');
  if (selection.variantIndex > deliverable.variantCount) throw new Error('Choose a variant within the current SFX variant count.');
  if (deliverable.exportFormat !== 'wav') throw new UnsupportedAudioRenderError('Choose WAV before rendering an SFX preview.');
  return { deliverable: structuredClone(deliverable), variantIndex: selection.variantIndex };
}

type ApprovedProjectUnpackProgress = ProjectPackUnpackEffect | { phase: 'project-open'; state: 'started' };
type PendingProgress = { producer: 'media-import'; effect: MediaImportFileEffect } | { producer: 'project-unpack'; effect: ApprovedProjectUnpackProgress };
type PendingRun = (actor: Actor, observer?: (progress: PendingProgress) => void) => Promise<unknown>;
interface GenericPendingAction { producer: 'generic'; actor: Actor; run: PendingRun }
interface PendingProjectSaveAction { producer: 'project-save'; phase: 'waiting' | 'running'; actor: Actor; run: PendingRun }
interface PendingProjectOpenAction { producer: 'project-open'; phase: 'waiting' | 'running'; actor: Actor; run: PendingRun }
interface PendingProjectUnpackAction { producer: 'project-unpack'; phase: 'waiting' | 'running'; actor: Actor; run: PendingRun; partial: ApprovedProjectUnpackPartialEffects }
interface PendingPluginInstantiateAction { producer: 'plugin-instantiate'; phase: 'waiting' | 'running'; actor: Actor; run: PendingRun }
interface PendingMediaImportAction { producer: 'media-import'; phase: 'waiting' | 'running'; actor: Actor; run: PendingRun; partial: ApprovedMediaImportPartialEffects }
type PendingAction = GenericPendingAction | PendingProjectSaveAction | PendingProjectOpenAction | PendingProjectUnpackAction | PendingPluginInstantiateAction | PendingMediaImportAction;
type PendingProducer = PendingAction['producer'];
interface ApprovedProjectSavePartialEffects {
  destination: 'unchanged' | 'may-be-partial' | 'retained';
  project: 'unchanged' | 'save-may-have-completed' | 'saved';
  audit: 'unchanged' | 'may-have-been-recorded' | 'recorded';
}
interface ApprovedProjectOpenPartialEffects {
  sourceRead: 'not-started' | 'may-have-completed' | 'completed';
  workspaceIdentity: 'unchanged' | 'may-have-changed' | 'retained';
  openedProject: 'unchanged' | 'may-have-opened' | 'retained';
  audioController: 'unchanged' | 'may-have-synchronized' | 'synchronized';
}
interface ApprovedProjectUnpackPartialEffects {
  continuation: 'not-started' | 'running' | 'fulfilled' | 'rejected';
  archiveRead: 'not-started' | 'reading' | 'completed';
  destination: 'unchanged' | 'root-created' | 'may-be-partial' | 'retained' | 'removed';
  cleanup: 'not-started' | 'running' | 'completed' | 'failed';
  entries: {
    discovered: number;
    fileWritesStarted: number;
    filesWritten: number;
    directoriesCreated: number;
    active?: { index: number; entryType: 'directory' | 'file' };
  };
  projectValidation: 'not-started' | 'reading' | 'completed';
  projectOpen: 'not-started' | 'running' | 'fulfilled' | 'rejected';
  workspaceIdentity: 'unchanged' | 'may-have-changed' | 'retained';
  openedProject: 'unchanged' | 'may-have-opened' | 'retained';
  audioController: 'unchanged' | 'may-have-synchronized' | 'synchronized';
}
interface ApprovedPluginInstantiatePartialEffects {
  projectTransaction: 'not-started' | 'may-have-committed' | 'not-committed' | 'committed';
  device: 'unchanged' | 'may-have-been-added' | 'retained';
}
interface ApprovedMediaImportPartialEffects {
  continuation: 'not-started' | 'running' | 'fulfilled' | 'rejected';
  requestedFiles: number;
  files: MediaImportFileEffect[];
}
interface NextStep { tool?: string; arguments?: Record<string, unknown>; guidance: string; humanRequired?: boolean }
function inferredNext(value: unknown): NextStep | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const jobId = typeof record.jobId === 'string' ? record.jobId : typeof record.id === 'string' && typeof record.status === 'string' ? record.id : undefined;
  if (jobId && record.status === 'waiting-for-user') return { tool: 'job_manage', arguments: { action: 'wait', jobId, timeoutMs: 0 }, guidance: 'A human must approve or deny this request in AIMuse. Agents cannot approve jobs; poll this owned job after the human decision.', humanRequired: true };
  if (jobId && !['completed', 'failed', 'cancelled'].includes(String(record.status ?? 'queued'))) return { tool: 'job_manage', arguments: { action: 'wait', jobId, timeoutMs: 1_000 }, guidance: 'Poll this owned job with a bounded wait, then inspect its terminal result.' };
  if (record.error === 'no_open_project') return { tool: 'project_manage', arguments: { action: 'list' }, guidance: 'List projects, then activate, open, or create one before retrying.' };
  if (record.error === 'path_required') return { tool: 'project_manage', arguments: { action: 'save', path: '<approved-folder>' }, guidance: 'Supply an approved destination path, or save a project that already has a working-folder path.' };
  if (record.error === 'invalid_arguments') return { tool: 'aimuse_help', arguments: { topic: 'tool-contracts' }, guidance: 'Read the tool contract, then retry with only the fields allowed for the selected action.' };
  return undefined;
}
function jsonText(value: unknown, explicitNext?: NextStep) {
  const next = explicitNext ?? inferredNext(value);
  const payload = next && value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>), next } : value;
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], structuredContent: { data: payload, ...(next ? { next } : {}) } };
}
function terminal(status: AsyncJob['status']): boolean { return ['completed', 'failed', 'cancelled'].includes(status); }
const EXPORT_KINDS = new Set<ExportRequest['kind']>(['master', 'stems', 'midi', 'dawproject', 'sfx-batch', 'pack']);
function exportJobRequest(job: AsyncJob): ExportRequest | undefined {
  const result = typeof job.result === 'object' && job.result ? job.result as { request?: unknown } : undefined;
  const request = result?.request; if (!request || typeof request !== 'object') return undefined;
  const candidate = request as Partial<ExportRequest>;
  return typeof candidate.projectId === 'string' && typeof candidate.destination === 'string' && EXPORT_KINDS.has(candidate.kind as ExportRequest['kind']) ? candidate as ExportRequest : undefined;
}
function exportJobNext(job: AsyncJob): NextStep | undefined {
  const request = exportJobRequest(job); if (!request || !['failed', 'cancelled'].includes(job.status)) return undefined;
  const result = job.result as { partial?: { output?: string; project?: string } } | undefined; const output = result?.partial?.output; const pack = request.kind === 'pack';
  if (job.status === 'cancelled' && output === 'unchanged') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The export was cancelled before destination writes or a portable-pack save started. No automatic retry was attempted; inspect this owner job before issuing a new export.' };
  return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal for this owner job but does not preempt or clean up in-flight output.' : 'The export failed and AIMuse did not retry it automatically.'} Inspect result.partial and the destination${pack ? ', then re-observe the project because an already-started portable-pack save may have completed' : ''} before deciding whether to issue another export.` };
}
function approvedProjectSaveRequest(job: AsyncJob): { action: 'save'; projectId: Id; path: string } | undefined {
  if (job.kind !== 'save' || typeof job.result !== 'object' || !job.result) return undefined;
  const request = (job.result as { request?: unknown }).request; if (!request || typeof request !== 'object') return undefined; const candidate = request as Record<string, unknown>;
  return candidate.action === 'save' && typeof candidate.projectId === 'string' && typeof candidate.path === 'string' ? { action: 'save', projectId: candidate.projectId, path: candidate.path } : undefined;
}
function approvedProjectSaveNext(job: AsyncJob): NextStep | undefined {
  if (!approvedProjectSaveRequest(job) || !['cancelled', 'failed'].includes(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const partial = (job.result as { partial?: ApprovedProjectSavePartialEffects }).partial; if (!partial) return undefined;
  if (partial.destination === 'unchanged') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The approved project save was cancelled before destination writes, project clean-state publication, or file.saved audit recording. No automatic retry was attempted; inspect this owner job before issuing another save.' };
  if (partial.destination === 'retained') return { tool: 'project_observe', arguments: { projectId: job.projectId, includeFileAudit: true }, guidance: 'Cancellation remained terminal, but the approved save completed late: destination output remains, the project clean state/path was published, and the destination-free file.saved audit was recorded. Re-observe the project and audit, and inspect the destination before deciding whether to save again.' };
  return { tool: 'project_observe', arguments: { projectId: job.projectId, includeFileAudit: true }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal but did not preempt the running approved save.' : 'The approved project save failed and was not retried automatically.'} Destination output may be partial; project state is ${partial.project === 'unchanged' ? 'unchanged' : 'uncertain'} and audit recording is ${partial.audit === 'unchanged' ? 'unchanged' : 'uncertain'}. Re-observe the project and audit, and inspect the destination before deciding whether to save again.` };
}
function approvedProjectOpenRequest(job: AsyncJob): { action: 'open'; path: string } | undefined {
  if (job.kind !== 'media' || typeof job.result !== 'object' || !job.result) return undefined;
  const request = (job.result as { request?: unknown }).request; if (!request || typeof request !== 'object') return undefined; const candidate = request as Record<string, unknown>;
  return candidate.action === 'open' && typeof candidate.path === 'string' ? { action: 'open', path: candidate.path } : undefined;
}
function approvedProjectOpenNext(job: AsyncJob): NextStep | undefined {
  if (!approvedProjectOpenRequest(job) || !['cancelled', 'failed'].includes(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const partial = (job.result as { partial?: ApprovedProjectOpenPartialEffects }).partial; if (!partial) return undefined;
  if (partial.sourceRead === 'not-started') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The approved project open was cancelled before its source read, workspace changes, or audio-controller synchronization. No automatic retry was attempted; inspect this owner job before issuing another open.' };
  if (partial.workspaceIdentity === 'retained' && partial.audioController === 'synchronized') return { tool: 'project_manage', arguments: { action: 'list' }, guidance: 'Cancellation remained terminal, but the approved open completed late: its opened project remains in the workspace and settlement-time audio-controller project/revision confirm synchronization. List projects, then observe the retained project before deciding whether to open again.' };
  if (partial.sourceRead === 'completed' && partial.workspaceIdentity === 'unchanged') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'Cancellation remained terminal after the approved open finished without opening a project. Inspect its warnings, then list the workspace before deciding whether to open again; AIMuse did not retry automatically.' };
  return { tool: 'project_manage', arguments: { action: 'list' }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal but did not preempt the running approved open.' : 'The approved project open failed and was not retried automatically.'} The source read, workspace/opened-project state, and audio-controller synchronization remain uncertain. List the workspace and observe any retained project before deciding whether to open again.` };
}
function approvedProjectUnpackRequest(job: AsyncJob): { action: 'unpack'; path: string; destination: string } | undefined {
  if (job.kind !== 'pack' || typeof job.result !== 'object' || !job.result) return undefined;
  const request = (job.result as { request?: unknown }).request; if (!request || typeof request !== 'object') return undefined; const candidate = request as Record<string, unknown>;
  return candidate.action === 'unpack' && typeof candidate.path === 'string' && typeof candidate.destination === 'string'
    ? { action: 'unpack', path: candidate.path, destination: candidate.destination }
    : undefined;
}
function initialApprovedProjectUnpackPartial(): ApprovedProjectUnpackPartialEffects {
  return {
    continuation: 'not-started', archiveRead: 'not-started', destination: 'unchanged', cleanup: 'not-started',
    entries: { discovered: 0, fileWritesStarted: 0, filesWritten: 0, directoriesCreated: 0 },
    projectValidation: 'not-started', projectOpen: 'not-started', workspaceIdentity: 'unchanged', openedProject: 'unchanged', audioController: 'unchanged',
  };
}
function approvedProjectUnpackNext(job: AsyncJob): NextStep | undefined {
  if (!approvedProjectUnpackRequest(job) || !['cancelled', 'failed'].includes(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const partial = (job.result as { partial?: ApprovedProjectUnpackPartialEffects }).partial; if (!partial) return undefined;
  if (partial.continuation === 'not-started') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The approved project unpack was cancelled before archive access, destination creation, extraction, validation, or project open. No automatic retry was attempted.' };
  const writes = `${partial.entries.filesWritten} completed file write${partial.entries.filesWritten === 1 ? '' : 's'} after ${partial.entries.fileWritesStarted} started`;
  if (partial.destination === 'removed') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: `${job.status === 'cancelled' ? 'Cancellation remained terminal after the approved unpack rejected.' : 'The approved unpack failed and was not retried.'} This run completed its destination-removal attempt after ${writes}; no project open started. Inspect the owner job before deciding whether to retry. This result does not promise cleanup for other failures.` };
  if (partial.destination === 'unchanged') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal.' : 'The approved unpack failed and was not retried.'} Archive access may have started, but this continuation created no destination root or project-open effect. Inspect the owner job and source before deciding whether to retry.` };
  if (partial.destination === 'retained' && partial.workspaceIdentity === 'retained' && partial.audioController === 'synchronized') return { tool: 'project_manage', arguments: { action: 'list' }, guidance: `Cancellation remained terminal, but the approved unpack completed late: extracted destination output remains, the opened project remains in the workspace, and settlement-time controller state confirms synchronization. List and observe the retained project, inspect the destination, then decide whether any repetition is needed. AIMuse did not retry or roll back automatically.` };
  if (partial.destination === 'retained' && partial.projectOpen === 'fulfilled' && partial.workspaceIdentity === 'unchanged') return { tool: 'project_manage', arguments: { action: 'list' }, guidance: `${job.status === 'cancelled' ? 'Cancellation remained terminal after' : 'The approved unpack failed after'} validated extraction remained at the destination, but the later open returned without retaining a project. Inspect this owner job and its warnings, list the workspace, and inspect the destination before repetition; AIMuse did not retry automatically.` };
  return { tool: 'project_manage', arguments: { action: 'list' }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal and did not preempt the compound unpack.' : 'The approved unpack failed and was not retried automatically.'} Owner-only evidence records ${writes}; destination state is ${partial.destination}, cleanup is ${partial.cleanup}, and project-open effects are ${partial.projectOpen}. Inspect the destination and this job again, then list the workspace and observe any retained project before repetition. No archive-wide atomicity, cleanup, rollback, preemption, or automatic retry is promised.` };
}
function approvedPluginInstantiateRequest(job: AsyncJob): { action: 'instantiate'; projectId: Id; trackId: Id; pluginId: string } | undefined {
  if (job.kind !== 'plugin-host' || typeof job.result !== 'object' || !job.result) return undefined;
  const request = (job.result as { request?: unknown }).request; if (!request || typeof request !== 'object') return undefined; const candidate = request as Record<string, unknown>;
  return candidate.action === 'instantiate' && typeof candidate.projectId === 'string' && typeof candidate.trackId === 'string' && typeof candidate.pluginId === 'string'
    ? { action: 'instantiate', projectId: candidate.projectId, trackId: candidate.trackId, pluginId: candidate.pluginId }
    : undefined;
}
function approvedPluginInstantiateNext(job: AsyncJob): NextStep | undefined {
  const request = approvedPluginInstantiateRequest(job); if (!request || !terminal(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const result = job.result as { output?: unknown; partial?: ApprovedPluginInstantiatePartialEffects }; const partial = result.partial; if (!partial) return undefined;
  if (partial.projectTransaction === 'not-started') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The approved plug-in instantiate was cancelled before its authority continuation or project transaction. No descriptor device or native host was created, and AIMuse did not retry automatically.' };
  if (partial.projectTransaction === 'committed' && partial.device === 'retained') return { tool: 'project_observe', arguments: { projectId: request.projectId }, guidance: `${job.status === 'cancelled' ? 'Cancellation remained terminal, but the approved instantiate transaction committed late.' : 'The approved instantiate transaction committed.'} Re-observe the retained descriptor device and project revision before another non-idempotent instantiate. This continuation did not start native plug-in hosting, and AIMuse did not retry automatically.` };
  if (partial.projectTransaction === 'not-committed') { const output = typeof result.output === 'object' && result.output ? result.output as { status?: unknown } : undefined; const outcome = typeof output?.status === 'string' ? ` with ${output.status} status` : ''; return { tool: 'project_observe', arguments: { projectId: request.projectId }, guidance: `The approved instantiate continuation settled${outcome} without committing its descriptor device. Re-observe the destination track, human locks, and project revision before deciding whether to try again; AIMuse did not retry automatically or start native plug-in hosting.` }; }
  return { tool: 'project_observe', arguments: { projectId: request.projectId }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal but did not preempt the running approved instantiate transaction.' : 'The approved instantiate continuation failed and was not retried automatically.'} Its descriptor-device commit remains uncertain. Re-observe the destination track and project revision before deciding whether to try again. No native plug-in hosting is claimed by this continuation.` };
}
function approvedMediaImportRequest(job: AsyncJob): { action: 'import'; projectId: Id; paths: string[] } | undefined {
  if (job.kind !== 'media' || typeof job.result !== 'object' || !job.result) return undefined;
  const request = (job.result as { request?: unknown }).request; if (!request || typeof request !== 'object') return undefined; const candidate = request as Record<string, unknown>;
  return candidate.action === 'import' && typeof candidate.projectId === 'string' && Array.isArray(candidate.paths) && candidate.paths.every((path) => typeof path === 'string')
    ? { action: 'import', projectId: candidate.projectId, paths: candidate.paths as string[] }
    : undefined;
}
function initialApprovedMediaImportPartial(requestedFiles: number): ApprovedMediaImportPartialEffects {
  return {
    continuation: 'not-started', requestedFiles,
    files: Array.from({ length: requestedFiles }, (_, index): MediaImportFileEffect => ({ index, outcome: 'pending', sourceRead: 'not-started', cache: 'unchanged', projectTransaction: 'unchanged', assetSource: 'unchanged' })),
  };
}
function approvedMediaImportNext(job: AsyncJob): NextStep | undefined {
  const request = approvedMediaImportRequest(job); if (!request || !['cancelled', 'failed'].includes(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const partial = (job.result as { partial?: ApprovedMediaImportPartialEffects }).partial; if (!partial) return undefined;
  if (partial.continuation === 'not-started') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: 'The approved media import was cancelled before its authority continuation, source reads, cache copies, or per-file project transactions. No automatic retry was attempted.' };
  const committed = partial.files.filter((file) => file.projectTransaction === 'committed').length; const uncertain = partial.files.filter((file) => file.projectTransaction === 'may-have-committed').length; const retainedCache = partial.files.filter((file) => file.cache === 'retained').length; const partialCache = partial.files.filter((file) => file.cache === 'may-be-partial').length; const warnings = partial.files.filter((file) => file.outcome === 'warning').length;
  const effects = `${committed} committed per-file project transaction${committed === 1 ? '' : 's'}, ${uncertain} uncertain transaction${uncertain === 1 ? '' : 's'}, ${retainedCache} retained cache output${retainedCache === 1 ? '' : 's'}, ${partialCache} possibly partial cache output${partialCache === 1 ? '' : 's'}, and ${warnings} warning${warnings === 1 ? '' : 's'}`;
  if (partial.continuation === 'fulfilled') return { tool: 'project_observe', arguments: { projectId: request.projectId }, guidance: `Cancellation remained terminal after the sequential approved media import settled with ${effects}. Earlier files and cache artifacts were not rolled back or cleaned up. Re-observe the project, inspect this owner job and its warnings, and inspect cache/source state before deciding whether to import again; AIMuse did not retry automatically.` };
  return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal but does not preempt the current approved media-import file.' : 'The approved media-import continuation failed and was not retried automatically.'} Current owner-only evidence reports ${effects}; it may settle further if the continuation is still running. Inspect this job again, then re-observe the project and cache/source state before deciding whether to import again. No cleanup, rollback, request-wide atomicity, or automatic retry is promised.` };
}
function pluginScanJobNext(job: AsyncJob): NextStep | undefined {
  if (job.kind !== 'plugin-scan' || !['cancelled', 'failed'].includes(job.status) || typeof job.result !== 'object' || !job.result) return undefined;
  const partial = (job.result as PluginScanJobResult).partial; if (!partial) return undefined;
  const helper = partial.nativeHelper === 'not-started' ? 'No native helper call started.' : partial.nativeHelper === 'unconfirmed' ? 'A native helper call may still be running or may have effects AIMuse cannot confirm.' : 'The invoked helper call settled, without a preemption or external-effect guarantee.';
  if (partial.catalog === 'replaced') return { tool: 'plugin_manage', arguments: { action: 'catalog' }, guidance: `${job.status === 'cancelled' ? 'Cancellation remained terminal, but' : 'The scan failed after'} the complete replacement catalog became globally observable. Partial candidate results were never published as a catalog. ${helper} Re-read the catalog and inspect this owner job before deciding whether to scan again; AIMuse did not retry automatically.` };
  if (partial.catalog === 'write-may-have-completed') return { tool: 'job_manage', arguments: { action: 'inspect', jobId: job.id }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal, but' : 'The scan failed while'} the atomic replacement-catalog write may have completed. The active catalog has not been confirmed by this result and may settle later. ${helper} Inspect this owner job again, then re-read the catalog before deciding whether to scan again; AIMuse did not clean up or retry automatically.` };
  const candidate = partial.candidateResults === 'partial' ? 'Some candidate results were computed privately, but no partial catalog was published.' : partial.candidateResults === 'complete' ? 'Candidate processing settled, but its results were not published as a catalog.' : partial.discovery === 'completed' ? 'No candidate result was produced.' : 'Candidate discovery did not settle.';
  return { tool: 'plugin_manage', arguments: { action: 'catalog' }, guidance: `${job.status === 'cancelled' ? 'Cancellation is terminal and' : 'The scan failed and'} the existing catalog remains active. ${candidate} ${helper} Re-read the catalog and inspect this owner job before deciding whether to scan again; AIMuse did not retry automatically.` };
}
function completedProjectOpenEffects(output: unknown, projectRetained: boolean, controllerSynchronized: boolean): ApprovedProjectOpenPartialEffects {
  const opened = typeof output === 'object' && output && Array.isArray((output as { opened?: unknown }).opened) && (output as { opened: unknown[] }).opened.every((id) => typeof id === 'string') ? (output as { opened: string[] }).opened : undefined;
  if (!opened) return { sourceRead: 'completed', workspaceIdentity: 'may-have-changed', openedProject: 'may-have-opened', audioController: 'may-have-synchronized' };
  return opened.length
    ? { sourceRead: 'completed', workspaceIdentity: projectRetained ? 'retained' : 'may-have-changed', openedProject: projectRetained ? 'retained' : 'may-have-opened', audioController: controllerSynchronized ? 'synchronized' : 'may-have-synchronized' }
    : { sourceRead: 'completed', workspaceIdentity: 'unchanged', openedProject: 'unchanged', audioController: 'unchanged' };
}
export function jobSummary(job: AsyncJob): Record<string, unknown> { const summary = { id: job.id, projectId: job.projectId, kind: job.kind, status: job.status, progress: job.progress, message: job.message, createdAt: job.createdAt, updatedAt: job.updatedAt, error: job.error, result: terminal(job.status) ? job.result : undefined, dependency: job.status === 'waiting-for-user' && job.approval ? { type: 'user-approval', approval: job.approval, guidance: 'A human must review this request in AIMuse. job_manage cannot approve it.' } : undefined }; const next = exportJobNext(job) ?? approvedProjectSaveNext(job) ?? approvedProjectOpenNext(job) ?? approvedProjectUnpackNext(job) ?? approvedPluginInstantiateNext(job) ?? approvedMediaImportNext(job) ?? pluginScanJobNext(job) ?? inferredNext(summary); return { ...summary, ...(next ? { next } : {}) }; }

const NextStepSchema = z.object({ tool: z.string().optional().describe('Tool to call next, when another MCP call can advance the workflow.'), arguments: z.record(z.string(), z.unknown()).optional().describe('Suggested arguments; placeholders must be replaced with real IDs or approved paths.'), guidance: z.string().describe('Plain-language next action and boundary.'), humanRequired: z.boolean().optional().describe('True when only a human in AIMuse can advance the dependency.') }).strict();
const ToolOutputSchema = z.object({ data: z.unknown().describe('The tool-specific result. Text content contains the same JSON for clients without structured-output support.'), next: NextStepSchema.optional().describe('Explicit follow-up for jobs, approvals, or incomplete calls.') }).strict();
const TOOL_OUTPUT = { outputSchema: ToolOutputSchema } as const;

interface ActionRule { description: string; required?: string[]; allowed?: string[] }
function actionSchema<const Actions extends readonly [string, ...string[]], Fields extends z.ZodRawShape>(actions: Actions, fields: Fields, rules: Record<Actions[number], ActionRule>) {
  const names = Object.keys(fields);
  const schema = z.object({ action: z.enum(actions).describe('Selects one action; tools/list oneOf branches define its valid fields.'), ...fields }).strict().superRefine((value, context) => {
    const candidate = value as unknown as Record<string, unknown>; const action = String(candidate.action) as Actions[number]; const rule = rules[action]; const allowed = new Set(rule.allowed ?? rule.required ?? []);
    for (const required of rule.required ?? []) if (candidate[required] === undefined) context.addIssue({ code: 'custom', path: [required], message: `${required} is required when action is ${action}.` });
    for (const name of names) if (candidate[name] !== undefined && !allowed.has(name)) context.addIssue({ code: 'custom', path: [name], message: `${name} is not valid when action is ${action}.` });
  });
  return schema.meta({ oneOf: actions.map((actionValue) => { const action = actionValue as Actions[number]; const rule = rules[action]; const allowed = new Set(rule.allowed ?? rule.required ?? []); const forbidden = names.filter((name) => !allowed.has(name)); return { title: `${action}: ${rule.description}`, properties: { action: { const: action } }, required: ['action', ...(rule.required ?? [])], ...(forbidden.length ? { not: { anyOf: forbidden.map((name) => ({ required: [name] })) } } : {}) }; }) });
}

const ProjectIdField = z.string().min(1).optional().describe('Open project ID. When allowed and omitted, AIMuse uses the active project.');
const SessionSchema = actionSchema(['join', 'inspect', 'update', 'leave'], {
  name: z.string().min(1).max(100).optional().describe('Agent display name; required to join.'), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional().describe('Optional six-digit actor color.'), projectId: ProjectIdField,
  cursor: z.object({ tick: z.number().int().nonnegative(), trackId: z.string().optional(), tool: z.string().max(80).optional() }).strict().optional().describe('Current musical cursor and optional track/tool context.'),
  range: z.object({ startTick: z.number().int().nonnegative(), endTick: z.number().int().positive(), trackIds: z.array(z.string()).max(200).optional() }).strict().optional().describe('Current selected musical range; endTick must be after startTick.'),
  client: z.object({ product: z.string().max(100).optional(), model: z.string().max(160).optional(), effort: z.string().max(80).optional(), taskId: z.string().max(240).optional(), version: z.string().max(80).optional() }).strict().optional().describe('Non-secret client/model metadata shown in collaboration presence.'),
}, {
  join: { description: 'establish authenticated actor presence', required: ['name'], allowed: ['name', 'color', 'projectId', 'cursor', 'range', 'client'] }, inspect: { description: 'read presence and human locks' },
  update: { description: 'update this session cursor/range presence', allowed: ['projectId', 'cursor', 'range'] }, leave: { description: 'remove this session presence' },
});
const ProjectManageSchema = actionSchema(['list', 'new', 'activate', 'open', 'save', 'close', 'checkpoint', 'branch', 'compare', 'merge', 'discard-branch', 'pack', 'unpack'], {
  projectId: ProjectIdField, path: z.string().min(1).optional().describe('Local working-folder or pack source path; file authority applies.'), destination: z.string().min(1).optional().describe('Local output folder/file; file authority and no-overwrite rules apply.'), kind: z.enum(['song', 'sfx']).optional().describe('Project kind for new.'), name: z.string().max(200).optional().describe('Project, checkpoint, or branch name according to action.'), sampleRate: z.union([z.literal(44_100), z.literal(48_000), z.literal(96_000)]).optional().describe('New-project sample rate.'), bpm: z.number().min(20).max(400).optional().describe('New-project initial tempo.'), variantId: z.string().min(1).optional().describe('Named branch/variant ID.'), expectedComparison: VariantComparisonCaptureSchema.optional().describe('For merge only: copy comparisonCapture unchanged from compare to reject changed main/variant state; this read guard grants no authority.'), force: z.boolean().optional().describe('For close only: discard unsaved in-memory state without saving.'), overwrite: z.boolean().optional().describe('For pack only: explicit destination-overwrite intent; authority still applies.'),
}, {
  list: { description: 'list open projects' }, new: { description: 'create a project', allowed: ['kind', 'name', 'sampleRate', 'bpm'] }, activate: { description: 'activate a project', allowed: ['projectId'] }, open: { description: 'open an approved working folder', required: ['path'] }, save: { description: 'save active/specified project to its current or approved path', allowed: ['projectId', 'path'] }, close: { description: 'close a project, preserving dirty state unless force is explicit', allowed: ['projectId', 'force'] }, checkpoint: { description: 'create a durable project checkpoint', allowed: ['projectId', 'name'] }, branch: { description: 'create a named variant', allowed: ['projectId', 'name'] }, compare: { description: 'compare a named variant', required: ['variantId'] }, merge: { description: 'merge a named variant with an optional reviewed comparison guard', required: ['variantId'], allowed: ['variantId', 'expectedComparison'] }, 'discard-branch': { description: 'discard a named variant', required: ['variantId'] }, pack: { description: 'start a portable-pack job', required: ['destination'], allowed: ['projectId', 'destination', 'overwrite'] }, unpack: { description: 'unpack to a new approved destination', required: ['path', 'destination'] },
});
const TransportSchema = actionSchema(['status', 'play', 'record', 'pause', 'stop', 'seek', 'loop'], { tick: z.number().int().nonnegative().optional().describe('Absolute musical tick for seek.'), loopEnabled: z.boolean().optional().describe('Whether looping is enabled.'), loopStartTick: z.number().int().nonnegative().optional().describe('Inclusive loop start tick.'), loopEndTick: z.number().int().positive().optional().describe('Exclusive loop end tick.'), recordingSource: z.enum(['microphone', 'midi-input']).optional().describe('Physical recording source; requires policy or human approval.') }, {
  status: { description: 'read transport state' }, play: { description: 'start playback' }, record: { description: 'request policy-gated recording', allowed: ['recordingSource'] }, pause: { description: 'pause playback' }, stop: { description: 'stop playback' }, seek: { description: 'seek to an absolute tick', required: ['tick'] }, loop: { description: 'configure looping', required: ['loopEnabled'], allowed: ['loopEnabled', 'loopStartTick', 'loopEndTick'] },
});
const MediaSchema = actionSchema(['list', 'import', 'analyze', 'measure-mix', 'observe-clip', 'audition', 'consolidate'], { projectId: ProjectIdField, clipId: z.string().min(1).max(240).optional().describe('Audio clip ID captured from project observation.'), expectedProjectRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('Captured project revision for read-only clip observation.'), expectedClipRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('Captured audio clip revision.'), expectedAssetRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('Captured source asset revision.'), expectedAssetSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional().describe('Captured source WAV SHA-256.'), paths: z.array(z.string().min(1)).min(1).max(512).optional().describe('Local media paths; inline bytes are never accepted.'), assetId: z.string().min(1).optional().describe('Project media asset ID.'), trackId: z.string().min(1).optional().describe('Destination or single audition track ID.'), trackIds: z.array(z.string()).max(200).optional().describe('Optional audition/consolidation track subset.'), startTick: z.number().int().nonnegative().optional(), endTick: z.number().int().positive().optional(), placeAtTick: z.number().int().nonnegative().optional().describe('Consolidated clip placement tick.'), sfx: SfxPreviewSelectionSchema.optional() }, {
  list: { description: 'list project assets', allowed: ['projectId'] }, 'observe-clip': { description: 'observe actual audio-clip DSP peak bins before track processing, with captured identity and no output/job/edit', required: ['projectId', 'clipId', 'expectedProjectRevision', 'expectedClipRevision', 'expectedAssetRevision', 'expectedAssetSha256'] }, 'measure-mix': { description: 'measure rendered track/master levels for the current revision without writing files or changing the project', allowed: ['projectId'] }, import: { description: 'import approved local paths', required: ['paths'], allowed: ['projectId', 'paths'] }, analyze: { description: 'analyze one asset', required: ['assetId'], allowed: ['projectId', 'assetId'] }, audition: { description: 'start an auditory observation or one processed SFX variant render job', allowed: ['projectId', 'trackId', 'trackIds', 'startTick', 'endTick', 'sfx'] }, consolidate: { description: 'render and optionally place consolidated audio', allowed: ['projectId', 'trackId', 'trackIds', 'startTick', 'endTick', 'placeAtTick'] },}).refine(value => !value.sfx || (value.trackId === undefined && value.trackIds === undefined && value.startTick === undefined && value.endTick === undefined), 'SFX preview uses the captured deliverable range and full mix.');
const PluginSchema = actionSchema(['catalog', 'scan', 'instantiate', 'set-parameter', 'set-preset', 'bypass', 'remove'], { projectId: ProjectIdField, roots: z.array(z.string()).max(50).optional().describe('Optional local scan roots.'), trackId: z.string().min(1).optional(), pluginId: z.string().min(1).optional(), deviceId: z.string().min(1).optional(), parameterId: z.string().min(1).optional(), value: z.number().optional(), presetName: z.string().min(1).max(500).optional(), bypassed: z.boolean().optional() }, {
  catalog: { description: 'read the plug-in catalog' }, scan: { description: 'start a local scan job', allowed: ['roots'] }, instantiate: { description: 'instantiate an allowed plug-in', required: ['trackId', 'pluginId'], allowed: ['projectId', 'trackId', 'pluginId'] }, 'set-parameter': { description: 'set a stable parameter ID', required: ['deviceId', 'parameterId', 'value'], allowed: ['projectId', 'deviceId', 'parameterId', 'value'] }, 'set-preset': { description: 'select a preset by name', required: ['deviceId', 'presetName'], allowed: ['projectId', 'deviceId', 'presetName'] }, bypass: { description: 'set device bypass state', required: ['deviceId'], allowed: ['projectId', 'deviceId', 'bypassed'] }, remove: { description: 'remove a device', required: ['deviceId'], allowed: ['projectId', 'deviceId'] },
});
const JobSchema = actionSchema(['list', 'inspect', 'wait', 'cancel', 'approval-dependency'], { jobId: z.string().min(1).optional().describe('Owned job ID; foreign IDs are indistinguishable from missing IDs.'), timeoutMs: z.number().int().min(0).max(30_000).optional().describe('Bounded wait duration. Zero performs one immediate observation.') }, {
  list: { description: 'list only this authenticated actor’s jobs' }, inspect: { description: 'inspect one owned job', required: ['jobId'] }, wait: { description: 'wait briefly for one owned job', required: ['jobId'], allowed: ['jobId', 'timeoutMs'] }, cancel: { description: 'request cancellation of one owned job', required: ['jobId'] }, 'approval-dependency': { description: 'inspect a human-only approval dependency without granting it', required: ['jobId'] },
});
const HistorySchema = actionSchema(['undo', 'redo'], { projectId: ProjectIdField }, { undo: { description: 'undo only this authenticated actor’s latest eligible edit', allowed: ['projectId'] }, redo: { description: 'redo only this authenticated actor’s latest eligible edit', allowed: ['projectId'] } });
const TraceReplaySchema = z.object({
  projectId: z.string().min(1).describe('Open project whose durable trace owns the transaction.'),
  transactionId: z.string().min(1).describe('Transaction ID selected from project_apply or aimuse://projects/{id}/trace.'),
}).strict();
const ProjectApplySchema = z.object({ projectId: z.string().min(1).describe('Open project ID to mutate.'), variantId: z.string().min(1).optional().describe('Required only when commitMode is branch.'), clientOperationId: z.string().min(1).max(240).describe('Caller-generated idempotency key; reuse returns duplicate rather than reapplying.'), label: z.string().min(1).max(500).describe('Human-readable intent shown in activity/history.'), operations: z.array(z.record(z.string(), z.unknown()).meta({ required: ['kind'], properties: { kind: { enum: PUBLIC_OPERATION_KINDS } } })).min(1).max(512).optional().describe('Canonical edits. Get exact fields with aimuse_help topic operation-schemas and operationKind. Choose one of operations, score, starter or transform.'),
  preview: z.enum(['none', 'after', 'compare']).default('none').describe('Return short transient master WAV blocks after a commit. Compare returns before then after.'),
  previewAt: z.number().min(0).max(1_000_000).optional().describe('Preview start in quarter notes. Defaults to the first changed clip.'),
  starter: StarterSchema.optional(), transform: TransformSchema.optional(), score: ScoreSchema.optional(), commitMode: z.enum(['direct', 'checkpointed', 'branch']).default('direct').describe('direct applies now; checkpointed forces a safety checkpoint; branch requires variantId.') }).strict().superRefine((value, context) => { if (value.previewAt !== undefined && value.preview === 'none') context.addIssue({ code: 'custom', message: 'previewAt requires an audio preview.' });
  if ([value.score, value.operations, value.starter, value.transform].filter(Boolean).length !== 1) context.addIssue({ code: 'custom', message: 'Provide exactly one of score, operations, starter or transform.' });
  if (value.commitMode === 'branch' && !value.variantId) context.addIssue({ code: 'custom', path: ['variantId'], message: 'variantId is required when commitMode is branch.' }); if (value.commitMode !== 'branch' && value.variantId) context.addIssue({ code: 'custom', path: ['variantId'], message: 'variantId is valid only when commitMode is branch.' }); }).meta({ oneOf: ['operations', 'score', 'starter', 'transform'].map(field => ({ required: [field] })), allOf: [{ if: { properties: { commitMode: { const: 'branch' } }, required: ['commitMode'] }, then: { required: ['variantId'] } }] });

export const MCP_GUIDE = `# AIMuse MCP guide

## Safe starting workflow

1. Call \`aimuse_help\` with \`getting-started\` and then \`session_manage\` with \`join\`.
2. Use \`project_manage list\` and \`project_observe\` before changing state.
3. Submit musical edits through \`project_apply\` with a unique \`clientOperationId\`, current entity revisions, a clear label, and the smallest useful operation set.
4. When a result contains \`jobId\` or \`next\`, follow that guidance with \`job_manage\`. Waiting approvals are human-only and must be reviewed in AIMuse. Do not submit another approval-capable request until the prior request is terminal; AIMuse fails a concurrent request with \`approval_pending\` and creates no second job.
5. Re-observe state after commits. Use \`history_manage\` for only your authenticated actor's undo/redo. Use \`trace_replay\` to visualize a selected durable transaction without reapplying it.

## Identity, collaboration, and privacy

The server assigns the authenticated actor ID. Agent-supplied transaction actors, timestamps, revisions, assets, historical provenance, checkpoints, and variants are not trusted. Presence is collaborative, while job summaries/details/results are visible only to the owning authenticated session; a foreign job ID is indistinguishable from a missing ID. Active human entity/time locks take priority and return a retryable locked result without mutation. Direct and branch project transactions, actor-scoped undo/redo, checkpoint/variant create/merge/discard actions, plug-in parameter/preset/bypass/remove actions, WAV media analysis, and audition/consolidation render-job creation enter one four-lane actor-round-robin scheduler with bounded per-actor and global queues; backpressure is explicit and retryable. Queued cancellation starts no mutation. Queued plug-in device cancellation invokes no project transaction. Queued WAV analysis performs no source read, managed-cache write, or project transaction. Queued audition/consolidation creates no render job, invokes no render, writes no cache, and starts no project transaction. Running admission work is not preempted. History, checkpoint/variant, plug-in-device, and media actions are not generally idempotent, so inspect owned jobs when applicable and re-observe the project before deciding whether to issue another one. Branch creation retains its checkpoint-first compound-service semantics after it starts; cancellation is zero-write only while the request remains queued. Running WAV analysis writes three content-addressed cache outputs before one atomic asset-registration transaction, so cache artifacts can remain if a write or commit later fails. Admitted audition/consolidation job creation does not keep a mutation lane occupied while render remains pending. Cancelling that running job does not preempt the render or an already-started project transaction: late cache may remain, an in-flight asset commit may remain, and an in-flight consolidation clip commit may remain. Cancelled and failed jobs report those retained effects; a cancelled job is never overwritten by late completion or failure. Media import retains its separate authority and multi-file contract. Plug-in catalog observation, scan jobs, and authority-gated instantiate retain separate contracts and are not claimed by device-edit admission. Scan cancellation is terminal but does not preempt an already-started native helper or catalog write: partial candidate work is never published, while a complete replacement may remain if its atomic write resolves. Inspect the owner job again and re-read the globally shared catalog before repetition; AIMuse neither retries nor cleans up automatically.

Each engine start creates a fresh 32-byte bearer. AIMuse publishes it only in an atomic, user-private, PID/instance-bound run-state file for its product-owned stdio bridge, then removes that file on clean stop. The durable client setup launches that bridge with only the stable target-engine profile and contains no Chromium profile switch, bearer or per-launch value. The entry derives a real link-free Electron sibling, rejects canonical/filesystem aliases, revalidates it around installation, and prohibits macOS bridge activation. The bridge authenticates every loopback HTTP request, validates exact engine identity, recovers same-session notification-stream loss on the next client message, deletes a remote session whose initialization completes after close, and automatically initializes fresh internal authority after engine restart. The listener binds only to loopback, validates localhost Host/Origin, exposes no unauthenticated health or MCP endpoint, caps sessions, and keeps jobs owner-scoped.

## Files, jobs, and approvals

Approved media import cancellation is terminal. Waiting cancellation starts no authority continuation, source read, cache copy or per-file project transaction. Running cancellation does not preempt the current file: each file reports source-read, cache-copy, project-transaction, source-registration and warning effects independently; earlier commits and cache output survive later warnings. Inspect the owner job and re-observe before repetition. AIMuse does not clean up, roll back or retry automatically.

Approved project-unpack cancellation is terminal. Waiting cancellation starts no archive or destination work. Running cancellation does not preempt sequential archive reads/writes, validation, or an already-started project open; owner-only results retain entry counts, destination/cleanup state, and later workspace/project/controller settlement. Inspect the destination and re-observe the workspace before repetition. Unpack has no archive-wide atomicity, cleanup, rollback, preemption, automatic retry, or fair-lane promise.

Approved plug-in instantiate cancellation is terminal. Waiting cancellation starts no authority continuation or project transaction. Running cancellation does not preempt its one atomic descriptor-device transaction: a returned commit remains, a returned lock/conflict commits no device, and an exceptional failure is reported conservatively for project re-observation. The continuation honors current target validity and human locks, does not start native plug-in hosting, and is not retried automatically.

Open/import/save/export paths are checked against the process-lifetime authority policy and overwrite rules. An out-of-policy operation creates an owner-only approval job and performs no file I/O. MCP has no approval action: a human must allow or deny the request in AIMuse. Poll with bounded \`job_manage wait\`, then inspect terminal output. Approved project-open cancellation is terminal but does not preempt a running read or audio-controller synchronization: its result distinguishes no-start, uncertain, retained-open and completed-without-open effects, and callers must re-observe before repetition. A successful save records a durable, destination-free \`file.saved\` audit event with project and authenticated actor identity; it is separate from undoable musical history and does not increment the project revision.

## Tools and resources

Each tool call allows at most 1,000,000 argument object keys and array entries across all nesting. Scalar values and string length do not add elements beyond their containing key/entry. This is separate from the 4 MiB HTTP body and 512-operation transaction limits. An excessive call returns an isError tool result before tool-specific validation or execution, with no edits, jobs or approvals. No request is truncated, split or retried automatically; prepare a smaller deliberate request instead of repeating the same oversized call.

Action tools have action-specific \`oneOf\` branches and field descriptions. Use \`aimuse_help\` topics for progressive detail. Call composition for a complete runnable melody/SFX payload, operation-schemas for exact nested fields by kind, and rendering before audio export. Stored editing capabilities do not imply that all DSP is rendered. Resources are optional convenience surfaces: \`aimuse://projects\`, \`aimuse://sessions\`, \`aimuse://plugins\`, this guide, project manifest/snapshot/change/trace templates, owner-only job detail, and bounded analysis/audition media. \`trace_replay\` is the public action for a selected durable transaction: it emits bounded visualization progress and returns a deterministic receipt proving whether canonical state stayed unchanged. Exact-URI subscriptions receive only matching project updates.

## Boundaries

Inline media uploads, external provider calls, agent approval, writes to historical provenance, and generic server-owned operations are rejected. AIMuse has no provider adapter, provider credential, content-generation job, or source-separation adapter. Recording and plug-in hosting can require human approval. Use tool results—not assumptions about client support for instructions, prompts, or resources—as the authoritative next-step surface.`;

const HelpTopicSchema = z.enum(['tasks', 'score', 'starters', 'transform', 'preview', 'presets', 'getting-started', 'tool-contracts', 'projects-and-edits', 'jobs-and-approvals', 'files-and-audit', 'collaboration', 'resources', 'composition', 'operation-schemas', 'rendering', 'instruments']).describe('Focused help topic; omit for getting-started.');
function helpTopic(topic = 'getting-started', operationKind?: string, projectId = '<observed project ID>', actorId = '<session actor ID>'): Record<string, unknown> {
  if (topic === 'starters') return { topic, starters: starterNames,
    example: { projectId, clientOperationId: createId('starter'), label: 'Add a pickup', starter: { kind: 'pickup', variants: 3, at: 0 }, preview: 'after' },
    guidance: 'Use project_apply. Change kind and place at a free beat. Only pickup, confirm and impact accept variants. Explore and chase use matching 16-beat sections. SFX and loop WAVs include the full mix in their range. Separate cues and allow for tails. Export with sfx-batch.' };
  if (topic === 'transform') return { topic, example: { projectId, clientOperationId: createId('edit'), label: 'Lift phrase', transform: { target: { clipId: '<copy target from clips>', revision: 0 }, transpose: 3 }, preview: 'compare' },
    guidance: 'Use project_apply with a current target from clips or notes. Choose one of transpose (semitones, clamped to MIDI range), quantize or arpeggiate (beat interval), legato (true), humanize (seed). Optionally specify noteIds. Refresh target after each edit.' };
  if (topic === 'preview') return { topic, guidance: 'Add preview: after or compare to project_apply. Optional previewAt starts at a quarter-note beat. The returned audio blocks follow preview.parts in order. Short master excerpts are transient. Check status first. An unavailable preview never reverses a commit.' };
  if (topic === 'score') return { topic, example: scoreExample(projectId), instructions: [
    'Use project_apply with this score. Replace projectId with the intended project. Use a fresh clientOperationId per intent.',
    'Each note is [onset, MIDI pitch 0–127, length, velocity 1–127]. Time is in quarter notes at 960 ticks each. Stack onsets for chords.',
    'Each part makes a new instrument track by default. Find bank and program with aimuse_help presets. Or copy target from project_observe tracks and omit bank/program to keep the instrument.',
    'Up to 32 parts, 2048 notes per part, 4096 written notes total. One phrase per existing track. Inspect created clip IDs with project_observe notes.',
  ] };
  const topics: Record<string, Record<string, unknown>> = {
    composition: { rules: COMPOSITION_RULES, example: compositionExample(projectId, actorId), nextSteps: ['Submit example as project_apply arguments, or adapt the IDs/note values first.', 'project_observe the committed entities.', 'export_manage kind master or sfx-batch to an authorized fresh destination, then job_manage wait/inspect.'] },
    'operation-schemas': { operationKinds: operationKind ? [operationKind] : PUBLIC_OPERATION_KINDS, schemas: operationKind ? { [operationKind]: OPERATION_SCHEMAS[operationKind] } : OPERATION_SCHEMAS, rules: operationKind ? COMPOSITION_RULES.filter(rule => rule.includes(operationKind) || rule.startsWith('expectedRevision') || rule.startsWith('Creation payloads')) : COMPOSITION_RULES },
    rendering: { capabilities: RENDER_CAPABILITIES, loudness: { method: 'ITU-R BS.1770-5 mono/stereo', guidance: 'Master exports normalize with linear gain before master gain/pan/mute. Export job result.loudness reports targetLufs, input, normalized and final encoded output measurements. A 0.98 sample-peak cap can prevent reaching target: peakLimited and warnings disclose the achieved level. This is not a true-peak limiter. Positive master gain can clip; clippedSamples and warnings report it. Below-gate audio is not boosted; sub-400 ms audio is measured with a disclosed zero-padded 400 ms window. SFX manifests carry the report per variant. Raw stems are unnormalized.' } },
    instruments: { library: BUNDLED_SOUNDFONT, defaultSettings: DEFAULT_SOUNDFONT, sampler: RENDER_CAPABILITIES.sampler, drumRack: RENDER_CAPABILITIES.drumRack, guidance: 'Add builtinKind soundfont with soundfont settings, before track effects. Select a preset using device.update changes.soundfont. Bank/program are zero-based; bank 128 is drums on any note channel. Import .sf2 with media_manage import, observe asset.soundfontPresets, then select source asset with assetId. Imported banks are copied into project assets on Save/Pack. One active instrument per track; bypass the existing instrument before adding a replacement. Use project_observe after editing and render/audition to hear changes. MIDI export cannot preserve custom SoundFont timbres; export WAV stems for other DAWs.' },
    'getting-started': { shortcuts: [
      'aimuse_help {topic: tasks, query: ...} searches all actions and edits. Use presets to find sounds, score for a playable example.',
      'project_observe {view: tracks} returns targets. Browse clips, notes, events, devices, assets, structure, mix, automation, routing, takes, versions or sfx.',
      'project_apply takes score, starter, transform or operations. Try aimuse_help starters, transform or preview. Use createdProjectId after project_manage new. Get nested fields via aimuse_help operation-schemas with operationKind.',
    ], workflow: ['session_manage join', 'project_manage list', 'project_observe', 'project_apply or a domain tool', 'trace_replay for selected durable transaction visualization', 'job_manage for returned jobId', 're-observe'], rules: ['Use unique clientOperationId values.', 'Treat next as actionable guidance.', 'A human alone can resolve approvals.'] },
    'tool-contracts': { guidance: 'Read tools/list. Every action tool exposes oneOf branches that declare required and forbidden fields; important fields and the structured output envelope are described. Invalid action/field combinations are rejected before execution.' },
    'projects-and-edits': { guidance: 'Observe before applying. project_apply is idempotent and actor-authenticated; branch commits require variantId. Server-owned checkpoint/variant create, merge, and discard actions use fair bounded admission but are not idempotent; compare is read-only. Re-observe revisions after every commit or queued cancellation. trace_replay visualizes a selected durable transaction and returns before/after canonical hashes; it never reapplies the transaction.' },
    'jobs-and-approvals': { guidance: 'Every job belongs to one authenticated actor. Use job_manage list/inspect/wait/cancel. waiting-for-user means a human must decide in AIMuse; MCP cannot approve. Submit one approval-capable request at a time: a concurrent request fails with approval_pending, creates no job, and reveals no incumbent owner, job, or request details. Foreign and missing IDs both return job_not_found. Approved media import cancellation is terminal. Waiting cancellation has no file/project effects; running cancellation does not preempt the current sequential file, so inspect per-file source/cache/transaction/source-registration/warning effects and re-observe before repetition. Earlier commits and cache output remain, with no rollback, cleanup, or retry. Approved project-unpack cancellation is terminal. Waiting cancellation starts no archive/destination/open work; running cancellation does not preempt sequential entries, validation, or project open, so inspect entry counts, destination/cleanup state and later workspace/controller effects before repetition. There is no archive-wide atomicity, cleanup, rollback, preemption, retry or fair-lane promise. Approved project-open cancellation is terminal but does not preempt an already-running source read or audio-controller synchronization: inspect its producer-specific result.partial and re-observe the workspace before deciding whether to open again; AIMuse never retries automatically. Approved project-save cancellation is terminal but does not preempt an already-running save: inspect destination/project/audit partial effects and re-observe before another save; AIMuse does not clean up or retry automatically. Approved plug-in instantiate cancellation is terminal. Waiting cancellation starts no continuation or project transaction; a running returned commit remains, a returned lock/conflict commits no device, exceptional failure remains conservative, native hosting is not started, and AIMuse never retries automatically. Plug-in scan cancellation is terminal but does not preempt an already-started helper or atomic catalog write: inspect its producer-specific result.partial again and re-read the globally shared catalog because a complete replacement may settle late, while partial candidate results are never published. Export cancellation is terminal but cooperative once running: inspect result.partial and the destination before repeating because AIMuse neither preempts/cleans output nor retries automatically, and a portable-pack save may already have completed.' },
    'files-and-audit': { guidance: 'File paths are canonicalized and authority-gated. Rejected access queues only the owner approval job and performs no I/O. Successful saves emit destination-free file.saved audit records without creating an undo step or changing project revision.' },
    collaboration: { guidance: 'Presence is shared and authenticated. Jobs/results stay owner-only. Human entity/time locks preempt conflicting agent edits; unrelated edits remain allowed. project_apply and actor undo/redo share four fair lanes with bounded actor/global queues and explicit retry guidance; checkpoint/variant create/merge/discard actions share those four fair lanes. plug-in parameter/preset/bypass/remove actions share those four fair lanes. WAV media analysis shares those four fair lanes; audition/consolidation render-job creation share those four fair lanes too. Queued cancellation starts no mutation; queued plug-in device cancellation invokes no project transaction, queued WAV analysis performs no source read, managed-cache write, or project transaction, and queued audition/consolidation creates no job/render/cache/project transaction. Pending media-render runtime uses the owner-only job lifecycle without keeping a mutation lane occupied. Running admission work is not preempted. History and checkpoint/variant mutations are not idempotent; plug-in-device and media actions are not generally idempotent. Inspect owned jobs when applicable and re-observe before deciding whether to issue another one. Running WAV analysis can leave content-addressed cache outputs before a failed atomic asset-registration transaction. Running media-job cancellation is cooperative: render output may remain, and already-started asset or consolidation clip transactions may commit; cancelled and failed jobs report retained effects, and a cancelled job never becomes completed or failed later. Media import keeps its separate authority and multi-file contract. Plug-in catalog, scan, and authority-gated instantiate keep their separate discovery/job/approval contracts.' },
    resources: { guidance: 'Resources are optional. aimuse://guide is complete; project manifest/snapshot/change/trace and media templates are observational. Use trace_replay with a project ID and transaction ID from the durable trace for a non-mutating visualization and deterministic audit receipt. aimuse://sessions filters jobs to the reader, and aimuse://jobs/{id} is owner-only. Subscriptions are exact URI strings.' },
  };
  return { topic, ...topics[topic], fullGuideResource: 'aimuse://guide' };
}


interface CommandSession { actor: Actor }
export interface StudioCommandOptions { cacheRoot: string; projects: ProjectService; audio: AudioEngineController; authority: AuthorityManager; media: MediaManager; plugins: PluginManager; exports: ExportManager; unpackProjectPack?: (packPath: string, destinationRoot: string, options?: UnpackProjectPackOptions) => Promise<string> }

interface CommandSpec<T extends z.ZodType> {
  title: string;
  description: string;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  inputSchema: T;
  outputSchema: typeof ToolOutputSchema;
}

interface CommandResult {
  content: Array<{ type: 'text'; text: string } | { type: 'audio'; data: string; mimeType: string }>;
  structuredContent: { data: unknown; next?: NextStep };
}

interface Command {
  spec: CommandSpec<z.ZodType>;
  run: (validated: unknown) => Promise<CommandResult>;
}

// Both front ends validate against the original schema before calling the handler.
// Preserve the schema's inferred result type inside each individual handler.
class CommandRegistry extends Map<string, Command> {
  registerTool<S extends z.ZodType>(name: string, spec: CommandSpec<S>, run: (input: z.output<S>) => Promise<CommandResult>): void {
    this.set(name, { spec, run: validated => run(validated as z.output<S>) });
  }
}

export class StudioCommands {
  private readonly pending = new Map<Id, PendingAction>();
  private readonly mutationScheduler = new FairAgentMutationScheduler();
  private readonly editPreview = new EditPreview();
  constructor(private readonly options: StudioCommandOptions) {
    options.projects.on('approval-expired', (job: AsyncJob) => this.pending.delete(job.id));
    options.projects.on('approval-resolved', (job: AsyncJob, decision: string) => { const pending = this.pending.get(job.id); if (pending && decision !== 'deny') void this.runPending(job, pending); else if (decision === 'deny') this.pending.delete(job.id); });
  }

  // Trusted desktop callers can cancel any visible job. MCP checks owner identity
  // before reaching this same producer dispatch and keeps owner-only summaries.
  cancelJob(jobId: Id): AsyncJob | undefined {
    const projects = this.options.projects; const job = projects.getJob(jobId); if (!job) return undefined;
    const pending = this.pending.get(jobId);
    if (exportJobRequest(job)) this.options.exports.cancel(jobId);
    else if (pending?.producer === 'project-save') this.cancelPendingProjectSave(jobId, pending);
    else if (pending?.producer === 'project-open') this.cancelPendingProjectOpen(jobId, pending);
    else if (pending?.producer === 'project-unpack') this.cancelPendingProjectUnpack(jobId, pending);
    else if (pending?.producer === 'plugin-instantiate') this.cancelPendingPluginInstantiate(jobId, pending);
    else if (pending?.producer === 'media-import') this.cancelPendingMediaImport(jobId, pending);
    else projects.cancelJob(jobId);
    this.pending.delete(jobId);
    return projects.getJob(jobId) ?? job;
  }

  stopAgents(projectId?: Id): number {
    this.cancelQueuedMutations(projectId);
    return this.options.projects.stopAgents(projectId, jobId => { this.cancelJob(jobId); });
  }

  cancelQueuedMutations(projectId?: Id): number { return this.mutationScheduler.cancelQueued(projectId ? { projectId } : {}); }


  disconnectActor(actorId: Id): void {
    this.mutationScheduler.cancelQueued({ actorId });
    this.options.projects.removePresence(actorId);
  }

  clearPending(): void { this.pending.clear(); }

  async observationMedia(projectId: Id, assetId: Id) {
    const projects = this.options.projects;
    const asset = projects.getProject(projectId)?.assets[assetId];
    const path = projects.getAssetSource(projectId, assetId);
    if (!asset || !path || !['analysis', 'audition'].includes(asset.kind)) throw new Error('Observation asset is unavailable.');
    const bytes = await readBoundedFileBytes(path, 64 * 1024 * 1024, undefined, 'Observation asset');
    return { mimeType: asset.mimeType, blob: bytes.toString('base64') };
  }

  commands(actor: Actor) {
    const session = { actor };
    const projects = this.options.projects;
    const commands = new CommandRegistry();
    commands.registerTool('aimuse_help', { title: 'Learn AIMuse MCP workflows', description: 'Start here. Search tasks by intent or presets by instrument name. Get a playable score example or the exact schema for one operationKind.', inputSchema: z.object({ topic: HelpTopicSchema.optional(), projectId: z.string().min(1).optional().describe('Target for examples. Supply when multiple tabs are open.'), query: z.string().trim().min(1).max(100).optional().describe('Search tasks or presets. With no topic this searches tasks.'),
      offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional(), operationKind: z.enum(PUBLIC_OPERATION_KINDS).optional().describe('Filter operation-schemas to one complete payload schema.') }).strict(), ...TOOL_OUTPUT, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async ({ topic, projectId, operationKind, query, offset = 0, limit = 20 }) => {
      if (topic === 'presets') return jsonText({ topic, ...findPresets(query ?? '', offset, limit) });
      if (topic === 'tasks' || (!topic && query)) return jsonText({ topic: 'tasks', ...findTasks({
        session_manage: SessionSchema, project_manage: ProjectManageSchema, transport_manage: TransportSchema, media_manage: MediaSchema,
        plugin_manage: PluginSchema, history_manage: HistorySchema, job_manage: JobSchema,
      }, query ?? '', offset, limit) });
      return jsonText(helpTopic(topic, operationKind, projectId ?? projects.getSoleProjectId(), session.actor.id));
    });
    commands.registerTool('session_manage', { title: 'Manage AIMuse session', description: 'Join before work; inspect shared presence/human locks; update this actor’s cursor/range; or leave. Returns the server-assigned actor, presence and locks.', inputSchema: SessionSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async ({ action, name, color, projectId, cursor, range, client }) => { if (action === 'leave') projects.removePresence(session.actor.id); else { if (name) session.actor.name = name; if (color) session.actor.color = color; if (client) session.actor.client = client; if (action !== 'inspect') projects.updatePresence({ actor: structuredClone(session.actor), projectId, cursor, range, queueDepth: projects.listJobs(session.actor.id).filter((job) => !terminal(job.status)).length, status: 'idle', joinedAt: nowIso() }); } return jsonText({ actor: session.actor, presence: projects.getMcpInfo().sessions, locks: projects.snapshot(session.actor.id).locks }); });

    commands.registerTool('project_manage', { title: 'Manage AIMuse projects', description: 'Use createdProjectId from new. With an attached editor this can differ from activeProjectId. Checkpoint/variant create, merge, and discard mutations use fair bounded admission and are not idempotent; compare remains read-only. Discard requires an active variant, preserves its base/current snapshots and uses captured revision, creation and status guards; actor-scoped undo/redo restores the metadata change. Compare retains entity counts and adds rootChanges with branchChanged/mainChanged/conflict flags for name, settings, lyrics and the five ordering arrays, using the existing whole-root merge rules. Compare also returns comparisonCapture; copy it into merge expectedComparison to reject changed reviewed state, including changes while queued. A stale capture requires a fresh compare; omission preserves legacy merge behavior and the capture grants no authority. Returns project/workspace data, safe save audit, or a jobId; open/save/pack/unpack are authority-gated and jobs use job_manage. Approved project-unpack cancellation is terminal and reports sequential archive/destination/open effects without archive-wide atomicity, preemption, cleanup, rollback, retry, or fair-lane claims. Approved project-open cancellation is terminal and reports source/workspace/project/audio-controller partial effects without preemption or retry. Approved project-save cancellation is terminal and reports destination/project/audit partial effects; a running save is not preempted, cleaned up, or retried automatically.', inputSchema: ProjectManageSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } }, async (request) => {
      const projectId = request.projectId ?? projects.getActiveProjectId();
      if (request.action === 'list') return jsonText(projects.snapshot(session.actor.id).projects);
      if (request.action === 'new') {
        const created = await projects.create({ kind: request.kind ?? 'song', name: request.name, sampleRate: request.sampleRate, bpm: request.bpm }, session.actor);
        const background = created.activeProjectId !== created.createdProjectId;
        return jsonText(background ? { createdProjectId: created.createdProjectId, activeProjectId: created.activeProjectId, projects: created.projects, background } : created,
          { tool: 'project_observe', arguments: { projectId: created.createdProjectId, view: 'tracks' }, guidance: 'Use createdProjectId explicitly on all subsequent calls. An attached editor keeps its active tab.' });
      }
      if (request.action === 'activate' && projectId) return jsonText(await projects.activate(projectId, session.actor.id));
      if (request.action === 'close' && projectId) return jsonText(await projects.close(projectId, request.force ?? false));
      if (request.action === 'checkpoint' && projectId) return this.scheduleProjectDomainMutation(session, projectId, 'checkpoint creation', (actor) => projects.createCheckpoint(projectId, request.name ?? 'Agent checkpoint', actor));
      if (request.action === 'branch' && projectId) return this.scheduleProjectDomainMutation(session, projectId, 'branch creation', (actor) => projects.createBranch(projectId, request.name ?? 'Agent variant', actor));
      if (request.action === 'compare' && request.variantId) return jsonText(await projects.compareBranch(request.variantId));
      if ((request.action === 'merge' || request.action === 'discard-branch') && request.variantId) {
        const variantProjectId = projects.getProjects().find((project) => Boolean(project.variants[request.variantId!]))?.id;
        if (!variantProjectId) return jsonText(request.action === 'merge' ? await projects.mergeBranch(request.variantId, session.actor, request.expectedComparison) : await projects.discardBranch(request.variantId, session.actor));
        if (request.action === 'merge') return this.scheduleProjectDomainMutation(session, variantProjectId, 'branch merge', (actor) => projects.mergeBranch(request.variantId!, actor, request.expectedComparison));
        return this.scheduleProjectDomainMutation(session, variantProjectId, 'branch discard', (actor) => projects.discardBranch(request.variantId!, actor));
      }
      if (request.action === 'pack' && projectId && request.destination) return this.startApprovalCapableJob(session, (reservationId) => this.options.exports.start({ projectId, kind: 'pack', destination: request.destination!, overwrite: request.overwrite ?? false }, session.actor, reservationId));
      if (request.action === 'open' && request.path) return this.fileAction(session, request.path, 'read', 'media', 'Open project folder', { action: 'open', path: resolve(request.path) }, async () => projects.open([request.path]), 'project-open'); if (request.action === 'save' && projectId) { const target = request.path ?? projects.getProject(projectId)?.projectPath; if (!target) return jsonText({ error: 'path_required' }); return this.fileAction(session, target, 'write', 'save', 'Save project folder', { action: 'save', projectId, path: resolve(target) }, async (actor) => projects.save(projectId, target, actor), 'project-save'); } if (request.action === 'unpack' && request.path && request.destination) return this.multiFileAction(session, [{ path: request.path, mode: 'read' }, { path: request.destination, mode: 'write' }], 'pack', 'Unpack portable project', { action: 'unpack', path: resolve(request.path), destination: resolve(request.destination) }, async (_actor, observer) => { const folder = await (this.options.unpackProjectPack ?? unpackProjectPack)(request.path!, request.destination!, { observe: (effect) => observer?.({ producer: 'project-unpack', effect }) }); observer?.({ producer: 'project-unpack', effect: { phase: 'project-open', state: 'started' } }); return projects.open([folder]); }, 'project-unpack'); return jsonText({ error: 'invalid_arguments' });
    });

    commands.registerTool('project_observe', { title: 'Observe AIMuse project', description: 'Start with view tracks. Read pages of clips, notes, events, devices, assets, structure, mix, automation, routing, takes, versions or sfx. Omit view for the canonical snapshot or a sinceRevision diff.', inputSchema: z.object({
      view: ViewSchema.optional(), trackId: z.string().min(1).optional().describe('Filter clips, devices or automation to this track.'),
      clipId: z.string().min(1).optional().describe('Required for notes and events.'),
      offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional(),
      projectId: ProjectIdField, variantId: z.string().min(1).optional().describe('Observe a named branch instead of the main project.'), sinceRevision: z.number().int().nonnegative().optional().describe('Return main-project transactions strictly after this revision instead of the full snapshot.'), includeEditor: z.boolean().default(false).describe('Include attached editor selection, transport and human locks.'), includeFileAudit: z.boolean().default(false).describe('Include durable destination-free file.saved records; these are not undoable content history.'), assetIds: z.array(z.string()).max(20).default([]).describe('Return resource references for these analysis/audition asset IDs.')
    }).strict().superRefine((v, ctx) => {
      if (v.view && v.sinceRevision !== undefined) ctx.addIssue({ code: 'custom', message: 'Choose a view or a sinceRevision diff.' });
      if (!v.view && (v.offset !== undefined || v.limit !== undefined)) ctx.addIssue({ code: 'custom', message: 'Paging requires a view.' });
      if (v.trackId && v.view !== 'clips' && v.view !== 'devices' && v.view !== 'automation') ctx.addIssue({ code: 'custom', message: 'trackId filters clips, devices or automation.' });
      if ((v.view === 'notes' || v.view === 'events') !== Boolean(v.clipId)) ctx.addIssue({ code: 'custom', message: 'Provide clipId for notes and events only.' });
    }), ...TOOL_OUTPUT, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
    async ({ projectId, variantId, sinceRevision, includeEditor, includeFileAudit, assetIds, view, offset = 0, limit = 24, trackId, clipId }) => {
      const id = projectId ?? projects.getActiveProjectId();
      if (!id) return jsonText({ error: 'no_open_project' });
      const project = variantId ? await projects.getBranch(variantId) : projects.getProject(id);
      if (!project || (view && id !== project.id)) return jsonText({ error: 'project_not_open' });
      const workspace = includeEditor ? projects.snapshot(session.actor.id) : undefined;
      return jsonText({
        ...(view ? readProjectView(project, view, offset, limit, trackId, clipId) : { project: sinceRevision === undefined ? project : undefined,
          changes: sinceRevision === undefined || variantId ? undefined : projects.getChanges(id, sinceRevision), revision: project.revision }),
        fileAudit: includeFileAudit ? projects.listFileAudit(id) : undefined,
        editor: workspace ? { activeProjectId: workspace.activeProjectId, selection: workspace.selection, transport: workspace.transport, locks: workspace.locks } : undefined,
        observations: assetIds.map(assetId => {
          const asset = project.assets[assetId];
          return asset ? { assetId, kind: asset.kind, mimeType: asset.mimeType, resource: `aimuse://projects/${id}/media/${assetId}` } : { assetId, error: 'not_found' };
        }),
      });
    });

    commands.registerTool('project_apply', { title: 'Apply AIMuse transaction', description: 'Send a score, starter, transform or up to 512 operations. Optional before/after preview. Returns status plus revision/transaction/checkpoint, bounded conflict, or explicit retryable backpressure; Nested creation metadata fields remain required placeholders; AIMuse overwrites their actor/time attribution. Call aimuse_help composition for a runnable example and rendering for actual audio limits.', inputSchema: ProjectApplySchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } }, async ({ projectId, variantId, clientOperationId, label, operations: rawOperations, score, starter, transform, commitMode, preview, previewAt }) => {
      const recipe = starter && compileStarter(starter, session.actor);
      const compiled = score ? compileScore(score, session.actor) : recipe;
      const operations = rawOperations ?? (transform ? [transformClip(transform)] : compiled!.operations);
      const forbidden = operations.find((operation) => ['asset.add', 'provenance.register', 'provenance.update', 'provenance.delete', 'checkpoint.register', 'variant.register', 'variant.update', 'variant.delete'].includes(String(operation.kind)));
      if (forbidden) return jsonText({ status: 'conflict', message: `${String(forbidden.kind)} is server-owned. Historical generation provenance is read-only; use the corresponding media, checkpoint, or branch tool for other server-owned entities.` });
      const transaction: ProjectTransaction = { id: createId('tx'), clientOperationId, projectId, actor: structuredClone(session.actor), label, createdAt: nowIso(), operations: operations as ProjectOperation[], checkpointPolicy: commitMode === 'checkpointed' ? 'required' : 'auto' };
      const scheduled = await this.submitMutation(session, projectId, operations.length,
        async () => {
          if (preview !== 'none') return projects.applyForPreview(transaction, session.actor, variantId);
          const result = commitMode === 'branch' ? await projects.applyBranch(variantId!, transaction, session.actor) : await projects.apply(transaction, session.actor);
          return { result, snapshots: undefined };
        });
      if (!scheduled.accepted) {
        const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
        if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, { tool: 'project_observe', arguments: { projectId }, guidance: 'Re-observe the project before deciding whether to submit the cancelled intent again.' });
        return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, { guidance: `Wait at least ${scheduled.retryAfterMs} ms, then retry the same idempotent project_apply request.` });
      }
      const { result, snapshots } = scheduled.result;
      const created = result.status === 'committed' ? compiled?.created : undefined;
      const audio = preview !== 'none' && result.status === 'committed'
        ? await this.editPreview.render(this.options.audio, snapshots, preview, previewAt) : undefined;
      const next = compiled || audio || transform ? {
        tool: 'project_observe', arguments: created || transform
          ? { projectId, variantId, view: 'notes', clipId: created?.[0].clipId ?? transform!.target.clipId }
          : { projectId, variantId, view: 'tracks' },
        guidance: result.status === 'committed' ? 'Edit committed. Inspect the result before further changes.' : 'Check the latest clips and revision before deciding on another edit.',
      } : undefined;
      const response = jsonText({ ...result, ...(created && { created }),
        ...(created && recipe && { range: recipe.range, sectionId: recipe.sectionId, deliverableId: recipe.deliverableId }), ...(audio && { preview: audio.feedback }) }, next);
      return audio ? { ...response, content: [...response.content, ...audio.blocks] } : response;
    });

    commands.registerTool('transport_manage', { title: 'Manage AIMuse transport', description: 'Read/control the shared transport and return its state. Seek/loop fields are action-specific; microphone recording is policy-gated, while MIDI input reports unavailable until a native backend is connected.', inputSchema: TransportSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } }, async ({ action, recordingSource, ...options }) => { if (action === 'status') return jsonText(this.options.audio.snapshot()); if (action === 'record' && recordingSource === 'midi-input') return jsonText({ error: 'midi_input_unavailable', message: 'MIDI input capture is unavailable because no native MIDI backend is connected.', retryable: false }, { guidance: 'Do not treat transport recording state as MIDI capture. Connect and verify a native MIDI backend before requesting MIDI input recording.' }); if (action === 'record') { const kind = recordingSource ?? 'microphone'; const decision = this.options.authority.recording(kind); if (!decision.allowed) return this.queueApproval(session, 'approval', decision.approvalKind ?? 'recording', 'Start recording', { action, kind }, async () => this.options.audio.transport('record', options)); } return jsonText(await this.options.audio.transport(action, options)); });
    commands.registerTool('history_manage', { title: 'Manage actor history', description: 'Fairly schedules undo/redo for only this authenticated actor and returns commit/conflict, cancellation, or retryable backpressure; later work from other actors is preserved. History actions are not idempotent.', inputSchema: HistorySchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } }, async ({ action, projectId }) => {
      const actor = structuredClone(session.actor);
      const id = projectId ?? projects.getActiveProjectId();
      if (!id) return jsonText(action === 'undo' ? await projects.undo(undefined, actor) : await projects.redo(undefined, actor));
      const scheduled = await this.submitMutation(session, id, 1, () => action === 'undo' ? projects.undo(id, actor) : projects.redo(id, actor));
      if (!scheduled.accepted) {
        const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
        const next = { tool: 'project_observe', arguments: { projectId: id }, guidance: scheduled.code === 'cancelled'
          ? `No ${action} mutation started. Re-observe the project before deciding whether to issue a new history action.`
          : `Wait at least ${scheduled.retryAfterMs} ms, then re-observe the project before deciding whether to issue a new ${action}; history actions are not idempotent.` };
        if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, next);
        return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, next);
      }
      return jsonText(scheduled.result);
    });
    commands.registerTool('trace_replay', { title: 'Replay durable transaction trace', description: 'Visualizes one selected durable transaction without applying operations. Returns a deterministic, credential-free receipt with source and canonical before/after hashes.', inputSchema: TraceReplaySchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async ({ projectId, transactionId }) => {
      const before = projects.getProject(projectId);
      if (!before) return jsonText({ error: 'no_open_project', projectId });
      const entry = await projects.findTrace(projectId, transactionId);
      if (!entry?.transaction) return jsonText({ error: 'trace_transaction_not_found', projectId, transactionId }, { tool: 'aimuse_help', arguments: { topic: 'resources' }, guidance: `Read aimuse://projects/${projectId}/trace and retry with a transaction ID present in that durable trace.` });
      const replay = await projects.replayTrace(projectId, transactionId);
      if (!replay.replaying) return jsonText({ error: 'trace_replay_unavailable', projectId, transactionId, reason: replay.reason });
      const replayedEntry = await projects.findTrace(projectId, transactionId);
      if (!replayedEntry?.transaction || sha256Json(replayedEntry) !== sha256Json(entry)) return jsonText({ error: 'trace_changed_during_replay', projectId, transactionId });
      const after = projects.getProject(projectId);
      if (!after) return jsonText({ error: 'project_closed_during_trace_replay', projectId, transactionId });
      return jsonText(buildTraceReplayAudit(entry as ReplayableTraceEntry, before, after));
    });

    commands.registerTool('media_manage', { title: 'Manage AIMuse media', description: 'List/import/analyze/render project media. WAV analysis uses fair bounded admission. It verifies a regular WAV source up to 256 MiB against recorded length/SHA-256 before cache output. Observe-clip shares cost-one fair admission and returns at most 1024 peak bins from actual clip processing before track effects/faders/mixing, with explicit project/clip/asset revisions and source hash. It shares bounded source reads with the editor, caps its stereo output at 256 MiB and creates no file, job, asset or edit. Cancellation while awaiting fair admission starts no observation; admitted reads/processing are not preempted. Measure-mix shares fair admission and returns rendered revision/range, per-track peaks/RMS and master loudness/waveform without file output or project mutation. Only one mix measurement runs per engine. These are rendered measurements, not live device meters. Audition/consolidation job creation shares it. Queued render cancellation creates no job or effects; an admitted job does not keep the lane occupied while render remains pending and uses cooperative owner-job cancellation with explicit retained-cache/commit results. Imports accept only authority-approved local paths; approved import cancellation is terminal and reports sequential per-file source/cache/transaction/warning effects without preemption or rollback. Inline bytes are never accepted.', inputSchema: MediaSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } }, async ({ action, projectId, clipId, expectedProjectRevision, expectedClipRevision, expectedAssetRevision, expectedAssetSha256, paths, assetId, trackId, trackIds, startTick, endTick, placeAtTick, sfx }) => {
      const id = projectId ?? projects.getActiveProjectId();
      const project = id ? projects.getProject(id) : undefined;
      if (!id || !project) return jsonText({ error: 'no_open_project' });
      if (action === 'list') return jsonText(Object.values(project.assets));
      if (action === 'observe-clip') return this.scheduleMediaAnalysis(session, id, async () => ({ scope: 'clip-before-track-processing', ...await this.options.media.processedWaveform({ projectId: id, clipId, expectedProjectRevision, expectedClipRevision, expectedAssetRevision, expectedAssetSha256 }) }), 'clip-waveform');
      if (action === 'measure-mix') return this.scheduleMediaAnalysis(session, id, () => {
        const current = projects.getProject(id);
        if (!current) throw new Error('Project closed before measurement started.');
        return this.options.audio.analyzeMix(current);
      }, true);
      if (action === 'analyze' && assetId) return this.scheduleMediaAnalysis(session, id, (actor) => this.options.media.analyze(id, assetId, actor));
      if ((action === 'audition' || action === 'consolidate')) return this.scheduleMediaRender(session, id, action, (actor) => this.startAudition(id, actor, startTick, endTick, trackIds ?? (trackId ? [trackId] : undefined), action === 'consolidate', trackId, placeAtTick, sfx));
      if (action === 'import' && paths?.length) return this.multiFileAction(session, paths.map((path) => ({ path, mode: 'read' as const })), 'media', 'Import media', { action, paths: paths.map((path) => resolve(path)), projectId: id }, async (actor, observer) => this.options.media.importPaths(id, paths, actor, true, (effect) => observer?.({ producer: 'media-import', effect })), 'media-import');
      return jsonText({ error: 'invalid_arguments' });
    });

    commands.registerTool('plugin_manage', { title: 'Manage VST3 and CLAP plug-ins', description: 'Catalog/scan or mutate plug-in devices with action-specific IDs. Parameter, preset, bypass, and remove use fair bounded project admission; queued cancellation invokes no project transaction. Scan returns a jobId whose terminal cancellation reports discovery/helper/candidate/catalog effects; partial candidate work is never published, but a complete replacement may settle late. Instantiate is allowlist-gated; its approved continuation has terminal cancellation and reports descriptor-device transaction effects without claiming native hosting.', inputSchema: PluginSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } }, async ({ action, projectId, roots, trackId, pluginId, deviceId, parameterId, value, presetName, bypassed }) => {
      if (action === 'catalog') return jsonText(this.options.plugins.list());
      if (action === 'scan') return jsonText(this.options.plugins.scan(roots, session.actor));
      const id = projectId ?? projects.getActiveProjectId();
      const project = id ? projects.getProject(id) : undefined;
      if (!id || !project) return jsonText({ error: 'no_open_project' });
      if (action === 'instantiate' && trackId && pluginId) {
        const decision = this.options.authority.plugin(pluginId);
        if (!decision.allowed) return this.queueApproval(session, 'plugin-host', decision.approvalKind ?? 'plugin', 'Instantiate plug-in', { action, projectId: id, trackId, pluginId }, async (actor) => this.options.plugins.instantiate(id, trackId, pluginId, actor, true), structuredClone(session.actor), 'plugin-instantiate');
        return jsonText(await this.options.plugins.instantiate(id, trackId, pluginId, session.actor));
      }
      if (!deviceId || !project.devices[deviceId]) return jsonText({ error: 'device_not_found' });
      let operation: ProjectOperation;
      if (action === 'set-parameter' && parameterId && value !== undefined) operation = { kind: 'device.parameter.set', deviceId, parameterId, value, expectedRevision: project.devices[deviceId].revision };
      else if (action === 'set-preset' && presetName) {
        const device = project.devices[deviceId];
        const settings = device.soundfont;
        if (device.builtinKind === 'soundfont' && settings) {
          const presets = settings.source === 'asset' ? project.assets[settings.assetId!]?.soundfontPresets ?? [] : BUNDLED_SOUNDFONT.presets;
          const matches = presets.filter((preset) => preset.name === presetName);
          const preset = matches.find((entry) => entry.bank === settings.bank) ?? (matches.length === 1 ? matches[0] : undefined);
          if (!preset) return jsonText({ status: 'conflict', message: 'SoundFont preset name is missing or ambiguous. Use aimuse_help instruments and device.update changes.soundfont with exact bank/program.' });
          operation = { kind: 'device.update', deviceId, changes: { presetName, soundfont: { ...settings, bank: preset.bank, program: preset.program } }, expectedRevision: device.revision };
        } else operation = { kind: 'device.update', deviceId, changes: { presetName }, expectedRevision: device.revision };
      }
      else if (action === 'bypass') operation = { kind: 'device.update', deviceId, changes: { bypassed: bypassed ?? true }, expectedRevision: project.devices[deviceId].revision };
      else if (action === 'remove') operation = { kind: 'device.delete', deviceId, expectedRevision: project.devices[deviceId].revision };
      else return jsonText({ error: 'invalid_arguments' });
      const deviceName = project.devices[deviceId].name;
      return this.schedulePluginDeviceMutation(session, id, action, (actor) => projects.apply({ id: createId('tx'), clientOperationId: createId('plugin-operation'), projectId: id, actor, label: `${action}: ${deviceName}`, createdAt: nowIso(), operations: [operation], checkpointPolicy: 'none' }, actor));
    });

    commands.registerTool('export_manage', { title: 'Export AIMuse project', description: 'Starts an owner-scoped export job. Destination authority and explicit overwrite rules apply; poll the returned jobId for terminal output. Running cancellation is terminal but cooperative: partial output or a pack save may remain, and AIMuse does not clean up or retry automatically. Concurrent approval-capable requests fail with approval_pending and create no job.', inputSchema: z.object({ projectId: ProjectIdField, kind: z.enum(['master', 'stems', 'midi', 'dawproject', 'sfx-batch', 'pack']).describe('Export artifact family.'), destination: z.string().min(1).describe('Exact local output path checked by file authority.'), format: z.enum(['wav', 'flac', 'mp3']).optional().describe('Audio exports support WAV only; non-WAV master/stem/SFX-batch requests fail. SFX files also use each deliverable exportFormat; unsupported deliverables are omitted with recorded warnings.'), startTick: z.number().int().nonnegative().optional(), endTick: z.number().int().positive().optional(), trackIds: z.array(z.string()).max(500).optional(), includeCues: z.boolean().optional().describe('Opt-in master WAV point Cue markers, tempo/range mapped with full metadata and omission warnings in the owned job result; other export kinds/codecs reject true. Absent/false preserves existing output.'), overwrite: z.boolean().default(false).describe('Explicit overwrite intent; authority policy still decides.') }).strict(), ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } }, async ({ projectId, ...request }) => { const id = projectId ?? projects.getActiveProjectId(); if (!id) return jsonText({ error: 'no_open_project' }); return this.startApprovalCapableJob(session, (reservationId) => this.options.exports.start({ projectId: id, ...request } as ExportRequest, session.actor, reservationId)); });

    commands.registerTool('job_manage', { title: 'Manage AIMuse jobs', description: 'Owner-only list/inspect/bounded-wait/cancel/dependency. Foreign IDs equal missing IDs. Approval dependencies can only be resolved by a human in AIMuse.', inputSchema: JobSchema, ...TOOL_OUTPUT, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async ({ action, jobId, timeoutMs }) => {
      if (action === 'list') return jsonText(projects.listJobs(session.actor.id).map(jobSummary));
      if (!jobId) return jsonText({ error: 'job_id_required' });
      let job = projects.getJob(jobId);
      if (!job || job.ownerActorId !== session.actor.id) return jsonText({ error: 'job_not_found' });
      const mediaRenderAction = job.kind === 'render' && typeof job.result === 'object' && job.result && 'action' in job.result && ['audition', 'consolidate'].includes(String((job.result as { action?: unknown }).action));
      if (action === 'cancel') {
        job = this.cancelJob(jobId) ?? job;
        if (mediaRenderAction && job.status === 'cancelled') return jsonText(jobSummary(job), { tool: 'job_manage', arguments: { action: 'inspect', jobId }, guidance: 'Cancellation is terminal for this owner job, but it does not preempt the running render or an already-started project transaction. Inspect the job again for its retained-effect result, then re-observe the project before deciding whether to repeat the render action.' });
      }
      if (action === 'wait' && (timeoutMs ?? 0) > 0) { const deadline = Date.now() + (timeoutMs ?? 0); while (!terminal(job.status) && job.status !== 'waiting-for-user' && Date.now() < deadline) { await new Promise((resolvePromise) => setTimeout(resolvePromise, 100)); job = projects.getJob(jobId) ?? job; } }
      return jsonText(jobSummary(job));
    });
    return commands;
  }

  private async fileAction(session: CommandSession, path: string, mode: 'read' | 'write', kind: AsyncJob['kind'], summary: string, request: Record<string, unknown>, run: PendingRun, producer: PendingProducer = 'generic') { return this.multiFileAction(session, [{ path, mode }], kind, summary, request, run, producer); }
  private async submitMutation<T>(session: CommandSession, projectId: Id, cost: number, run: () => Promise<T>): Promise<AgentMutationResult<T>> { const scheduled = await this.mutationScheduler.submit({ actorId: session.actor.id, projectId, cost, run, onStateChange: () => this.refreshMutationPresence(session) }); this.refreshMutationPresence(session); return scheduled; }
  private async scheduleProjectDomainMutation<T>(session: CommandSession, projectId: Id, action: string, run: (actor: Actor) => Promise<T>) {
    const actor = structuredClone(session.actor);
    const scheduled = await this.submitMutation(session, projectId, 1, () => run(actor));
    if (scheduled.accepted) return jsonText(scheduled.result);
    const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
    const next = { tool: 'project_observe', arguments: { projectId }, guidance: scheduled.code === 'cancelled'
      ? `No ${action} started. Re-observe the project before deciding whether to issue another checkpoint/variant mutation.`
      : `Wait at least ${scheduled.retryAfterMs} ms, then re-observe the project before deciding whether to issue another ${action}; checkpoint/variant mutations are not idempotent.` };
    if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, next);
    return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, next);
  }
  private async schedulePluginDeviceMutation<T>(session: CommandSession, projectId: Id, action: string, run: (actor: Actor) => Promise<T>) {
    const actor = structuredClone(session.actor);
    const scheduled = await this.submitMutation(session, projectId, 1, () => run(actor));
    if (scheduled.accepted) return jsonText(scheduled.result);
    const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
    const effect = `No plug-in ${action} project transaction started.`;
    const next = { tool: 'project_observe', arguments: { projectId }, guidance: scheduled.code === 'cancelled'
      ? `${effect} Re-observe the device and project before deciding whether to issue another plug-in device action.`
      : `${effect} Wait at least ${scheduled.retryAfterMs} ms, then re-observe the device and project before deciding whether to issue another plug-in device action; these actions are not idempotent.` };
    if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, next);
    return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, next);
  }
  private async scheduleMediaAnalysis<T>(session: CommandSession, projectId: Id, run: (actor: Actor) => Promise<T>, readOnly: boolean | 'clip-waveform' = false) {
    const actor = structuredClone(session.actor);
    const scheduled = await this.submitMutation(session, projectId, 1, () => run(actor));
    if (scheduled.accepted) return jsonText(scheduled.result);
    const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
    const effect = readOnly === 'clip-waveform' ? 'No processed clip waveform source read or processing started; no file output or project mutation occurs.' : readOnly ? 'No mix measurement started; no file output or project mutation occurs.' : 'No media analysis source read, managed-cache output, or project transaction started.';
    const repeat = readOnly === 'clip-waveform' ? 'observe the processed clip waveform again using fresh project/clip/asset revisions and source hash' : 'analyze again';
    const next = { tool: 'project_observe', arguments: { projectId }, guidance: scheduled.code === 'cancelled'
      ? `${effect} Re-observe the asset and project before deciding whether to ${repeat}.`
      : `${effect} Wait at least ${scheduled.retryAfterMs} ms, then re-observe the project before deciding whether to ${repeat}.${readOnly ? '' : ' Asset analysis is not idempotent.'}` };
    if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, next);
    return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, next);
  }
  private async scheduleMediaRender<T>(session: CommandSession, projectId: Id, action: 'audition' | 'consolidate', run: (actor: Actor) => T | Promise<T>) {
    const actor = structuredClone(session.actor);
    const scheduled = await this.submitMutation(session, projectId, 1, () => Promise.resolve(run(actor)));
    if (scheduled.accepted) return jsonText(scheduled.result);
    const scheduler = { code: scheduled.code, actorQueueDepth: scheduled.queueDepth, globalQueueDepth: scheduled.globalQueueDepth };
    const effect = `No ${action} render job, cache output, or project transaction started.`;
    const next = { tool: 'project_observe', arguments: { projectId }, guidance: scheduled.code === 'cancelled'
      ? `${effect} Re-observe the project before deciding whether to start another media render.`
      : `${effect} Wait at least ${scheduled.retryAfterMs} ms, then re-observe the project before deciding whether to start another media render; render actions are not idempotent.` };
    if (scheduled.code === 'cancelled') return jsonText({ status: 'cancelled', message: scheduled.message, scheduler }, next);
    return jsonText({ status: 'busy', message: scheduled.message, conflict: { retryable: true, retryAfterMs: scheduled.retryAfterMs }, scheduler }, next);
  }
  private refreshMutationPresence(session: CommandSession): void { const existing = this.options.projects.getMcpInfo().sessions.find((presence) => presence.actor.id === session.actor.id); if (!existing) return; const state = this.mutationScheduler.status().actors[session.actor.id]; this.options.projects.updatePresence({ ...existing, actor: structuredClone(session.actor), queueDepth: state?.queued ?? 0, status: state?.active ? 'working' : state?.queued ? 'waiting' : 'idle' }); }
  private async multiFileAction(session: CommandSession, files: Array<{ path: string; mode: 'read' | 'write' }>, kind: AsyncJob['kind'], summary: string, request: Record<string, unknown>, run: PendingRun, producer: PendingProducer = 'generic') { const actor = structuredClone(session.actor); for (const file of files) { const target = resolve(file.path); const present = await stat(target).then(() => true, () => false); const decision = await this.options.authority.file(target, file.mode, present); if (!decision.allowed) return this.queueApproval(session, kind, decision.approvalKind ?? (file.mode === 'read' ? 'file-read' : 'file-write'), summary, request, run, actor, producer); } return jsonText(await run(actor)); }
  private approvalPending() { return jsonText({ error: 'approval_pending', message: 'Another approval-capable request is being prepared or awaits human review. No job was created.', retryable: true }, { guidance: 'Wait for the single visible approval request to be resolved or cancelled, then retry. AIMuse does not reveal another actor’s approval details.', humanRequired: true }); }
  private async startApprovalCapableJob(session: CommandSession, start: (reservationId: Id) => { jobId: Id } | Promise<{ jobId: Id }>) { const reservation = this.options.projects.reserveApproval(session.actor.id); if (!reservation) return this.approvalPending(); try { return jsonText(await start(reservation.reservationId)); } catch (error) { this.options.projects.releaseApprovalReservation(reservation.reservationId); throw error; } }
  private queueApproval(session: CommandSession, kind: AsyncJob['kind'], approvalKind: NonNullable<AsyncJob['approval']>['kind'], summary: string, request: Record<string, unknown>, run: PendingRun, authenticatedActor = structuredClone(session.actor), producer: PendingProducer = 'generic') {
    const reservation = this.options.projects.reserveApproval(authenticatedActor.id); if (!reservation) return this.approvalPending(); const timestamp = nowIso(); const job: AsyncJob = { id: createId('approval-job'), ownerActorId: authenticatedActor.id, projectId: typeof request.projectId === 'string' ? request.projectId : undefined, kind, status: 'waiting-for-user', progress: 0, message: `${summary} is waiting for in-app approval.`, createdAt: timestamp, updatedAt: timestamp, cancellable: true, approval: { kind: approvalKind, summary, request, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }, result: { request } }; if (!this.options.projects.bindApprovalReservation(reservation.reservationId, job.id, authenticatedActor.id)) { this.options.projects.releaseApprovalReservation(reservation.reservationId); return this.approvalPending(); }
    const actor = structuredClone(authenticatedActor);
    if (producer === 'generic') this.pending.set(job.id, { producer, actor, run });
    else if (producer === 'project-unpack') this.pending.set(job.id, { producer, phase: 'waiting', actor, run, partial: initialApprovedProjectUnpackPartial() });
    else if (producer === 'media-import') { const paths = Array.isArray(request.paths) ? request.paths : []; this.pending.set(job.id, { producer, phase: 'waiting', actor, run, partial: initialApprovedMediaImportPartial(paths.length) }); }
    else this.pending.set(job.id, { producer, phase: 'waiting', actor, run });
    this.options.projects.upsertJob(job); return jsonText({ jobId: job.id, status: job.status, dependency: { type: 'user-approval', approval: job.approval } }, { tool: 'job_manage', arguments: { action: 'wait', jobId: job.id, timeoutMs: 0 }, guidance: 'A human must approve or deny this request in AIMuse. This agent may only poll its owned job.', humanRequired: true });
  }

  private async runPending(job: AsyncJob, pending: PendingAction): Promise<void> { if (pending.producer === 'project-save') return this.runPendingProjectSave(job, pending); if (pending.producer === 'project-open') return this.runPendingProjectOpen(job, pending); if (pending.producer === 'project-unpack') return this.runPendingProjectUnpack(job, pending); if (pending.producer === 'plugin-instantiate') return this.runPendingPluginInstantiate(job, pending); if (pending.producer === 'media-import') return this.runPendingMediaImport(job, pending); return this.runPendingGeneric(job, pending); }

  private async runPendingGeneric(job: AsyncJob, pending: GenericPendingAction): Promise<void> { this.options.projects.upsertJob({ ...job, status: 'running', progress: 0.1, message: 'Running approved action…', approval: undefined, updatedAt: nowIso() }); try { const output = await pending.run(structuredClone(pending.actor)); this.options.projects.upsertJob({ ...job, status: 'completed', progress: 1, message: 'Approved action completed.', approval: undefined, updatedAt: nowIso(), result: { ...(typeof job.result === 'object' && job.result ? job.result : {}), output } }); } catch (error) { this.options.projects.upsertJob({ ...job, status: 'failed', message: error instanceof Error ? error.message : String(error), approval: undefined, updatedAt: nowIso(), error: { code: 'approved-action-failed', message: error instanceof Error ? error.message : String(error), retryable: false } }); } finally { this.pending.delete(job.id); } }

  private updatePendingMediaImportEffect(jobId: Id, pending: PendingMediaImportAction, effect: MediaImportFileEffect): void {
    if (!Number.isInteger(effect.index) || effect.index < 0 || effect.index >= pending.partial.files.length) return;
    pending.partial.files[effect.index] = structuredClone(effect);
    const current = this.options.projects.getJob(jobId); if (!current || current.status !== 'cancelled') return;
    const result = typeof current.result === 'object' && current.result ? current.result as Record<string, unknown> : {};
    const next: AsyncJob = { ...current, cancellable: false, message: 'Approved media-import cancellation remains terminal while its sequential continuation settles. Per-file cache, project and warning effects may continue to become more precise; no cleanup or retry was attempted.', updatedAt: nowIso(), result: { ...result, partial: structuredClone(pending.partial) } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
  }

  private cancelPendingMediaImport(jobId: Id, pending: PendingMediaImportAction): AsyncJob | undefined {
    const current = this.options.projects.getJob(jobId); if (!current || terminal(current.status)) return current; const executionStarted = pending.phase === 'running'; const cancelled = this.options.projects.cancelJob(jobId); if (!cancelled || cancelled.status !== 'cancelled') return cancelled;
    const result = typeof cancelled.result === 'object' && cancelled.result ? cancelled.result as Record<string, unknown> : {}; const next: AsyncJob = { ...cancelled, cancellable: false, message: executionStarted ? 'Approved media-import cancellation is terminal. It does not preempt the current file, roll back earlier files, clean cache output, or retry the sequential continuation.' : 'Approved media import cancelled before authority continuation, source-read, cache-copy, project-transaction, or warning effects.', result: { ...result, partial: structuredClone(pending.partial) } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return next;
  }

  private async runPendingMediaImport(job: AsyncJob, pending: PendingMediaImportAction): Promise<void> {
    const current = this.options.projects.getJob(job.id); if (!current || terminal(current.status)) { this.pending.delete(job.id); return; }
    const running: AsyncJob = { ...current, status: 'running', progress: 0.1, message: 'Running approved media import sequentially…', updatedAt: nowIso() }; delete running.approval; delete running.error; this.options.projects.upsertJob(running);
    const runnable = this.options.projects.getJob(job.id); if (!runnable || runnable.status === 'cancelled') { this.pending.delete(job.id); return; } pending.phase = 'running'; pending.partial.continuation = 'running';
    try {
      const output = await pending.run(structuredClone(pending.actor), (progress) => { if (progress.producer === 'media-import') this.updatePendingMediaImportEffect(job.id, pending, progress.effect); }); pending.partial.continuation = 'fulfilled';
      const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial = structuredClone(pending.partial);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, progress: 1, message: 'Approved media-import cancellation remained terminal after the sequential continuation settled. Reported per-file cache outputs, committed transactions, source registrations and warnings remain; no cleanup, rollback or retry was attempted.', updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'completed', cancellable: false, progress: 1, message: 'Approved media import completed sequentially.', updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
    } catch (error) {
      pending.partial.continuation = 'rejected'; const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial = structuredClone(pending.partial); const message = error instanceof Error ? error.message : String(error);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, message: 'Approved media-import cancellation remained terminal after the continuation rejected. Reported per-file effects remain and any in-flight cache or project effect stays conservative; no cleanup, rollback or retry was attempted.', updatedAt: nowIso(), result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...result, partial }, error: { code: 'approved-media-import-failed', message, retryable: false } }; delete next.approval; this.options.projects.upsertJob(next);
    } finally { this.pending.delete(job.id); }
  }

  private updatePendingProjectUnpackEffect(jobId: Id, pending: PendingProjectUnpackAction, effect: ApprovedProjectUnpackProgress): void {
    if (effect.phase === 'archive-read') pending.partial.archiveRead = effect.state === 'completed' ? 'completed' : 'reading';
    else if (effect.phase === 'destination') {
      if (effect.state === 'root-created') pending.partial.destination = 'root-created';
      else if (effect.state === 'cleanup-started') { pending.partial.cleanup = 'running'; delete pending.partial.entries.active; if (pending.partial.entries.discovered) pending.partial.destination = 'may-be-partial'; }
      else if (effect.state === 'removed') { pending.partial.cleanup = 'completed'; pending.partial.destination = 'removed'; }
      else { pending.partial.cleanup = 'failed'; pending.partial.destination = pending.partial.entries.discovered ? 'may-be-partial' : 'root-created'; }
    } else if (effect.phase === 'entry') {
      pending.partial.entries.discovered = Math.max(pending.partial.entries.discovered, effect.index + 1);
      if (effect.state === 'started') {
        pending.partial.entries.active = { index: effect.index, entryType: effect.entryType };
        if (effect.entryType === 'file') pending.partial.entries.fileWritesStarted += 1;
        pending.partial.destination = 'may-be-partial';
      } else if (effect.state === 'completed') {
        if (effect.entryType === 'file') pending.partial.entries.filesWritten += 1; else pending.partial.entries.directoriesCreated += 1;
        if (pending.partial.entries.active?.index === effect.index) delete pending.partial.entries.active;
      }
    } else if (effect.phase === 'project-validation') {
      pending.partial.projectValidation = effect.state === 'completed' ? 'completed' : 'reading';
      if (effect.state === 'completed') pending.partial.destination = 'retained';
    } else {
      pending.partial.projectOpen = 'running'; pending.partial.workspaceIdentity = 'may-have-changed'; pending.partial.openedProject = 'may-have-opened'; pending.partial.audioController = 'may-have-synchronized';
    }
    const current = this.options.projects.getJob(jobId); if (!current || current.status !== 'cancelled') return;
    const result = typeof current.result === 'object' && current.result ? current.result as Record<string, unknown> : {};
    const next: AsyncJob = { ...current, cancellable: false, message: 'Approved project-unpack cancellation remains terminal while archive, destination, validation, and project-open effects settle. No preemption, rollback, cleanup guarantee, or retry is implied.', updatedAt: nowIso(), result: { ...result, partial: structuredClone(pending.partial) } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
  }

  private cancelPendingProjectUnpack(jobId: Id, pending: PendingProjectUnpackAction): AsyncJob | undefined {
    const current = this.options.projects.getJob(jobId); if (!current || terminal(current.status)) return current; const executionStarted = pending.phase === 'running'; const cancelled = this.options.projects.cancelJob(jobId); if (!cancelled || cancelled.status !== 'cancelled') return cancelled;
    const result = typeof cancelled.result === 'object' && cancelled.result ? cancelled.result as Record<string, unknown> : {}; const next: AsyncJob = { ...cancelled, cancellable: false, message: executionStarted ? 'Approved project-unpack cancellation is terminal. It does not preempt archive reading, the current destination write, validation, or an already-started project open; effects may continue to settle.' : 'Approved project unpack cancelled before archive, destination, validation, workspace, opened-project, or audio-controller effects.', result: { ...result, partial: structuredClone(pending.partial) } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return next;
  }

  private settlePendingProjectUnpackOpenFailure(job: AsyncJob, pending: PendingProjectUnpackAction): void {
    if (pending.partial.projectOpen !== 'running') return;
    pending.partial.projectOpen = 'rejected'; const request = approvedProjectUnpackRequest(job); if (!request) return;
    const project = this.options.projects.getProjects().find((candidate) => candidate.projectPath && resolve(candidate.projectPath) === resolve(request.destination));
    if (!project) return;
    pending.partial.workspaceIdentity = 'retained'; pending.partial.openedProject = 'retained'; pending.partial.audioController = 'may-have-synchronized';
  }

  private async runPendingProjectUnpack(job: AsyncJob, pending: PendingProjectUnpackAction): Promise<void> {
    const current = this.options.projects.getJob(job.id); if (!current || terminal(current.status)) { this.pending.delete(job.id); return; } const running: AsyncJob = { ...current, status: 'running', progress: 0.1, message: 'Running approved project unpack sequentially…', updatedAt: nowIso() }; delete running.approval; delete running.error; this.options.projects.upsertJob(running);
    const runnable = this.options.projects.getJob(job.id); if (!runnable || runnable.status === 'cancelled') { this.pending.delete(job.id); return; } pending.phase = 'running'; pending.partial.continuation = 'running'; pending.partial.archiveRead = 'reading';
    try {
      const output = await pending.run(structuredClone(pending.actor), (progress) => { if (progress.producer === 'project-unpack') this.updatePendingProjectUnpackEffect(job.id, pending, progress.effect); }); pending.partial.continuation = 'fulfilled'; pending.partial.projectOpen = 'fulfilled';
      const opened = typeof output === 'object' && output && Array.isArray((output as { opened?: unknown }).opened) ? (output as { opened: unknown[] }).opened : []; const openedProjectId = typeof opened.at(-1) === 'string' ? opened.at(-1) as string : undefined; const openedProject = openedProjectId ? this.options.projects.getProject(openedProjectId) : undefined; const transport = this.options.audio.snapshot(); const openEffects = completedProjectOpenEffects(output, Boolean(openedProject), Boolean(openedProject && transport.projectId === openedProject.id && transport.graphRevision === openedProject.revision)); pending.partial.workspaceIdentity = openEffects.workspaceIdentity; pending.partial.openedProject = openEffects.openedProject; pending.partial.audioController = openEffects.audioController;
      const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial = structuredClone(pending.partial);
      if (settled.status === 'cancelled') { const message = partial.workspaceIdentity === 'retained' && partial.audioController === 'synchronized' ? 'Approved project-unpack cancellation remained terminal after extraction and open completed. Destination output and the synchronized opened project remain.' : partial.workspaceIdentity === 'unchanged' ? 'Approved project-unpack cancellation remained terminal after extraction completed and project open returned without retaining a project. Extracted destination output remains.' : 'Approved project-unpack cancellation remained terminal after the compound continuation returned with uncertain open effects. Extracted destination output remains.'; const next: AsyncJob = { ...settled, cancellable: false, progress: 1, message, updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'completed', cancellable: false, progress: 1, message: 'Approved project unpack and open completed.', updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
    } catch (error) {
      pending.partial.continuation = 'rejected'; this.settlePendingProjectUnpackOpenFailure(job, pending); const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial = structuredClone(pending.partial); const message = error instanceof Error ? error.message : String(error);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, message: 'Approved project-unpack cancellation remained terminal after the compound continuation rejected. Reported destination and open effects remain; no rollback, cleanup guarantee, or retry was applied.', updatedAt: nowIso(), result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...result, partial }, error: { code: 'approved-project-unpack-failed', message, retryable: false } }; delete next.approval; this.options.projects.upsertJob(next);
    } finally { this.pending.delete(job.id); }
  }

  private cancelPendingProjectOpen(jobId: Id, pending: PendingProjectOpenAction): AsyncJob | undefined {
    const current = this.options.projects.getJob(jobId); if (!current || terminal(current.status)) return current; const executionStarted = pending.phase === 'running'; const cancelled = this.options.projects.cancelJob(jobId); if (!cancelled || cancelled.status !== 'cancelled') return cancelled;
    const partial: ApprovedProjectOpenPartialEffects = executionStarted
      ? { sourceRead: 'may-have-completed', workspaceIdentity: 'may-have-changed', openedProject: 'may-have-opened', audioController: 'may-have-synchronized' }
      : { sourceRead: 'not-started', workspaceIdentity: 'unchanged', openedProject: 'unchanged', audioController: 'unchanged' };
    const result = typeof cancelled.result === 'object' && cancelled.result ? cancelled.result as Record<string, unknown> : {}; const next: AsyncJob = { ...cancelled, cancellable: false, message: executionStarted ? 'Approved project-open cancellation is terminal. The running source read, workspace update, and audio-controller synchronization were not preempted or retried.' : 'Approved project open cancelled before source-read, workspace, opened-project, or audio-controller effects.', result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return next;
  }

  private async runPendingProjectOpen(job: AsyncJob, pending: PendingProjectOpenAction): Promise<void> {
    const current = this.options.projects.getJob(job.id); if (!current || terminal(current.status)) { this.pending.delete(job.id); return; } const running: AsyncJob = { ...current, status: 'running', progress: 0.1, message: 'Running approved project open…', updatedAt: nowIso() }; delete running.approval; delete running.error; this.options.projects.upsertJob(running);
    const runnable = this.options.projects.getJob(job.id); if (!runnable || runnable.status === 'cancelled') { this.pending.delete(job.id); return; } pending.phase = 'running';
    try {
      const output = await pending.run(structuredClone(pending.actor)); const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {};
      if (settled.status === 'cancelled') { const opened = typeof output === 'object' && output && Array.isArray((output as { opened?: unknown }).opened) ? (output as { opened: unknown[] }).opened : []; const openedProjectId = typeof opened.at(-1) === 'string' ? opened.at(-1) as string : undefined; const openedProject = openedProjectId ? this.options.projects.getProject(openedProjectId) : undefined; const transport = this.options.audio.snapshot(); const partial = completedProjectOpenEffects(output, Boolean(openedProject), Boolean(openedProject && transport.projectId === openedProject.id && transport.graphRevision === openedProject.revision)); const message = partial.workspaceIdentity === 'retained' && partial.audioController === 'synchronized' ? 'Approved project-open cancellation remained terminal after open completed. Settlement-time workspace and audio-controller state confirm the opened project remains synchronized.' : partial.workspaceIdentity === 'unchanged' ? 'Approved project-open cancellation remained terminal after the read finished without opening a project. Workspace identity and audio-controller state are unchanged.' : 'Approved project-open cancellation remained terminal after open returned with uncertain workspace and audio-controller effects.'; const next: AsyncJob = { ...settled, cancellable: false, progress: 1, message, updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'completed', cancellable: false, progress: 1, message: 'Approved project open completed.', updatedAt: nowIso(), result: { ...result, output } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
    } catch (error) {
      const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial: ApprovedProjectOpenPartialEffects = { sourceRead: 'may-have-completed', workspaceIdentity: 'may-have-changed', openedProject: 'may-have-opened', audioController: 'may-have-synchronized' }; const message = error instanceof Error ? error.message : String(error);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, message: 'Approved project-open cancellation remained terminal after open failed. Source-read, workspace/opened-project, and audio-controller effects remain uncertain. No automatic rollback or retry was attempted.', updatedAt: nowIso(), result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...result, partial }, error: { code: 'approved-project-open-failed', message, retryable: false } }; delete next.approval; this.options.projects.upsertJob(next);
    } finally { this.pending.delete(job.id); }
  }

  private cancelPendingProjectSave(jobId: Id, pending: PendingProjectSaveAction): AsyncJob | undefined {
    const current = this.options.projects.getJob(jobId); if (!current || terminal(current.status)) return current; const executionStarted = pending.phase === 'running'; const cancelled = this.options.projects.cancelJob(jobId); if (!cancelled || cancelled.status !== 'cancelled') return cancelled;
    const partial: ApprovedProjectSavePartialEffects = executionStarted
      ? { destination: 'may-be-partial', project: 'save-may-have-completed', audit: 'may-have-been-recorded' }
      : { destination: 'unchanged', project: 'unchanged', audit: 'unchanged' };
    const result = typeof cancelled.result === 'object' && cancelled.result ? cancelled.result as Record<string, unknown> : {}; const next: AsyncJob = { ...cancelled, cancellable: false, message: executionStarted ? 'Approved project-save cancellation is terminal. The running save was not preempted, cleaned up, or retried automatically.' : 'Approved project save cancelled before destination, project, or file-audit effects.', result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return next;
  }

  private async runPendingProjectSave(job: AsyncJob, pending: PendingProjectSaveAction): Promise<void> {
    const current = this.options.projects.getJob(job.id); if (!current || terminal(current.status)) { this.pending.delete(job.id); return; } const running: AsyncJob = { ...current, status: 'running', progress: 0.1, message: 'Running approved project save…', updatedAt: nowIso() }; delete running.approval; delete running.error; this.options.projects.upsertJob(running);
    const runnable = this.options.projects.getJob(job.id); if (!runnable || runnable.status === 'cancelled') { this.pending.delete(job.id); return; } pending.phase = 'running';
    try {
      const output = await pending.run(structuredClone(pending.actor)); const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {};
      if (settled.status === 'cancelled') { const partial: ApprovedProjectSavePartialEffects = { destination: 'retained', project: 'saved', audit: 'recorded' }; const next: AsyncJob = { ...settled, cancellable: false, progress: 1, message: 'Approved project-save cancellation remained terminal after the save completed. Destination output, project clean state, and file.saved audit remain.', updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'completed', cancellable: false, progress: 1, message: 'Approved project save completed.', updatedAt: nowIso(), result: { ...result, output } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
    } catch (error) {
      const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial: ApprovedProjectSavePartialEffects = { destination: 'may-be-partial', project: 'save-may-have-completed', audit: 'may-have-been-recorded' }; const message = error instanceof Error ? error.message : String(error);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, message: 'Approved project-save cancellation remained terminal after the save failed. Destination output may be partial; project clean-state publication and file-audit recording remain uncertain. No automatic cleanup or retry was attempted.', updatedAt: nowIso(), result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...result, partial }, error: { code: 'approved-project-save-failed', message, retryable: false } }; delete next.approval; this.options.projects.upsertJob(next);
    } finally { this.pending.delete(job.id); }
  }

  private cancelPendingPluginInstantiate(jobId: Id, pending: PendingPluginInstantiateAction): AsyncJob | undefined {
    const current = this.options.projects.getJob(jobId); if (!current || terminal(current.status)) return current; const executionStarted = pending.phase === 'running'; const cancelled = this.options.projects.cancelJob(jobId); if (!cancelled || cancelled.status !== 'cancelled') return cancelled;
    const partial: ApprovedPluginInstantiatePartialEffects = executionStarted
      ? { projectTransaction: 'may-have-committed', device: 'may-have-been-added' }
      : { projectTransaction: 'not-started', device: 'unchanged' };
    const result = typeof cancelled.result === 'object' && cancelled.result ? cancelled.result as Record<string, unknown> : {}; const next: AsyncJob = { ...cancelled, cancellable: false, message: executionStarted ? 'Approved plug-in instantiate cancellation is terminal. The running descriptor-device transaction was not preempted or retried.' : 'Approved plug-in instantiate cancelled before its authority continuation or project transaction.', result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return next;
  }

  private async runPendingPluginInstantiate(job: AsyncJob, pending: PendingPluginInstantiateAction): Promise<void> {
    const current = this.options.projects.getJob(job.id); if (!current || terminal(current.status)) { this.pending.delete(job.id); return; } const running: AsyncJob = { ...current, status: 'running', progress: 0.1, message: 'Running approved plug-in instantiate transaction…', updatedAt: nowIso() }; delete running.approval; delete running.error; this.options.projects.upsertJob(running);
    const runnable = this.options.projects.getJob(job.id); if (!runnable || runnable.status === 'cancelled') { this.pending.delete(job.id); return; } pending.phase = 'running';
    try {
      const output = await pending.run(structuredClone(pending.actor)); const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const request = approvedPluginInstantiateRequest(settled) ?? approvedPluginInstantiateRequest(job); const record = typeof output === 'object' && output ? output as { status?: unknown; deviceId?: unknown } : undefined; const committed = record?.status === 'committed' && typeof record.deviceId === 'string'; const confirmedNoCommit = record?.status === 'locked' || record?.status === 'conflict' || record?.status === 'approval-required'; const retained = Boolean(committed && request && this.options.projects.getProject(request.projectId)?.devices[record.deviceId as string]?.trackId === request.trackId && this.options.projects.getProject(request.projectId)?.devices[record.deviceId as string]?.pluginId === request.pluginId); const partial: ApprovedPluginInstantiatePartialEffects = committed
        ? { projectTransaction: 'committed', device: retained ? 'retained' : 'may-have-been-added' }
        : confirmedNoCommit
          ? { projectTransaction: 'not-committed', device: 'unchanged' }
          : { projectTransaction: 'may-have-committed', device: 'may-have-been-added' };
      if (settled.status === 'cancelled') { const message = partial.projectTransaction === 'committed' && partial.device === 'retained' ? 'Approved plug-in instantiate cancellation remained terminal after the descriptor-device transaction committed. The device remains in the project.' : partial.projectTransaction === 'not-committed' ? 'Approved plug-in instantiate cancellation remained terminal after the continuation settled without committing a device.' : 'Approved plug-in instantiate cancellation remained terminal after the continuation returned with uncertain descriptor-device effects.'; const next: AsyncJob = { ...settled, cancellable: false, progress: 1, message, updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const message = partial.projectTransaction === 'committed' && partial.device === 'retained' ? 'Approved plug-in instantiate transaction committed.' : partial.projectTransaction === 'not-committed' ? 'Approved plug-in instantiate continuation settled without committing a device.' : 'Approved plug-in instantiate continuation returned with uncertain descriptor-device effects.'; const next: AsyncJob = { ...settled, status: 'completed', cancellable: false, progress: 1, message, updatedAt: nowIso(), result: { ...result, output, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next);
    } catch (error) {
      const settled = this.options.projects.getJob(job.id); if (!settled) return; const result = typeof settled.result === 'object' && settled.result ? settled.result as Record<string, unknown> : {}; const partial: ApprovedPluginInstantiatePartialEffects = { projectTransaction: 'may-have-committed', device: 'may-have-been-added' }; const message = error instanceof Error ? error.message : String(error);
      if (settled.status === 'cancelled') { const next: AsyncJob = { ...settled, cancellable: false, message: 'Approved plug-in instantiate cancellation remained terminal after the continuation failed. Descriptor-device effects remain uncertain, and no automatic retry was attempted.', updatedAt: nowIso(), result: { ...result, partial } }; delete next.approval; delete next.error; this.options.projects.upsertJob(next); return; }
      if (settled.status !== 'running') return; const next: AsyncJob = { ...settled, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...result, partial }, error: { code: 'approved-plugin-instantiate-failed', message, retryable: false } }; delete next.approval; this.options.projects.upsertJob(next);
    } finally { this.pending.delete(job.id); }
  }

  renderProjectMedia(request: unknown): { jobId: Id } {
    const value = HumanMediaRenderSchema.parse(request);
    const project = this.options.projects.getProject(value.projectId); if (!project) throw new Error('Project is not open.');
    if (value.trackIds?.some(id => !Object.hasOwn(project.tracks, id) || project.tracks[id].kind === 'folder')) throw new Error('Select existing tracks that carry audio; folders are not render nodes.');
    return this.startAudition(value.projectId, HUMAN_ACTOR, value.startTick, value.endTick, value.trackIds, false, undefined, undefined, value.sfx);
  }

  private startAudition(projectId: Id, actor: Actor, startTick?: number, endTick?: number, trackIds?: Id[], consolidate = false, trackId?: Id, placeAtTick?: number, sfx?: SfxPreviewSelection): { jobId: Id } {
    const selection = sfx ? structuredClone(sfx) : undefined;
    if (selection) captureSfxPreview(this.options.projects.getProject(projectId), selection);
    const jobId = createId(consolidate ? 'consolidate-job' : 'audition-job'); const timestamp = nowIso(); const selectedTrackIds = trackIds?.slice();
    let renderSubject: MediaRenderSubject | undefined; let sfxProcessing: 'not-started' | 'running' | 'completed' | undefined = selection ? 'not-started' : undefined; let processed: ProcessedSfxWav | undefined;
    this.options.projects.upsertJob({ id: jobId, ownerActorId: actor.id, projectId, kind: 'render', status: 'queued', progress: 0, message: consolidate ? 'Consolidation queued.' : 'Audition render queued.', createdAt: timestamp, updatedAt: timestamp, cancellable: true, result: { action: consolidate ? 'consolidate' : 'audition' } });
    let cacheCompleted = false; let asset: MediaAsset | undefined; let assetCommitted = false; let clipId: Id | undefined; let warnings: string[] = [];
    const effectResult = () => ({
      ...(renderSubject ? { renderSubject } : {}),
      ...(sfxProcessing ? { sfxProcessing } : {}),
      ...(processed ? { loudness: processed.loudness, variation: processed.variation, cuePoints: processed.cuePoints, cueOmissions: processed.cueOmissions } : {}),
      ...(assetCommitted && asset ? { assetId: asset.id, resource: `aimuse://projects/${projectId}/media/${asset.id}` } : {}),
      ...(clipId ? { clipId } : {}),
      warnings,
      partial: {
        cache: cacheCompleted ? 'retained' : 'may-be-partial',
        project: clipId ? 'asset-and-clip-committed' : assetCommitted ? 'asset-committed' : 'unchanged',
      },
    });
    const retainCancellation = (): boolean => {
      const current = this.options.projects.getJob(jobId); if (current?.status !== 'cancelled') return false;
      const effects = effectResult();
      const message = clipId
        ? 'Cancelled after the consolidation clip transaction started. The managed render, asset and committed clip remain.'
        : assetCommitted
          ? 'Cancelled after the render-asset transaction started. The managed render and committed asset remain; no later clip transaction started.'
          : cacheCompleted
            ? 'Cancelled while rendering. The completed managed-cache output remains; no project transaction started.'
            : 'Cancelled while rendering. A partial managed-cache output may remain; no project transaction started.';
      this.options.projects.upsertJob({ ...current, cancellable: false, message, updatedAt: nowIso(), result: { ...(typeof current.result === 'object' && current.result ? current.result : {}), ...effects } });
      return true;
    };
    void (async () => {
      try {
        const project = this.options.projects.getProject(projectId); if (!project) throw new Error('Project is not open.');
        const preview = selection ? captureSfxPreview(project, selection) : undefined;
        const renderStart = preview?.deliverable.startTick ?? startTick;
        const renderEnd = preview ? sfxRenderEndTick(project, preview.deliverable) : endTick;
        renderSubject = { projectId: project.id, projectName: project.name, revision: project.revision, startTick: renderStart ?? 0, ...(renderEnd !== undefined ? { endTick: renderEnd } : {}), ...(selectedTrackIds ? { trackIds: selectedTrackIds.slice() } : {}), ...(preview ? { sfx: preview } : {}) };
        const path = join(this.options.cacheRoot, 'auditions', `${jobId}.wav`);
        this.options.projects.upsertJob({ ...this.options.projects.getJob(jobId)!, status: 'running', progress: 0.1, message: 'Rendering auditory observation…', updatedAt: nowIso(), result: { action: consolidate ? 'consolidate' : 'audition', renderSubject } });
        const rendered = await this.options.audio.render(project, path, renderStart, renderEnd, selectedTrackIds);
        cacheCompleted = true; warnings = rendered.warnings.slice();
        if (retainCancellation()) return;
        if (preview) {
          sfxProcessing = 'running';
          this.options.projects.upsertJob({ ...this.options.projects.getJob(jobId)!, message: 'Processing SFX preview…', updatedAt: nowIso(), result: { action: 'audition', renderSubject, sfxProcessing } });
          processed = await processSfxWav(path, preview.deliverable, preview.variantIndex, project);
          warnings.push(...processed.warnings.map(warning => `${preview.deliverable.name} variant ${preview.variantIndex}: ${warning}`));
          sfxProcessing = 'completed';
          if (retainCancellation()) return;
        }
        const hashed = await sha256File(path);
        if (retainCancellation()) return;
        asset = { ...entityBase('asset', actor), kind: consolidate ? 'audio' : 'audition', name: `${preview ? `${preview.deliverable.name} variant ${preview.variantIndex}` : consolidate ? 'Consolidated' : 'Audition'} r${renderSubject.revision} ${new Date().toISOString().replace(/[:.]/g, '-')}.wav`, mimeType: 'audio/wav', sha256: hashed.sha256, byteLength: hashed.byteLength, storage: 'managed-cache', externalPath: path, sampleRate: processed?.sampleRate ?? project.settings.sampleRate, channels: processed?.channels ?? 2, durationSamples: processed?.frames ?? rendered.durationSamples, ...(processed?.sampleLoop ? { sampleLoop: processed.sampleLoop } : {}), source: 'render' };
        const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('render-asset'), projectId, actor, label: preview ? 'Create SFX preview' : consolidate ? 'Consolidate audio' : 'Create audition render', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }], checkpointPolicy: 'none' };
        const result = await this.options.projects.apply(tx, actor); if (result.status !== 'committed') throw new Error(result.message ?? 'Render asset could not be registered.');
        assetCommitted = true; this.options.projects.registerAssetSource(asset.id, path);
        if (retainCancellation()) return;
        if (consolidate && trackId) { const clip = await this.options.media.createAudioClip(projectId, asset.id, trackId, placeAtTick ?? startTick ?? 0, actor); clipId = clip.id; }
        if (retainCancellation()) return;
        this.options.projects.upsertJob({ ...this.options.projects.getJob(jobId)!, status: 'completed', progress: 1, message: preview ? 'Processed SFX preview is ready in Media.' : consolidate ? (clipId ? 'Consolidated audio is in the arrangement.' : 'Consolidated audio is ready in Media.') : 'Audition render is ready.', updatedAt: nowIso(), cancellable: false, result: { action: consolidate ? 'consolidate' : 'audition', renderSubject, assetId: asset.id, resource: `aimuse://projects/${projectId}/media/${asset.id}`, ...(clipId ? { clipId } : {}), ...(processed ? { sfxProcessing, loudness: processed.loudness, variation: processed.variation, cuePoints: processed.cuePoints, cueOmissions: processed.cueOmissions } : {}), warnings } });
      } catch (error) {
        if (retainCancellation()) return;
        const current = this.options.projects.getJob(jobId); if (!current) return;
        const message = error instanceof Error ? error.message : String(error);
        this.options.projects.upsertJob({ ...current, status: 'failed', message, updatedAt: nowIso(), cancellable: false, result: { ...(typeof current.result === 'object' && current.result ? current.result : {}), ...effectResult() }, error: { code: error instanceof UnsupportedAudioRenderError ? error.code : 'audition-render-failed', message, retryable: !(error instanceof UnsupportedAudioRenderError) } });
      }
    })();
    return { jobId };
  }
}
