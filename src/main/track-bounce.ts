import { createHash } from 'node:crypto';
import { constants, fstatSync, statSync, type BigIntStats } from 'node:fs';
import { open, mkdir, mkdtemp, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  HUMAN_ACTOR, createId, nowIso, ticksToSamples, validateProjectIntegrity, TrackBounceSubjectSchema, TrackBounceOriginSchema,
  type AIMuseProject, type AsyncJob, type MediaAsset, type Track, type TrackBounceSubject, type TrackBounceOrigin, type TransportState,
} from '@aimuse/core';
import { TrackBounceRequestSchema, TrackBounceEffectsSchema, type TrackBounceRequest, type TrackBounceResponse, type TrackBounceCapture, type TrackBounceEffects } from '../common/track-bounce';
import { inspectVerifiedWavStream, type WavLayout } from './wav-inspection';
import { MAX_VERIFIED_WAV_FILE_BYTES, assertVerifiedWavPcmCapacity } from './wav-source-capacity';
import type { ProjectRenderResult } from './project-renderer';
import type { ProjectService } from './project-service';

export class TrackBounceConflict extends Error {}
export class TrackBounceUnavailable extends Error {}
const clone=<T,>(value:T):T=>structuredClone(value);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const conflict=()=>new TrackBounceConflict('The reviewed Main, source track or media binding changed. Review the current track again.');
const unavailable=(message='The bounce source or output is unavailable or invalid.')=>new TrackBounceUnavailable(message);
function freeze<T>(value:T):T {if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
function own<T extends {id:string}>(map:Record<string,T>,id:string):T|undefined{const value=Object.hasOwn(map,id)?map[id]:undefined;return value?.id===id?value:undefined;}
const incarnations=new WeakMap<AIMuseProject,string>();
export type TrackBounceHost={
  project(id:string):AIMuseProject|undefined;
  transport():TransportState;
  resolveAsset(project:AIMuseProject,asset:MediaAsset):string|undefined;
  queue<T>(projectId:string,work:()=>Promise<T>):Promise<T>;
};
function requireTransport(host:TrackBounceHost):void {
  if(!['stopped','paused'].includes(host.transport().status))throw unavailable('Stop or pause transport before bouncing. Recording or playback cannot continue during installation.');
}
function observe(request:TrackBounceRequest,host:TrackBounceHost){
  requireTransport(host);
  const raw=host.project(request.expectedProject.projectId),frame=request.expectedProject;
  if(!raw||raw.id!==frame.projectId||raw.createdAt!==frame.createdAt||raw.revision!==frame.revision||digest(JSON.stringify(raw))!==request.expectedMainSha256)throw conflict();
  const track=own(raw.tracks,request.expectedTrack.id);
  if(!track||!isDeepStrictEqual(track,request.expectedTrack))throw conflict();
  try{validateProjectIntegrity(raw);}catch(cause){throw unavailable('Main contains invalid or dangling ownership: '+(cause instanceof Error?cause.message:String(cause)).slice(0,700));}
  if(raw.settings.channelLayout!=='stereo')throw unavailable('Track bounce currently requires a stereo project.');
  if((track.kind!=='audio'&&track.kind!=='instrument')||track.parentId!==undefined||track.childTrackIds.length)throw unavailable('Choose a top-level audio or instrument track without children.');
  if(track.mute||track.armed||track.frozen||track.routing.monitor!=='off'||track.routing.midiOutputDeviceId!==undefined)throw unavailable('The source must be unmuted, unarmed, unfrozen, monitor off and without external MIDI output.');
  const tracks=Object.values(raw.tracks),masters=tracks.filter(item=>item.kind==='master');
  if(masters.length!==1||(track.routing.outputTrackId??masters[0].id)!==masters[0].id)throw unavailable('The source must route directly to the current unique master.');
  if(tracks.some(item=>item.solo))throw unavailable('Clear all track solos before bouncing.');
  if(tracks.some(item=>item.id!==track.id&&item.routing.outputTrackId===track.id))throw unavailable('Incoming track routes prevent this bounded track bounce.');
  if(Object.values(raw.sends).some(send=>send.sourceTrackId===track.id||send.destinationTrackId===track.id))throw unavailable('Remove sends involving the source before bouncing.');
  if(Object.values(raw.sidechains).some(route=>route.sourceTrackId===track.id||raw.devices[route.destinationDeviceId]?.trackId===track.id))throw unavailable('Sidechains involving the source or its devices prevent this bounce.');
  const clips=track.clipIds.map(id=>own(raw.clips,id));
  if(clips.some(clip=>!clip||clip.trackId!==track.id))throw unavailable('The complete source clip membership is unavailable.');
  if(Object.values(raw.takeLanes).some(lane=>lane.trackId===track.id)||Object.values(raw.compSegments).some(segment=>segment.trackId===track.id)||clips.some(clip=>clip?.takeLaneId!==undefined)||track.compPlaybackEnabled===true)throw unavailable('Source take lanes or comp relationships prevent this bounce.');
  if(!clips.some(clip=>clip&&!clip.muted&&clip.durationTicks>0))throw unavailable('The source needs at least one unmuted nonempty clip.');
  let contentEndTick=0;
  for(const clip of clips){
    if(!clip||!Number.isSafeInteger(clip.startTick)||clip.startTick<0||!Number.isSafeInteger(clip.durationTicks)||clip.durationTicks<1||!Number.isSafeInteger(clip.startTick+clip.durationTicks))throw unavailable('Source clip timing exceeds the safe tick range.');
    contentEndTick=Math.max(contentEndTick,clip.startTick+clip.durationTicks);
  }
  const endTick=contentEndTick+request.tailTicks;
  if(!Number.isSafeInteger(endTick)||endTick<1)throw unavailable('Content plus tail exceeds the safe tick range.');
  const frames=ticksToSamples(raw,endTick);
  if(!Number.isSafeInteger(frames)||frames<1||frames>raw.settings.sampleRate*1800)throw unavailable('Bounce duration must be nonempty and at most 30 minutes at the captured tempo.');
  try{assertVerifiedWavPcmCapacity({channels:2,frames});}catch(cause){throw unavailable((cause instanceof Error?cause.message:String(cause)).slice(0,1000));}
  if(frames>(MAX_VERIFIED_WAV_FILE_BYTES-44)/8)throw unavailable('The bounced WAV would exceed the existing 256 MiB per-source file limit. Reduce the range or explicit tail.');
  const source=track as Track&{kind:'audio'|'instrument'};
  const subject=TrackBounceSubjectSchema.parse({
    kind:'track-bounce',capturedAt:nowIso(),owner:{projectId:raw.id,name:raw.name,createdAt:raw.createdAt,revision:raw.revision},
    actor:{id:HUMAN_ACTOR.id,name:HUMAN_ACTOR.name,kind:'human'},
    source:{id:source.id,name:source.name,kind:source.kind,createdAt:source.createdAt,createdBy:source.createdBy,revision:source.revision},
    mainSha256:request.expectedMainSha256,tempoSha256:digest(JSON.stringify({order:raw.tempoOrder,events:raw.tempoEvents})),clipsSha256:digest(JSON.stringify(clips)),
    tap:'source-stem-after-inserts-and-fader-before-master',settings:clone(raw.settings),masterTrackId:masters[0].id,
    scope:{startTick:0,contentEndTick,tailTicks:request.tailTicks,endTick,frames},
  });
  let incarnation=incarnations.get(raw);if(!incarnation){incarnation=createId('bounce-owner');incarnations.set(raw,incarnation);}
  const capture:TrackBounceCapture={version:1,stateSha256:digest(JSON.stringify({incarnation,main:request.expectedMainSha256,track:request.expectedTrack,scope:subject.scope}))};
  if(request.action==='bounce'&&!isDeepStrictEqual(request.expectedCapture,capture))throw conflict();
  return{raw,track,subject,capture};
}
export async function reviewTrackBounce(value:unknown,host:TrackBounceHost):Promise<TrackBounceResponse>{
  const request=TrackBounceRequestSchema.parse(value);
  if(request.action!=='review')throw unavailable('Review the track before bouncing.');
  const first=observe(request,host);
  return host.queue(first.raw.id,async()=>{
    const current=observe(request,host);
    if(current.raw!==first.raw||current.track!==first.track||!isDeepStrictEqual(first.capture,current.capture))throw conflict();
    return{kind:'ready',capture:current.capture,subject:current.subject};
  });
}
function sameFile(left:BigIntStats,right:BigIntStats):boolean{
  return left.isFile()&&right.isFile()&&left.dev===right.dev&&left.ino===right.ino&&left.size===right.size&&left.mode===right.mode&&left.nlink===right.nlink&&left.mtimeNs===right.mtimeNs&&left.ctimeNs===right.ctimeNs;
}
async function* fileChunks(file:FileHandle,byteLength:number,check:()=>void):AsyncGenerator<Buffer>{
  const buffer=Buffer.alloc(64*1024);let position=0;
  while(true){check();const{bytesRead}=await file.read(buffer,0,buffer.length,position);check();if(!bytesRead)return;if(position>byteLength-bytesRead)throw unavailable();position+=bytesRead;yield buffer.subarray(0,bytesRead);}
}
type Pin={path:string;file:FileHandle;stat:BigIntStats;closed:boolean};
function checkPin(pin:Pin):void{
  try{if((!pin.closed&&!sameFile(pin.stat,fstatSync(pin.file.fd,{bigint:true})))||!sameFile(pin.stat,statSync(pin.path,{bigint:true})))throw unavailable('A captured media file changed or became unavailable.');}catch(cause){if(cause instanceof TrackBounceUnavailable)throw cause;throw unavailable('A captured media file changed or became unavailable.');}
}
async function pinVerifiedAsset(path:string,asset:Pick<MediaAsset,'sha256'|'byteLength'|'mimeType'|'sampleRate'|'channels'|'durationSamples'>,check:()=>void):Promise<{pin:Pin;layout?:WavLayout}>{
  check();
  if(!Number.isSafeInteger(asset.byteLength)||asset.byteLength<0||!/^[a-f0-9]{64}$/i.test(asset.sha256))throw unavailable();
  const wav=['audio/wav','audio/x-wav','audio/wave'].includes(asset.mimeType.toLowerCase());
  if(wav&&asset.byteLength>MAX_VERIFIED_WAV_FILE_BYTES)throw unavailable('WAV exceeds the existing 256 MiB per-source file limit.');
  const file=await open(path,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOCTTY??0));
  try{
    check();const stat=await file.stat({bigint:true});check();
    const pin={path,file,stat,closed:false};checkPin(pin);
    if(!stat.isFile()||stat.size!==BigInt(asset.byteLength))throw unavailable('Recorded media size does not match its file.');
    let layout:WavLayout|undefined;
    if(wav){
      layout=await inspectVerifiedWavStream(fileChunks(file,asset.byteLength,check),{sha256:asset.sha256,byteLength:asset.byteLength});check();
      assertVerifiedWavPcmCapacity(layout);
      if((asset.sampleRate!==undefined&&asset.sampleRate!==layout.sampleRate)||(asset.channels!==undefined&&asset.channels!==layout.channels)||(asset.durationSamples!==undefined&&asset.durationSamples!==layout.frames))throw unavailable('Recorded audio geometry does not match its WAV.');
    }else{
      const hash=createHash('sha256');let length=0;
      for await(const chunk of fileChunks(file,asset.byteLength,check)){length+=chunk.length;hash.update(chunk);}
      if(length!==asset.byteLength||hash.digest('hex')!==asset.sha256.toLowerCase())throw unavailable('Recorded media hash does not match its file.');
    }
    check();checkPin(pin);return{pin,layout};
  }catch(cause){await file.close();throw cause;}
}
async function closePins(pins:Pin[]):Promise<void>{await Promise.allSettled(pins.filter(pin=>!pin.closed).map(pin=>{pin.closed=true;return pin.file.close();}));}
function requiredMedia(project:AIMuseProject,source:Track):Set<string>{
  const ids=new Set<string>();
  const visit=(value:unknown)=>{
    if(Array.isArray(value)){for(const child of value)visit(child);return;}
    if(!value||typeof value!=='object')return;
    for(const[key,child]of Object.entries(value)){if((key==='assetId'||key==='stateAssetId')&&typeof child==='string')ids.add(child);else visit(child);}
  };
  for(const id of source.clipIds){const clip=project.clips[id];if(!clip.muted&&clip.kind==='audio')ids.add(clip.assetId);}
  for(const id of source.deviceIds){const device=project.devices[id];if(!device.bypassed){visit(device.soundfont);visit(device.sampler);visit(device.drumRack);if(device.stateAssetId!==undefined)ids.add(device.stateAssetId);}}
  return ids;
}
export type PreparedTrackBounce={
  readonly ownerProjectId:string;readonly project:AIMuseProject;readonly subject:TrackBounceSubject;
  assertCurrent():void;origin(layout:WavLayout):TrackBounceOrigin;dispose():Promise<void>;
};
export async function prepareTrackBounce(value:unknown,host:TrackBounceHost,wanted:()=>boolean=()=>true):Promise<PreparedTrackBounce>{
  const request=TrackBounceRequestSchema.parse(value);
  if(request.action!=='bounce')throw unavailable('Review the track before bouncing.');
  const first=observe(request,host),literal=JSON.stringify(first.raw),observed=clone(first.raw),pins:Pin[]=[];
  const sources:{id:string;asset:MediaAsset;value:MediaAsset;path:string}[]=[];let disposed=false;
  const assertCurrent=()=>{
    if(disposed||!wanted())throw unavailable('The bounce attempt is no longer active.');
    requireTransport(host);
    const raw=host.project(first.raw.id);
    if(raw!==first.raw||JSON.stringify(raw)!==literal||!isDeepStrictEqual(raw,observed)||own(first.raw.tracks,first.track.id)!==first.track)throw conflict();
    for(const source of sources)if(own(first.raw.assets,source.id)!==source.asset||!isDeepStrictEqual(source.asset,source.value)||host.resolveAsset(first.raw,source.asset)!==source.path)throw conflict();
    for(const pin of pins)checkPin(pin);
  };
  const dispose=async()=>{if(disposed)return;disposed=true;await closePins(pins);};
  try{return await host.queue(first.raw.id,async()=>{
    assertCurrent();const project=clone(first.raw);
    for(const id of requiredMedia(first.raw,first.track)){
      assertCurrent();const asset=own(first.raw.assets,id);if(!asset)throw unavailable('A required source asset is missing.');
      const path=host.resolveAsset(first.raw,asset);if(!path)throw unavailable('A required source asset has no current file binding.');
      sources.push({id,asset,value:clone(asset),path});
      const{pin}=await pinVerifiedAsset(path,asset,assertCurrent);pins.push(pin);assertCurrent();
      // Keep stat/path observations while bounding descriptors independently of the asset count.
      await closePins([pin]);assertCurrent();
      project.assets[id]={...project.assets[id],storage:'managed-cache',externalPath:path,relativePath:undefined};
    }
    assertCurrent();
    return{ownerProjectId:first.raw.id,project:freeze(project),subject:freeze(clone(first.subject)),assertCurrent,dispose,
      origin:layout=>TrackBounceOriginSchema.parse({version:1,subject:clone(first.subject),output:{sampleRate:layout.sampleRate,channels:layout.channels,frames:layout.frames,encoding:'float32-wav'},inputValidation:'recorded-identities-and-source-bindings'})};
  });}catch(cause){await dispose();if(cause instanceof TrackBounceConflict||cause instanceof TrackBounceUnavailable)throw cause;throw unavailable('Required source media could not be verified: '+(cause instanceof Error?cause.message:String(cause)).slice(0,700));}
}

