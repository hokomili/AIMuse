import { access, mkdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  HUMAN_ACTOR, nowIso,
  type AIMuseProject, type Actor, type AsyncJob, type Id,
} from '@aimuse/core';
import type { ExportRequest } from '../common/contracts';
import { masterPeakLimiterRequest, type MasterPeakLimiterSettings } from '../common/master-peak-limiter';
import { validateRetainedExportReport } from '../common/export-reports';
import { AudioEngineController } from './audio-engine';
import { checkOutputSyntax } from './project-output';
import { scopedExport } from './scoped-export';
import { AuthorityManager } from './authority-manager';
import { atomicWriteFile, packProjectFolder } from './persistence';
import { ProjectService } from './project-service';
import { normalizeLoudness, type LoudnessNormalization } from './loudness-normalization';
import { decodeWav } from './wav';
import { processSfxWav, sfxRenderEndTick } from './sfx-processing';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { encodeMidi } from './midi-export';
import { writeDawProject } from './dawproject-archive';
import { mapMasterWavCues, type MasterWavCueMetadata } from './master-wav-cues';

export interface ExportPartialEffects {
  output: 'unchanged' | 'may-be-partial' | 'retained';
  project: 'unchanged' | 'save-may-have-completed';
}
export interface ExportReport { destination: string; warnings: string[]; masterPeakLimiter?: MasterPeakLimiterSettings; loudness?: LoudnessNormalization; fallbackReport?: string; cueMetadata?: MasterWavCueMetadata; request?: ExportRequest; partial?: ExportPartialEffects }
function safeName(value: string): string {
  const cleaned = [...value].map((character) => character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character) ? '_' : character).join('');
  return cleaned.replace(/[. ]+$/g, '').slice(0, 180) || 'Untitled';
}
async function exists(path: string): Promise<boolean> { return access(path).then(() => true, () => false); }
function finalExtension(path: string, extension: string): string { return extname(path).toLowerCase() === extension ? resolve(path) : resolve(`${path}${extension}`); }
function effectiveDestination(request: ExportRequest): string {
  if (request.kind === 'master') return finalExtension(request.destination, `.${request.format ?? 'wav'}`);
  if (request.kind === 'midi') return finalExtension(request.destination, '.mid');
  if (request.kind === 'dawproject') return finalExtension(request.destination, '.dawproject');
  if (request.kind === 'pack') return finalExtension(request.destination, '.aimusepack');
  return resolve(request.destination);
}
function exportPartial(request: ExportRequest, output: ExportPartialEffects['output'], executionStarted: boolean): ExportPartialEffects {
  return { output, project: request.kind === 'pack' && executionStarted ? 'save-may-have-completed' : 'unchanged' };
}
function jobResult(job: AsyncJob): Record<string, unknown> { return typeof job.result === 'object' && job.result ? job.result as Record<string, unknown> : {}; }
function jobRequest(job: AsyncJob): ExportRequest | undefined { return jobResult(job).request as ExportRequest | undefined; }

async function normalizeLufs(path: string, target: number, master?: AIMuseProject['tracks'][string], timeline?: { project: AIMuseProject; startTick: number }, cueMetadata?: MasterWavCueMetadata, limiterSettings?: MasterPeakLimiterSettings): Promise<{ loudness: LoudnessNormalization; warnings: string[] }> {
  const decoded = decodeWav(await readFile(path));
  if (cueMetadata && (decoded.frames !== cueMetadata.durationSamples || decoded.sampleRate !== cueMetadata.sampleRate)) throw new Error('Rendered WAV frames/rate do not match the captured cue metadata.');
  const { wav, loudness, warnings } = normalizeLoudness(decoded, target, master, timeline, cueMetadata?.cuePoints.map(cue => ({ id: cue.cueId, frame: cue.frame, ...(cue.label !== undefined ? { label: cue.label } : {}) })), limiterSettings);
  await atomicWriteFile(path, wav);
  return { loudness, warnings };
}


