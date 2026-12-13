import { createHash } from 'node:crypto';
import { constants, fstatSync, statSync, type BigIntStats } from 'node:fs';
import { open, mkdir, mkdtemp, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ActiveVariantRenderOriginSchema, ActiveVariantRenderSubjectSchema, HUMAN_ACTOR, samplesToTicks, createId, nowIso,
  type AsyncJob, type AIMuseProject, type ActiveVariantRenderOrigin, type ActiveVariantRenderSubject, type Checkpoint, type MediaAsset, type Variant,
} from '@aimuse/core';
import { ActiveVariantRenderRequestSchema, ActiveVariantRenderEffectsSchema, type ActiveVariantRenderRequest, type ActiveVariantRenderEffects, type ActiveVariantRenderResponse } from '../common/active-variant-render';
import type { VariantComparisonCapture } from '../common/variant-comparison';
import { readProjectSnapshot } from './read-project-snapshot';
import { inspectVerifiedWavStream, type WavLayout } from './wav-inspection';
import type { ProjectRenderResult } from './project-renderer';
import type { ProjectService } from './project-service';

export class ActiveVariantRenderConflict extends Error {}
export class ActiveVariantRenderUnavailable extends Error {}
export type ActiveVariantRenderBranchState = { base: AIMuseProject; current: AIMuseProject; snapshotBinding: string; operationIds: Map<string, number> };
export type ActiveVariantRenderCaptureHost = {
  project(id: string): AIMuseProject | undefined;
  cachedBranch(id: string): ActiveVariantRenderBranchState | undefined;
  resolveAsset(projectId: string, assetId: string): string | undefined;
  binding(project: AIMuseProject, record: Variant, checkpoint: Checkpoint, baseAsset: MediaAsset, basePath: string, currentAsset: MediaAsset, currentPath: string): string;
  comparison(project: AIMuseProject, record: Variant, branch: ActiveVariantRenderBranchState): VariantComparisonCapture;
  queue<T>(projectId: string, work: () => Promise<T>): Promise<T>;
};
export type PreparedActiveVariantRender = {
  readonly request: ActiveVariantRenderRequest;
  readonly ownerProjectId: string;
  readonly project: AIMuseProject;
  readonly subject: ActiveVariantRenderSubject;
  assertCurrent(): void;
  origin(layout: WavLayout): ActiveVariantRenderOrigin;
  dispose(): Promise<void>;
};
const clone = <T,>(value: T): T => structuredClone(value);
const unavailable = () => new ActiveVariantRenderUnavailable('Recorded proposal inputs are unavailable or invalid.');
const conflict = () => new ActiveVariantRenderConflict('The compared project, proposal or source binding changed.');
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
const jsonDataEqual = (left: unknown, right: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(left)), JSON.parse(JSON.stringify(right)));
function own<T extends { id: string }>(map: Record<string,T>, id: string): T | undefined { const value=Object.hasOwn(map,id)?map[id]:undefined;return value&&value.id===id?value:undefined; }
function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.isFile() && right.isFile() && left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mode === right.mode && left.nlink === right.nlink && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}
type Pin = { path: string; file: FileHandle; stat: BigIntStats; sha256: string; byteLength: number; closed: boolean; verified: boolean };

/** Positional bounded reads avoid both payload retention and stream/descriptor ownership ambiguity. */
async function* fileChunks(file: FileHandle, byteLength: number, check: () => void = () => undefined): AsyncGenerator<Buffer> {
  const buffer = Buffer.alloc(64 * 1024); let position = 0;
  while (true) {
    check(); const {bytesRead} = await file.read(buffer,0,buffer.length,position); check();
    if (!bytesRead) return;
    if (position > byteLength - bytesRead) throw unavailable();
    position += bytesRead; yield buffer.subarray(0,bytesRead);
  }
}