/** Only newly restored bounced assets are read; ordinary history and other media are unchanged. */
export async function pinTrackBounceRedo(current:AIMuseProject,next:AIMuseProject,host:Pick<TrackBounceHost,'project'|'resolveAsset'>){
  const literal=JSON.stringify(current),observed=clone(current),pins:Pin[]=[];
  const bindings:{asset:MediaAsset;path:string}[]=[];
  const assertCurrent=()=>{
    if(host.project(current.id)!==current||JSON.stringify(current)!==literal||!isDeepStrictEqual(current,observed))throw conflict();
    for(const binding of bindings)if(host.resolveAsset(next,binding.asset)!==binding.path)throw conflict();
    for(const pin of pins)checkPin(pin);
  };
  try{
    for(const asset of Object.values(next.assets))if(asset.trackBounceOrigin&&!Object.hasOwn(current.assets,asset.id)){
      const path=host.resolveAsset(next,asset);if(!path)throw unavailable('The bounced WAV is unavailable for Redo. No render or substitution was attempted.');
      bindings.push({asset,path});
      const checked=await pinVerifiedAsset(path,asset,assertCurrent);pins.push(checked.pin);assertCurrent();
      if(!checked.layout||checked.layout.format!==3||checked.layout.bits!==32)throw unavailable('The stored bounce is not its recorded Float32 WAV.');
      await closePins([checked.pin]);assertCurrent();
    }
    return{assertCurrent,dispose:()=>closePins(pins)};
  }catch(cause){await closePins(pins);throw cause;}
}