interface ExportReportExecution {
  inFlight: number;
  projectId: string;
  requestedLocation: string;
  exportKind: ExportRequest['kind'];
  format?: ExportRequest['format'];
  owner: Pick<Actor, 'id' | 'name' | 'kind'>;
  source?: { name: string; revision: number };
  snapshot?: unknown;
  masterPeakLimiter?: MasterPeakLimiterSettings;
}
function retainedExportSnapshot(job: AsyncJob, execution: ExportReportExecution): unknown {
  const result = jobResult(job);
  const report: Record<string, unknown> = {
    executionId: job.id, exportKind: execution.exportKind, ...(execution.format !== undefined ? { format: execution.format } : {}),
    projectId: execution.projectId, ...(execution.source ? { source: { ...execution.source } } : {}),
    owner: { id: execution.owner.id, name: execution.owner.name, kind: execution.owner.kind },
    ...(execution.masterPeakLimiter !== undefined ? { masterPeakLimiter: structuredClone(execution.masterPeakLimiter) } : {}),
    status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt, message: job.message, requestedLocation: execution.requestedLocation,
  };
  for (const field of ['destination', 'warnings', 'fallbackReport', 'loudness', 'cueMetadata', 'partial']) if (Object.hasOwn(result, field)) report[field] = result[field];
  if (job.error) report.error = { code: job.error.code, message: job.error.message, retryable: job.error.retryable };
  return validateRetainedExportReport(report);
}

export class ExportManager {
  private readonly actors = new Map<Id, Actor>();
  private readonly reportExecutions = new Map<Id, ExportReportExecution>();
  /** Captured only after this producer's final update; never probes paths or refreshes source metadata. */
  captureSettledExportReport(jobId: Id): unknown | undefined {
    const execution = this.reportExecutions.get(jobId);
    return execution && !execution.inFlight && execution.snapshot !== undefined ? structuredClone(execution.snapshot) : undefined;
  }
  private settleExportReport(jobId: Id): void {
    const execution = this.reportExecutions.get(jobId);
    if (!execution || execution.inFlight) return;
    try {
      const job = this.projects.getJob(jobId);
      if (!job || job.approval || !['completed', 'failed', 'cancelled'].includes(job.status)) return;
      execution.snapshot = retainedExportSnapshot(job, execution);
    } catch { execution.snapshot = { unsupportedRetainedExportReport: true }; /* Retention failure never changes the export's outcome. */ }
  }
  private scheduleExportReportSettlement(jobId: Id): void {
    const execution = this.reportExecutions.get(jobId);
    if (!execution) return;
    execution.inFlight++; execution.snapshot = undefined;
    queueMicrotask(() => { execution.inFlight--; this.settleExportReport(jobId); });
  }

  constructor(private readonly projects: ProjectService, private readonly audio: AudioEngineController, private readonly authority: AuthorityManager) { projects.on('approval-expired', (job: AsyncJob) => { this.actors.delete(job.id); this.scheduleExportReportSettlement(job.id); }); projects.on('approval-resolved', (job: AsyncJob, decision: string) => { const request = (job.result as { request?: ExportRequest } | undefined)?.request; const actor = this.actors.get(job.id); if (request && actor && ['render', 'pack'].includes(job.kind) && decision !== 'deny') void this.run(job.id, request, actor, true); else if (decision === 'deny') this.scheduleExportReportSettlement(job.id); }); }

  start(request: ExportRequest, actor: Actor = HUMAN_ACTOR, approvalReservationId?: Id): { jobId: Id } { const limiter = masterPeakLimiterRequest(request, actor.kind === 'human' && actor.id === HUMAN_ACTOR.id); if (request.includeCues !== undefined && typeof request.includeCues !== 'boolean') throw new Error('includeCues must be a boolean.'); if (request.includeCues && (request.kind !== 'master' || (request.format ?? 'wav') !== 'wav')) throw new Error('Point cues are only available in master WAV exports.'); request = structuredClone(request); if (limiter !== undefined) request.masterPeakLimiter = structuredClone(limiter); actor = structuredClone(actor); const jobId = `export-${crypto.randomUUID()}`; if (approvalReservationId && !this.projects.bindApprovalReservation(approvalReservationId, jobId, actor.id)) throw new Error('Approval reservation is no longer available.'); const timestamp = nowIso(); this.actors.set(jobId, structuredClone(actor)); this.reportExecutions.set(jobId, { inFlight: 1, projectId: request.projectId, requestedLocation: request.destination, exportKind: request.kind, ...(request.format !== undefined ? { format: request.format } : {}), owner: { id: actor.id, name: actor.name, kind: actor.kind }, ...(limiter !== undefined ? { masterPeakLimiter: structuredClone(limiter) } : {}) }); this.projects.upsertJob({ id: jobId, ownerActorId: actor.id, projectId: request.projectId, kind: request.kind === 'pack' ? 'pack' : 'render', status: 'queued', progress: 0, message: 'Export queued.', createdAt: timestamp, updatedAt: timestamp, cancellable: true, result: { request, ...(limiter !== undefined ? { masterPeakLimiter: structuredClone(limiter) } : {}) } }); void this.run(jobId, request, actor, false); this.reportExecutions.get(jobId)!.inFlight--; return { jobId }; }