type References = { raw: AIMuseProject; record: Variant; checkpoint: Checkpoint; baseAsset: MediaAsset; currentAsset: MediaAsset; basePath: string; currentPath: string; binding: string };
function references(host: ActiveVariantRenderCaptureHost, request: ActiveVariantRenderRequest): References {
  const raw = host.project(request.expectedProject.projectId), frame = request.expectedProject;
  if (!raw || raw.id !== frame.projectId || raw.createdAt !== frame.createdAt || raw.revision !== frame.revision) throw conflict();
  const record = own(raw.variants, request.expectedVariant.id);
  if (!record || record.status !== 'active' || !isDeepStrictEqual(record, request.expectedVariant)) throw conflict();
  const comparison = request.expectedComparison;
  if (comparison.projectId !== raw.id || comparison.projectRevision !== raw.revision || comparison.variantId !== record.id || comparison.variantRevision !== record.revision) throw conflict();
  const checkpoint = own(raw.checkpoints, record.baseCheckpointId);
  if (!checkpoint) throw unavailable();
  const baseAsset = own(raw.assets, checkpoint.snapshotAssetId), currentAsset = own(raw.assets, record.snapshotAssetId ?? checkpoint.snapshotAssetId);
  if (!baseAsset || !currentAsset || baseAsset.kind !== 'checkpoint' || currentAsset.kind !== 'checkpoint') throw unavailable();
  const basePath = host.resolveAsset(raw.id,baseAsset.id), currentPath = host.resolveAsset(raw.id,currentAsset.id);
  if (!basePath || !currentPath) throw unavailable();
  return { raw,record,checkpoint,baseAsset,currentAsset,basePath,currentPath,binding:host.binding(raw,record,checkpoint,baseAsset,basePath,currentAsset,currentPath) };
}
/** Admitted musical references, not every unrelated historical/stored asset. */
function referencedMedia(project: AIMuseProject): Set<string> {
  const ids = new Set<string>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) { if ((key === 'assetId' || key === 'stateAssetId') && typeof child === 'string') ids.add(child); else visit(child); }
  };
  for (const clip of Object.values(project.clips)) if (clip.kind === 'audio') ids.add(clip.assetId);
  for (const device of Object.values(project.devices)) { visit(device.soundfont); visit(device.sampler); visit(device.drumRack); if (device.stateAssetId !== undefined) ids.add(device.stateAssetId); }
  return ids;
}