export type TrackBounceOutput={destination:string;sha256:string;byteLength:number;layout:WavLayout;assertCurrent():void};
export type TrackBounceInstallation={status:'refused'|'failed'|'committed'|'uncertain';message?:string;diagnostic?:string;warnings?:string[];assetId?:string;trackId?:string;clipId?:string;resource?:string};
type OutputReceipt=TrackBounceOutput&{close():Promise<void>};
async function inspectOutput(path:string,result:ProjectRenderResult,source:PreparedTrackBounce):Promise<OutputReceipt>{
  if(result.destination!==path||result.durationSamples!==source.subject.scope.frames||!Array.isArray(result.warnings)||result.warnings.some(message=>typeof message!=='string'))throw unavailable('Render receipt does not match the captured bounce range.');
  const file=await open(path,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOCTTY??0));
  try{
    const stat=await file.stat({bigint:true}),pin={path,file,stat,closed:false};checkPin(pin);
    if(!stat.isFile()||stat.size<1n||stat.size>BigInt(MAX_VERIFIED_WAV_FILE_BYTES))throw unavailable('The bounce output is not a usable regular WAV source.');
    const byteLength=Number(stat.size),hash=createHash('sha256');
    for await(const chunk of fileChunks(file,byteLength,()=>checkPin(pin)))hash.update(chunk);
    const sha256=hash.digest('hex');checkPin(pin);
    const layout=await inspectVerifiedWavStream(fileChunks(file,byteLength,()=>checkPin(pin)),{sha256,byteLength});checkPin(pin);
    assertVerifiedWavPcmCapacity(layout);
    if(layout.format!==3||layout.bits!==32||layout.sampleRate!==source.subject.settings.sampleRate||layout.channels!==2||layout.frames!==source.subject.scope.frames)throw unavailable('The WAV geometry does not match the captured stereo bounce.');
    return{destination:path,sha256,byteLength,layout,assertCurrent:()=>checkPin(pin),close:()=>closePins([pin])};
  }catch(cause){await file.close();throw cause;}
}
type Stage=TrackBounceEffects['diagnostics'][number]['stage'];
type Attempt={jobId:string;source:PreparedTrackBounce;effects:TrackBounceEffects;stage:Stage;installationAdmitted:boolean;executionStarted:boolean;output?:OutputReceipt};
export type TrackBounceManagerOptions={
  root:string;
  projects:Pick<ProjectService,'reviewTrackBounce'|'prepareTrackBounce'|'installTrackBounce'|'upsertJob'|'getJob'|'cancelJob'>;
  render(project:AIMuseProject,destination:string,sourceTrackId:string,endTick:number):Promise<ProjectRenderResult>;
};
/** Trusted-human deliberate jobs; rendering never installs a temporary graph or starts playback. */
export class TrackBounceManager{
  private stopping=false;
  private lifetime={};
  private admissions=new Set<Promise<TrackBounceResponse>>();
  private tasks=new Map<string,{task:Promise<void>;attempt:Attempt}>();
  private readonly root:string;
  constructor(private readonly options:TrackBounceManagerOptions){this.root=resolve(options.root);}
  resume():void{this.stopping=false;this.lifetime={};}
  manage(value:unknown):Promise<TrackBounceResponse>{
    const owner=this.lifetime,promise=this.admit(value,owner);
    this.admissions.add(promise);void promise.finally(()=>this.admissions.delete(promise));return promise;
  }
  async stop():Promise<void>{
    this.stopping=true;this.lifetime={};
    for(const id of this.tasks.keys())this.options.projects.cancelJob(id);
    while(this.admissions.size||this.tasks.size)await Promise.allSettled([...this.admissions,...[...this.tasks.values()].map(value=>value.task)]);
  }
  private async admit(value:unknown,owner:object):Promise<TrackBounceResponse>{
    const parsed=TrackBounceRequestSchema.safeParse(value);
    if(!parsed.success)return{kind:'refused',code:'invalid',message:'Choose a current Main track and an explicit whole nonnegative tail length, then review before bouncing.'};
    if(this.stopping)return{kind:'refused',code:'unavailable',message:'Track bounce is unavailable while the engine is stopping.'};
    const wanted=()=>!this.stopping&&this.lifetime===owner;let source:PreparedTrackBounce|undefined;
    try{
      if(parsed.data.action==='review'){
        const reviewed=await this.options.projects.reviewTrackBounce(parsed.data);
        if(!wanted())throw unavailable('The engine stopped before review completed.');
        return reviewed;
      }
      source=await this.options.projects.prepareTrackBounce(parsed.data,wanted);if(!wanted())throw unavailable();source.assertCurrent();
      const jobId=createId('track-bounce-job'),timestamp=nowIso();
      const effects:TrackBounceEffects={action:'track-bounce',subject:clone(source.subject),output:'not-started',installation:'not-started',warnings:[],diagnostics:[]};
      this.options.projects.upsertJob({id:jobId,ownerActorId:HUMAN_ACTOR.id,projectId:source.ownerProjectId,kind:'render',status:'queued',progress:0,message:'Track bounce queued. The reviewed Main and sources must remain current until installation.',createdAt:timestamp,updatedAt:timestamp,cancellable:true,result:clone(effects)});
      const attempt:Attempt={jobId,source,effects,stage:'preparation',installationAdmitted:false,executionStarted:false};
      const task=this.execute(attempt);this.tasks.set(jobId,{task,attempt});void task.finally(()=>this.tasks.delete(jobId));
      return{kind:'job',jobId};
    }catch(cause){
      await source?.dispose();
      if(cause instanceof TrackBounceConflict)return{kind:'refused',code:'conflict',message:cause.message.slice(0,1000)};
      return{kind:'refused',code:'unavailable',message:cause instanceof TrackBounceUnavailable?cause.message.slice(0,1000):'The bounce inputs were not confirmed. Check Jobs before a new deliberate review and bounce.'};
    }
  }
  private cancelled(attempt:Attempt):boolean{return this.options.projects.getJob(attempt.jobId)?.status==='cancelled';}
  private publish(attempt:Attempt,status:AsyncJob['status'],message:string,progress:number,cancellable:boolean,error=false):void{
    const current=this.options.projects.getJob(attempt.jobId);if(!current)return;
    const cancelled=current.status==='cancelled',effects=TrackBounceEffectsSchema.parse(attempt.effects);
    const next:AsyncJob={...current,status:cancelled?'cancelled':status,message:(cancelled?'Cancelled. ':'')+message,progress,updatedAt:nowIso(),cancellable:cancelled?false:cancellable,result:clone(effects)};
    if(error&&!cancelled)next.error={code:'track-bounce-failed',message,retryable:false};else delete next.error;
    delete next.approval;this.options.projects.upsertJob(next);
  }
  private async execute(attempt:Attempt):Promise<void>{
    if(attempt.executionStarted)return;attempt.executionStarted=true;
    const{source,effects}=attempt;
    const cancelledBeforeInstallation=()=>{
      if(!this.cancelled(attempt))return false;
      effects.installation='refused';effects.reason='Cancellation prevented installation. Any managed output is retained without retry or cleanup.';
      this.publish(attempt,'cancelled',effects.reason,1,false);return true;
    };
    try{
      if(cancelledBeforeInstallation())return;source.assertCurrent();
      await mkdir(this.root,{recursive:true});if(cancelledBeforeInstallation())return;source.assertCurrent();
      const directory=await mkdtemp(join(this.root,attempt.jobId+'-'));
      if(cancelledBeforeInstallation())return;source.assertCurrent();
      const destination=join(directory,'bounce.wav');
      attempt.stage='render';effects.output='may-be-partial';
      this.publish(attempt,'running','Rendering the captured source stem from tick 0 through its explicit cutoff. Playback remains stopped or paused.',0.1,true);
      const rendered=await this.options.render(source.project,destination,source.subject.source.id,source.subject.scope.endTick);
      effects.output='rendered-unverified';
      if(Array.isArray(rendered.warnings)&&rendered.warnings.every(message=>typeof message==='string'))effects.warnings=rendered.warnings.slice();
      if(cancelledBeforeInstallation())return;source.assertCurrent();attempt.stage='output-validation';
      attempt.output=await inspectOutput(destination,rendered,source);effects.output='completed-retained';
      if(attempt.output.layout.warnings)effects.warnings.push(...attempt.output.layout.warnings);
      if(cancelledBeforeInstallation())return;source.assertCurrent();attempt.output.assertCurrent();attempt.stage='installation';
      this.publish(attempt,'running','WAV complete. Installing one neutral audio track and muting the source requires the same reviewed Main and media.',0.9,true);
      const installed=await this.options.projects.installTrackBounce(source,attempt.output,{cancelled:()=>this.cancelled(attempt),admitted:()=>{attempt.installationAdmitted=true;}});
      effects.installation=installed.status;
      if(installed.message)effects.reason=installed.message;
      if(installed.diagnostic)effects.diagnostics.push({stage:'installation',message:installed.diagnostic});
      if(installed.warnings)effects.warnings.push(...installed.warnings);
      if(installed.assetId)effects.assetId=installed.assetId;if(installed.trackId)effects.trackId=installed.trackId;if(installed.clipId)effects.clipId=installed.clipId;if(installed.resource)effects.resource=installed.resource;
      attempt.stage='settlement';
      if(installed.status==='committed'){
        attempt.output.assertCurrent();
        this.publish(attempt,'completed','Bounce installed as a new audio track; original muted and still editable. One Undo reverses installation. No playback was started.',1,false);
      }else if(installed.status==='uncertain'){
        this.publish(attempt,'failed','The WAV remains, but installation was not confirmed. Check Main and Jobs; no retry or compensation was attempted.',1,false,true);
      }else{
        this.publish(attempt,'failed','The WAV finished but no bounce installation was confirmed. Review the current track before another deliberate attempt.',1,false,true);
      }
    }catch(cause){
      effects.diagnostics.push({stage:attempt.stage,message:cause instanceof Error?cause.message:String(cause)});
      if(effects.installation!=='committed'&&attempt.installationAdmitted)effects.installation='uncertain';
      else if(effects.installation==='not-started')effects.installation='refused';
      if(attempt.stage==='settlement'&&effects.installation==='committed')effects.output='rendered-unverified';
      effects.reason=cause instanceof TrackBounceConflict?'The reviewed Main or source binding changed. The attempt was not recaptured or retried.':'The render or installation continuation was not confirmed. Actual effects are recorded; no retry, compensation or cleanup was attempted.';
      const message=effects.installation==='committed'?'Bounce installed, but final output verification was not confirmed.':effects.installation==='uncertain'?'The WAV may remain and installation is uncertain. Check Main and Jobs.':'No installed bounce was confirmed. Any managed output is retained.';
      this.publish(attempt,'failed',message,1,false,true);
    }finally{await Promise.allSettled([source.dispose(),...(attempt.output?[attempt.output.close()]:[])]);}
  }
}