  cancel(jobId: Id): AsyncJob | undefined {
    const current = this.projects.getJob(jobId);
    if (!current || ['completed', 'failed', 'cancelled'].includes(current.status)) return current;
    if (!this.actors.has(jobId)) return this.projects.cancelJob(jobId);
    const request = jobRequest(current); const cancelled = this.projects.cancelJob(jobId);
    if (!cancelled || cancelled.status !== 'cancelled' || !request) return cancelled;
    const executionStarted = current.status === 'running';
    const next: AsyncJob = {
      ...cancelled,
      cancellable: false,
      message: executionStarted
        ? 'Export cancellation is terminal. In-flight output is not preempted, cleaned up, or retried automatically.'
        : 'Export cancelled before destination writes or a portable-pack save started.',
      result: { ...jobResult(cancelled), partial: exportPartial(request, executionStarted ? 'may-be-partial' : 'unchanged', executionStarted) },
    };
    delete next.approval; delete next.error;
    this.projects.upsertJob(next); this.scheduleExportReportSettlement(jobId); return next;
  }

  private async run(jobId: Id, request: ExportRequest, actor: Actor, authorityOverride: boolean): Promise<void> {
    const execution = this.reportExecutions.get(jobId);
    if (execution) { execution.inFlight++; execution.snapshot = undefined; }
    try { await this.execute(jobId, request, actor, authorityOverride); }
    finally {
      if (execution) { execution.inFlight--; this.settleExportReport(jobId); }
    }
  }

  private async execute(jobId: Id, request: ExportRequest, actor: Actor, authorityOverride: boolean): Promise<void> {
    let executionStarted = false;
    try {
      const target = effectiveDestination(request);
      const effectiveRequest = { ...request, destination: target };
      const targetExists = await exists(target);
      let outputRoot: string | undefined;
      if (actor.kind === 'agent' && !authorityOverride) {
        if (request.kind !== 'pack' && this.authority.exportFolder) {
          checkOutputSyntax(request.destination);
          outputRoot = await this.authority.exportRoot(target);
        }
        if (!outputRoot) {
          const decision = await this.authority.file(target, 'write', targetExists);
          const current = this.projects.getJob(jobId);
          if (!current || current.status === 'cancelled') return;
          if (!decision.allowed) {
            this.projects.upsertJob({ ...current, status: 'waiting-for-user',
              message: decision.reason ?? 'Export requires approval.', updatedAt: nowIso(),
              approval: { kind: decision.approvalKind ?? 'file-write', summary: `${actor.name} requests a ${request.kind} export.`,
                request: { destination: target, kind: request.kind, format: request.format, overwrite: request.overwrite,
                  existedAtReview: targetExists, ...(request.includeCues ? { includeCues: true } : {}) },
                expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() } });
            return;
          }
        }
      }
      if (targetExists && !request.overwrite) throw new Error('Export destination exists and overwrite was not explicitly requested.');
      const project = this.projects.getProject(request.projectId);
      if (!project) throw new Error('Project is not open.');
      const runnable = this.projects.getJob(jobId);
      if (!runnable || runnable.status === 'cancelled') return;
      executionStarted = true;
      const reportExecution = this.reportExecutions.get(jobId);
      if (reportExecution) reportExecution.source = { name: project.name, revision: project.revision };
      this.projects.upsertJob({ ...runnable, status: 'running', progress: 0.03, message: `Exporting ${request.kind}…`, updatedAt: nowIso(), approval: undefined });
      const render = (value: ExportRequest) => this.renderExport(project, value, jobId, actor);
      const report = outputRoot
        ? await scopedExport(this.authority, outputRoot, effectiveRequest, render, () => this.projects.getJob(jobId)?.status === 'cancelled')
        : await render(effectiveRequest);
      const current = this.projects.getJob(jobId)!;
      if (current.status === 'cancelled') {
        this.projects.upsertJob({ ...current, cancellable: false, progress: 1, message: `Export cancellation remained terminal after ${request.kind} output completed. The output remains at its destination.`, updatedAt: nowIso(), error: undefined, result: { ...jobResult(current), ...report, request, partial: exportPartial(request, 'retained', true) } });
        return;
      }
      this.projects.upsertJob({ ...current, status: 'completed', cancellable: false, progress: 1, message: `Exported to ${report.destination}${report.warnings.length ? ` with ${report.warnings.length} warning(s). Inspect result.warnings.` : ''}`, updatedAt: nowIso(), result: report });
    } catch (error) {
      const current = this.projects.getJob(jobId)!; const message = error instanceof Error ? error.message : String(error);
      if (current.status === 'cancelled') {
        this.projects.upsertJob({ ...current, cancellable: false, message: `Export cancellation remained terminal. Partial ${request.kind} output may remain; no automatic cleanup or retry was attempted.`, updatedAt: nowIso(), error: undefined, result: { ...jobResult(current), request, partial: exportPartial(request, executionStarted ? 'may-be-partial' : 'unchanged', executionStarted) } });
        return;
      }
      this.projects.upsertJob({ ...current, status: 'failed', cancellable: false, message, updatedAt: nowIso(), result: { ...jobResult(current), request, partial: exportPartial(request, executionStarted ? 'may-be-partial' : 'unchanged', executionStarted) }, error: { code: error instanceof UnsupportedAudioRenderError ? error.code : 'export-failed', message, retryable: !(error instanceof UnsupportedAudioRenderError) } });
    }
  }