/** Service-internal admission; no caller project/path/actor is accepted or returned over IPC. */
export async function prepareActiveVariantRender(value: unknown, host: ActiveVariantRenderCaptureHost, wanted: () => boolean = () => true): Promise<PreparedActiveVariantRender> {
  const request = ActiveVariantRenderRequestSchema.parse(value), initial = references(host,request), observed = clone(initial.raw), observedJson = JSON.stringify(initial.raw);
  const capturedAt = new Date().toISOString(), pins: Pin[] = [];
  const allSources: { id: string; raw: MediaAsset; value: MediaAsset; path: string }[] = [];
  const candidate = host.cachedBranch(initial.record.id), cached = candidate?.snapshotBinding === initial.binding ? candidate : undefined;
  const cachedBase = cached && clone(cached.base), cachedCurrent = cached && clone(cached.current);
  const cachedBaseJson = cached && JSON.stringify(cached.base), cachedCurrentJson = cached && JSON.stringify(cached.current);
  let disposed = false;
  const assertOwner = () => {
    if (disposed || !wanted()) throw unavailable();
    const current = references(host,request);
    if (current.raw !== initial.raw || current.record !== initial.record || current.checkpoint !== initial.checkpoint || current.baseAsset !== initial.baseAsset || current.currentAsset !== initial.currentAsset
      || current.binding !== initial.binding || current.basePath !== initial.basePath || current.currentPath !== initial.currentPath
      || JSON.stringify(current.raw) !== observedJson || !isDeepStrictEqual(current.raw,observed)) throw conflict();
    if (cached && (host.cachedBranch(initial.record.id) !== cached || !isDeepStrictEqual(cached.base,cachedBase) || !isDeepStrictEqual(cached.current,cachedCurrent)
      || JSON.stringify(cached.base) !== cachedBaseJson || JSON.stringify(cached.current) !== cachedCurrentJson || cached.snapshotBinding !== initial.binding)) throw conflict();
    for (const source of allSources) if (own(current.raw.assets,source.id) !== source.raw || !isDeepStrictEqual(source.raw,source.value) || host.resolveAsset(current.raw.id,source.id) !== source.path) throw conflict();
  };
  const assertCurrent = () => {
    assertOwner();
    try { for (const pin of pins) if (!pin.closed && !sameFile(pin.stat,fstatSync(pin.file.fd,{bigint:true})) || !sameFile(pin.stat,statSync(pin.path,{bigint:true}))) throw conflict(); }
    catch (cause) { if (cause instanceof ActiveVariantRenderConflict) throw cause; throw unavailable(); }
  };
  const dispose = async () => { if (disposed) return; disposed = true; await Promise.allSettled(pins.filter(pin=>!pin.closed).map(pin=>{pin.closed=true;return pin.file.close();})); };
  const pin = async (path: string, asset: MediaAsset) => {
    assertCurrent();
    if (!Number.isSafeInteger(asset.byteLength) || asset.byteLength < 0 || !/^[a-f0-9]{64}$/i.test(asset.sha256)) throw unavailable();
    const old = pins.find(item=>item.path===path);
    if (old) { if (old.byteLength !== asset.byteLength || old.sha256 !== asset.sha256.toLowerCase()) throw unavailable(); return old; }
    const file = await open(path,constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0)); let kept = false;
    try {
      assertCurrent(); const stat = await file.stat({bigint:true}); assertCurrent();
      if (!stat.isFile() || stat.size !== BigInt(asset.byteLength) || !sameFile(stat,statSync(path,{bigint:true}))) throw unavailable();
      const entry = {path,file,stat,sha256:asset.sha256.toLowerCase(),byteLength:asset.byteLength,closed:false,verified:false}; pins.push(entry); kept = true; return entry;
    } finally { if (!kept) await file.close(); }
  };
  try {
    return await host.queue(initial.raw.id,async()=>{
      assertCurrent(); const basePin = await pin(initial.basePath,initial.baseAsset); assertCurrent();
      const base = await readProjectSnapshot(initial.basePath,initial.baseAsset,initial.raw.id); assertCurrent(); basePin.verified=true;
      const currentPin = await pin(initial.currentPath,initial.currentAsset); assertCurrent();
      const proposal = await readProjectSnapshot(initial.currentPath,initial.currentAsset,initial.raw.id); assertCurrent(); currentPin.verified=true;
      if (base.createdAt !== initial.raw.createdAt || proposal.createdAt !== initial.raw.createdAt) throw unavailable();
      if (cached && (!jsonDataEqual(cached.base,base) || !jsonDataEqual(cached.current,proposal))) throw conflict();
      const branch: ActiveVariantRenderBranchState = cached ?? {base,current:proposal,snapshotBinding:initial.binding,operationIds:new Map()};
      if (!isDeepStrictEqual(host.comparison(initial.raw,initial.record,branch),request.expectedComparison)) throw conflict();
      const renderProject = clone(proposal);
      for (const id of referencedMedia(proposal)) {
        assertCurrent();
        const recorded = own(proposal.assets,id), current = own(initial.raw.assets,id);
        if (!recorded || !current || recorded.createdAt !== current.createdAt || recorded.kind !== current.kind
          || recorded.sha256.toLowerCase() !== current.sha256.toLowerCase() || recorded.byteLength !== current.byteLength) throw unavailable();
        const path = host.resolveAsset(initial.raw.id,id); if (!path) throw unavailable();
        allSources.push({id,raw:current,value:clone(current),path});
        const admitted = await pin(path,recorded); assertCurrent();
        if (!admitted.verified) {
        const stream = fileChunks(admitted.file,recorded.byteLength,()=>{if(!wanted()||host.project(initial.raw.id)!==initial.raw)throw conflict();});
        if (['audio/wav','audio/x-wav','audio/wave'].includes(recorded.mimeType.toLowerCase())) await inspectVerifiedWavStream(stream,{sha256:recorded.sha256,byteLength:recorded.byteLength});
        else {
          const digest=createHash('sha256');let count=0;
          for await(const chunk of stream){if(!wanted()||host.project(initial.raw.id)!==initial.raw)throw conflict();count+=chunk.length;if(count>recorded.byteLength)throw unavailable();digest.update(chunk);}
          if(count!==recorded.byteLength||digest.digest('hex')!==recorded.sha256.toLowerCase())throw unavailable();
        }
        admitted.verified=true;
        }
        // Retain observed path/stat identity, not one open descriptor per musical asset.
        if (!admitted.closed) { admitted.closed=true; await admitted.file.close(); }
        assertCurrent();
        renderProject.assets[id] = {...renderProject.assets[id],storage:'managed-cache',externalPath:path,relativePath:undefined};
      }
      const subject=ActiveVariantRenderSubjectSchema.parse({
        kind:'active-variant-render',capturedAt,
        owner:{projectId:initial.raw.id,name:initial.raw.name,createdAt:initial.raw.createdAt,revision:initial.raw.revision},
        actor:{id:HUMAN_ACTOR.id,name:HUMAN_ACTOR.name,kind:'human'},
        variant:{id:initial.record.id,name:initial.record.name,createdAt:initial.record.createdAt,revision:initial.record.revision,status:'active'},
        snapshot:{assetId:initial.currentAsset.id,sha256:initial.currentAsset.sha256.toLowerCase(),byteLength:initial.currentAsset.byteLength,source:initial.record.snapshotAssetId===undefined?'base-fallback':'recorded-variant',baseCheckpointId:initial.checkpoint.id},
        proposal:{projectId:proposal.id,name:proposal.name,createdAt:proposal.createdAt,updatedAt:proposal.updatedAt,revision:proposal.revision},settings:clone(proposal.settings),
      });
      assertCurrent();
      return {
        request:freeze(clone(request)),ownerProjectId:initial.raw.id,project:freeze(renderProject),subject:freeze(subject),assertCurrent,dispose,
        origin:layout=>ActiveVariantRenderOriginSchema.parse({version:1,subject:clone(subject),scope:{kind:'complete-proposal-mix',startTick:0,requestedEnd:'renderer-default',renderedEndTick:samplesToTicks(proposal,layout.frames)},
          output:{sampleRate:layout.sampleRate,channels:layout.channels,frames:layout.frames,encoding:'float32-wav'},inputValidation:'recorded-identities-and-source-bindings'}),
      };
    });
  } catch(cause) { await dispose(); if(cause instanceof ActiveVariantRenderConflict||cause instanceof ActiveVariantRenderUnavailable)throw cause;throw unavailable(); }
}