  private async renderExport(project: AIMuseProject, request: ExportRequest, jobId: Id, actor: Actor): Promise<ExportReport> {
    switch (request.kind) {
      case 'master': return this.master(project, request);
      case 'stems': return this.stems(project, request, jobId);
      case 'sfx-batch': return this.sfx(project, request, jobId);
      case 'pack': return this.pack(project, request, actor);
      case 'midi': {
        if (request.startTick !== undefined || request.endTick !== undefined) throw new Error('MIDI export currently uses the full arrangement; tick ranges are only supported for audio exports.');
        const encoded = encodeMidi(project, request.trackIds);
        await atomicWriteFile(request.destination, encoded.data);
        return { destination: request.destination, warnings: encoded.warnings };
      }
      case 'dawproject': {
        if (request.startTick !== undefined || request.endTick !== undefined || request.trackIds !== undefined) throw new Error('DAWproject export currently uses the complete project; track and tick-range filters are unavailable.');
        const value = await writeDawProject(project, request.destination, assetId => this.projects.getAssetSource(project.id, assetId));
        return { destination: value.destination, warnings: value.fallbackReport ? value.fallbackReport.split('\n') : [], fallbackReport: value.fallbackReport };
      }
    }
  }

  private async master(project: AIMuseProject, request: ExportRequest): Promise<ExportReport> { if ((request.format ?? 'wav') !== 'wav') throw new UnsupportedAudioRenderError(`${request.format?.toUpperCase()} encoding requires the native codec service; AIMuse did not silently substitute WAV.`); const destination = finalExtension(request.destination, '.wav'); const cueMetadata = request.includeCues ? mapMasterWavCues(project, request.startTick, request.endTick) : undefined; const rendered = await this.audio.render(project, destination, request.startTick, request.endTick, request.trackIds, { skipMasterFader: true }); const normalized = await normalizeLufs(destination, project.settings.masterLufsTarget, Object.values(project.tracks).find((track) => track.kind === 'master'), { project, startTick: request.startTick ?? 0 }, cueMetadata, request.masterPeakLimiter); return { destination, loudness: normalized.loudness, ...(request.masterPeakLimiter !== undefined ? { masterPeakLimiter: structuredClone(request.masterPeakLimiter) } : {}), warnings: [...rendered.warnings, ...normalized.warnings, ...(cueMetadata?.warnings ?? [])], ...(cueMetadata ? { cueMetadata } : {}) }; }
  private async stems(project: AIMuseProject, request: ExportRequest, jobId: Id): Promise<ExportReport> { if ((request.format ?? 'wav') !== 'wav') throw new UnsupportedAudioRenderError(`${request.format?.toUpperCase()} stem encoding requires the native codec service.`); const destination = resolve(request.destination); await mkdir(destination, { recursive: true }); const tracks = Object.values(project.tracks).filter((track) => !['master', 'folder'].includes(track.kind) && (!request.trackIds || request.trackIds.includes(track.id))); const warnings: string[] = []; for (let index = 0; index < tracks.length; index += 1) { if (this.projects.getJob(jobId)?.status === 'cancelled') throw new Error('Export cancelled.'); const path = join(destination, `${String(index + 1).padStart(2, '0')} ${safeName(tracks[index].name)}.wav`); const rendered = await this.audio.render(project, path, request.startTick, request.endTick, [tracks[index].id], { stem: true }); warnings.push(...rendered.warnings); this.projects.upsertJob({ ...this.projects.getJob(jobId)!, progress: 0.05 + 0.9 * (index + 1) / Math.max(1, tracks.length), message: `Rendered stem ${index + 1}/${tracks.length}`, updatedAt: nowIso() }); } return { destination, warnings }; }
  private async sfx(project: AIMuseProject, request: ExportRequest, jobId: Id): Promise<ExportReport> {
    if ((request.format ?? 'wav') !== 'wav') throw new UnsupportedAudioRenderError(`${request.format?.toUpperCase()} SFX-batch encoding is unavailable; use WAV. AIMuse did not silently substitute WAV.`);
    const destination = resolve(request.destination); await mkdir(destination, { recursive: true }); const deliverables = Object.values(project.sfxDeliverables); if (!deliverables.length) throw new Error('Project has no SFX deliverables to export.');
    const warnings: string[] = []; const files = new Set<string>(); const manifest: Array<Record<string, unknown>> = []; let done = 0; const total = deliverables.reduce((sum, value) => sum + value.variantCount, 0);
    for (const deliverable of deliverables) {
      if (deliverable.exportFormat !== 'wav') { warnings.push(`${deliverable.name}: ${deliverable.exportFormat.toUpperCase()} requires the native codec service.`); continue; }
      for (let index = 1; index <= deliverable.variantCount; index += 1) {
        if (this.projects.getJob(jobId)?.status === 'cancelled') throw new Error('Export cancelled.');
        const filename = deliverable.namingTemplate.replaceAll('{project}', safeName(project.name)).replaceAll('{name}', safeName(deliverable.name)).replaceAll('{index}', String(index).padStart(2, '0')).replaceAll('{tags}', safeName(deliverable.tags.join('-'))); const path = join(destination, `${safeName(filename)}.wav`);
        const key = process.platform === 'win32' ? path.toLowerCase() : path; if (files.has(key)) throw new Error(`SFX naming template creates a duplicate destination: ${path}`); files.add(key); if (!request.overwrite && await exists(path)) throw new Error(`SFX destination exists: ${path}`);
        const rendered = await this.audio.render(project, path, deliverable.startTick, sfxRenderEndTick(project, deliverable)); warnings.push(...rendered.warnings);
        const processed = await processSfxWav(path, deliverable, index, project); const { variation, loudness, seamJump } = processed;
        warnings.push(...processed.warnings.map(warning => `${deliverable.name} variant ${index}: ${warning}`));
        manifest.push({ deliverableId: deliverable.id, name: deliverable.name, file: `${safeName(filename)}.wav`, variant: index, tags: deliverable.tags, seamlessLoop: deliverable.seamlessLoop && seamJump <= 1e-6, loopVerification: deliverable.seamlessLoop ? { method: '10 ms cosine boundary fades after variation; final PCM boundary check', seamJump, threshold: 1e-6 } : undefined, loopStartSample: deliverable.seamlessLoop ? 0 : undefined, loopEndSample: deliverable.seamlessLoop ? variation.frames : undefined, embeddedLoop: deliverable.seamlessLoop ? { chunk: 'smpl', type: 'forward', endSampleInclusive: processed.frames - 1, playCount: 0, unityNote: 60 } : undefined, targetLufs: deliverable.targetLufs, loudness, variation, cuePoints: processed.cuePoints, cueOmissions: processed.cueOmissions });
        done += 1; this.projects.upsertJob({ ...this.projects.getJob(jobId)!, progress: 0.05 + 0.9 * done / Math.max(1, total), message: `Rendered SFX ${done}/${total}`, updatedAt: nowIso() });
      }
    }
    if (!manifest.length) throw new Error(`No SFX files rendered. ${warnings.join(' ')}`);
    await atomicWriteFile(join(destination, 'sfx-export.json'), `${JSON.stringify({ format: 'AIMuse SFX export', version: 1, projectId: project.id, generatedAt: nowIso(), files: manifest, warnings }, null, 2)}\n`);
    return { destination, warnings };
  }
  private async pack(project: AIMuseProject, request: ExportRequest, actor: Actor): Promise<ExportReport> { if (!project.projectPath) throw new Error('Save the working project before creating a portable pack.'); if (project.dirty) await this.projects.save(project.id, undefined, actor); const destination = await packProjectFolder(project.projectPath, request.destination); return { destination, warnings: [] }; }
}