export type ActiveVariantRenderOutput = {
  destination: string; sha256: string; byteLength: number; layout: WavLayout; assertCurrent(): void;
};
export type ActiveVariantRenderRegistration = {
  status: 'refused' | 'failed' | 'committed' | 'uncertain'; message?: string; diagnostic?: string; warnings?: string[]; assetId?: string; resource?: string;
};
type OutputReceipt = ActiveVariantRenderOutput & { close(): Promise<void> };
async function inspectOutput(path: string, result: ProjectRenderResult, proposal: AIMuseProject): Promise<OutputReceipt> {
  if (result.destination !== path || !Number.isSafeInteger(result.durationSamples) || result.durationSamples < 1 || !Array.isArray(result.warnings) || result.warnings.some(message=>typeof message!=='string')) throw unavailable();
  const file=await open(path,constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0));
  try {
    const before=await file.stat({bigint:true});
    if(!before.isFile()||before.size<1n||before.size>BigInt(Number.MAX_SAFE_INTEGER))throw unavailable();
    const byteLength=Number(before.size),digest=createHash('sha256');
    for await(const chunk of fileChunks(file,byteLength))digest.update(chunk);
    const sha256=digest.digest('hex');
    const assertCurrent=()=>{try{if(!sameFile(before,fstatSync(file.fd,{bigint:true}))||!sameFile(before,statSync(path,{bigint:true})))throw unavailable();}catch{throw unavailable();}};
    assertCurrent();
    const layout=await inspectVerifiedWavStream(fileChunks(file,byteLength),{sha256,byteLength});assertCurrent();
    if(layout.format!==3||layout.bits!==32||layout.sampleRate!==proposal.settings.sampleRate||layout.channels<1||layout.channels>2||layout.frames!==result.durationSamples)throw unavailable();
    let closed=false;
    return {destination:path,sha256,byteLength,layout,assertCurrent,close:async()=>{if(!closed){closed=true;await file.close();}}};
  } catch(cause) { await file.close();throw cause; }
}
type Stage = ActiveVariantRenderEffects['diagnostics'][number]['stage'];
type Attempt = {
  jobId: string; source: PreparedActiveVariantRender; effects: ActiveVariantRenderEffects;
  stage: Stage; registrationAdmitted: boolean; executionStarted: boolean; output?: OutputReceipt;
};
export type ActiveVariantRenderManagerOptions = {
  root: string;
  projects: Pick<ProjectService,'prepareActiveVariantRender'|'registerActiveVariantRender'|'upsertJob'|'getJob'|'cancelJob'>;
  render(project: AIMuseProject,destination: string): Promise<ProjectRenderResult>;
};

/** Deliberate trusted-human jobs. It never installs a proposal graph or starts playback. */
export class ActiveVariantRenderManager {
  private stopping=false;
  private lifetime={};
  private admissions=new Set<Promise<ActiveVariantRenderResponse>>();
  private tasks=new Map<string,{task:Promise<void>;attempt:Attempt}>();
  private readonly root: string;
  constructor(private readonly options: ActiveVariantRenderManagerOptions) {this.root=resolve(options.root);}
  resume(): void {this.stopping=false;this.lifetime={};}
  render(value: unknown): Promise<ActiveVariantRenderResponse> {
    const owner=this.lifetime,promise=this.admit(value,owner);
    this.admissions.add(promise);void promise.finally(()=>this.admissions.delete(promise));
    return promise;
  }
  async stop(): Promise<void> {
    this.stopping=true;this.lifetime={};
    for(const id of this.tasks.keys())this.options.projects.cancelJob(id);
    while(this.admissions.size||this.tasks.size)await Promise.allSettled([...this.admissions,...[...this.tasks.values()].map(value=>value.task)]);
  }
  private async admit(value: unknown,owner: object): Promise<ActiveVariantRenderResponse> {
    const parsed=ActiveVariantRenderRequestSchema.safeParse(value);
    if(!parsed.success)return{ok:false,code:'invalid',message:'Choose a current active proposal comparison before requesting a render.'};
    if(this.stopping)return{ok:false,code:'unavailable',message:'Variant rendering is unavailable while the engine is stopping.'};
    const wanted=()=>!this.stopping&&this.lifetime===owner;
    let source:PreparedActiveVariantRender|undefined;
    try {
      source=await this.options.projects.prepareActiveVariantRender(parsed.data,wanted);
      if(!wanted())throw unavailable();source.assertCurrent();
      const jobId=createId('variant-render-job'),timestamp=nowIso();
      const effects:ActiveVariantRenderEffects={action:'render-active-variant',subject:clone(source.subject),output:'not-started',registration:'not-started',warnings:[],diagnostics:[]};
      this.options.projects.upsertJob({id:jobId,ownerActorId:HUMAN_ACTOR.id,projectId:source.ownerProjectId,kind:'render',status:'queued',progress:0,message:'Compared variant WAV render queued. Media registration requires the captured comparison to remain current.',createdAt:timestamp,updatedAt:timestamp,cancellable:true,result:clone(effects)});
      const attempt:Attempt={jobId,source,effects,stage:'preparation',registrationAdmitted:false,executionStarted:false};
      const task=this.execute(attempt);this.tasks.set(jobId,{task,attempt});void task.finally(()=>this.tasks.delete(jobId));
      return{ok:true,kind:'active-variant-render-job',jobId};
    } catch(cause) {
      await source?.dispose();
      if(cause instanceof ActiveVariantRenderConflict)return{ok:false,code:'conflict',message:'The project, active proposal or comparison changed. Compare again before rendering.'};
      return{ok:false,code:'unavailable',message:'The compared proposal inputs or render request were not confirmed. Check Jobs before deliberately starting again.'};
    }
  }
  private cancelled(attempt: Attempt): boolean {return this.options.projects.getJob(attempt.jobId)?.status==='cancelled';}
  private publish(attempt: Attempt,status: AsyncJob['status'],message: string,progress: number,cancellable: boolean,error=false): void {
    const current=this.options.projects.getJob(attempt.jobId);if(!current)return;
    const cancelled=current.status==='cancelled',effects=ActiveVariantRenderEffectsSchema.parse(attempt.effects);
    const next:AsyncJob={...current,status:cancelled?'cancelled':status,message:(cancelled?'Cancelled. ':'')+message,progress,updatedAt:nowIso(),cancellable:cancelled?false:cancellable,result:clone(effects)};
    if(error&&!cancelled)next.error={code:'active-variant-render-failed',message,retryable:false};else delete next.error;
    delete next.approval;this.options.projects.upsertJob(next);
  }
  private async execute(attempt: Attempt): Promise<void> {
    if(attempt.executionStarted)return;attempt.executionStarted=true;
    const {source,effects}=attempt;
    const cancelledBeforeRegistration=()=>{
      if(!this.cancelled(attempt))return false;
      if(effects.output==='completed-retained'||effects.output==='rendered-unverified')effects.registration='refused';
      effects.reason='Cancellation prevented Media registration. Any managed output is retained without automatic retry or cleanup.';
      this.publish(attempt,'cancelled',effects.reason,1,false);return true;
    };
    try {
      if(cancelledBeforeRegistration())return;source.assertCurrent();
      await mkdir(this.root,{recursive:true});if(cancelledBeforeRegistration())return;source.assertCurrent();
      const directory=await mkdtemp(join(this.root,attempt.jobId+'-'));
      if(cancelledBeforeRegistration())return;source.assertCurrent();
      const destination=join(directory,'variant.wav');
      attempt.stage='render';effects.output='may-be-partial';
      this.publish(attempt,'running','Rendering the captured full proposal mix. This does not start playback.',0.1,true);
      const rendered=await this.options.render(source.project,destination);
      effects.output='rendered-unverified';
      if(Array.isArray(rendered.warnings)&&rendered.warnings.every(message=>typeof message==='string'))effects.warnings=rendered.warnings.slice();
      if(cancelledBeforeRegistration())return;source.assertCurrent();
      attempt.stage='output-validation';
      attempt.output=await inspectOutput(destination,rendered,source.project);effects.output='completed-retained';
      if(attempt.output.layout.warnings)effects.warnings.push(...attempt.output.layout.warnings);
      if(cancelledBeforeRegistration())return;source.assertCurrent();attempt.output.assertCurrent();
      attempt.stage='registration';
      this.publish(attempt,'running','WAV render finished. Adding Media requires the same captured comparison and sources to remain current.',0.9,true);
      const registered=await this.options.projects.registerActiveVariantRender(source,attempt.output,{
        cancelled:()=>this.cancelled(attempt),
        admitted:()=>{attempt.registrationAdmitted=true;},
      });
      effects.registration=registered.status;
      if(registered.message)effects.reason=registered.message;
      if(registered.diagnostic)effects.diagnostics.push({stage:'registration',message:registered.diagnostic});
      if(registered.warnings)effects.warnings.push(...registered.warnings);
      if(registered.assetId)effects.assetId=registered.assetId;
      if(registered.resource)effects.resource=registered.resource;
      attempt.stage='settlement';
      if(registered.status==='committed'){
        // The owning Main's own asset.add revision is an intended effect, not stale input.
        attempt.output.assertCurrent();
        this.publish(attempt,'completed','The captured variant WAV was added to Media. Listening is a separate explicit Media action.',1,false);
      } else if(registered.status==='uncertain'){
        this.publish(attempt,'failed','The WAV remains, but Media registration was not confirmed. Check current Media and Jobs; no retry was attempted.',1,false,true);
      } else {
        this.publish(attempt,'failed','The WAV render finished but was not added to Media. Compare the current proposal before a new deliberate render.',1,false,true);
      }
    } catch(cause) {
      effects.diagnostics.push({stage:attempt.stage,message:cause instanceof Error?cause.message:String(cause)});
      if(effects.registration!=='committed'&&attempt.registrationAdmitted)effects.registration='uncertain';
      else if(effects.registration==='not-started'&&(effects.output==='completed-retained'||effects.output==='rendered-unverified'))effects.registration='refused';
      if(attempt.stage==='settlement'&&effects.registration==='committed')effects.output='rendered-unverified';
      effects.reason=cause instanceof ActiveVariantRenderConflict?'The project, proposal or source binding changed. The result was not silently recaptured or retried.':'The render or registration continuation was not confirmed. Current effects are recorded below; no retry or cleanup was attempted.';
      const message=effects.registration==='committed'?'Media was added, but final output verification was not confirmed.':effects.registration==='uncertain'?'The WAV may remain and Media registration is uncertain. Check current Media and Jobs.':'Variant rendering did not add a confirmed Media asset. Any managed output is retained.';
      this.publish(attempt,'failed',message,1,false,true);
    } finally {
      await Promise.allSettled([source.dispose(),...(attempt.output?[attempt.output.close()]:[])]);
    }
  }
}
