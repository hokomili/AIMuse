import { isFixtureChild } from '../fixtures/owned-source-root';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@aimuse/core';
import type { AIMuseProject, MediaAsset, ProjectOperation, ProjectTransaction, AudioClip, ActiveVariantRenderOrigin, AsyncJob } from '@aimuse/core';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, lstat, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { ProjectService } from '../../src/main/project-service';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav, decodeWav } from '../../src/main/wav';
import { renderProjectToWav } from '../../src/main/project-renderer';
import type { ActiveVariantRenderRequest, ActiveVariantRenderEffects } from '../../src/common/active-variant-render';
import type { ActiveVariantRenderManager, PreparedActiveVariantRender } from '../../src/main/active-variant-render';
type Feature = typeof import('../../src/main/active-variant-render');
type Common = typeof import('../../src/common/active-variant-render');
type OriginModule = typeof import('../../packages/core/src/variant-render-origin');
const featureModules = import.meta.glob<Feature>('../../src/main/active-variant-render.ts', { eager: true });
const commonModules = import.meta.glob<Common>('../../src/common/active-variant-render.ts', { eager: true });
const originModules = import.meta.glob<OriginModule>('../../packages/core/src/variant-render-origin.ts', { eager: true });
const feature = () => { const value=Object.values(featureModules)[0];if(!value)throw new Error('Active variant render producer is absent.');return value; };
const common = () => { const value=Object.values(commonModules)[0];if(!value)throw new Error('Active variant render Common schema is absent.');return value; };
const originModule = () => { const value=Object.values(originModules)[0];if(!value)throw new Error('Durable variant origin is absent.');return value; };
const io = vi.hoisted(()=>({
  snapshots:[]as string[], beforeSnapshot:undefined as undefined|((path:string)=>Promise<void>), afterSnapshot:undefined as undefined|((path:string)=>Promise<void>),
  beforeWav:undefined as undefined|((expected:{sha256:string;byteLength:number})=>Promise<void>),
}));
vi.mock('../../src/main/read-project-snapshot',async importOriginal=>{
  const actual=await importOriginal<typeof import('../../src/main/read-project-snapshot')>();
  return{...actual,readProjectSnapshot:async(...args:Parameters<typeof actual.readProjectSnapshot>)=>{io.snapshots.push(args[0]);await io.beforeSnapshot?.(args[0]);const value=await actual.readProjectSnapshot(...args);await io.afterSnapshot?.(args[0]);return value;}};
});
vi.mock('../../src/main/wav-inspection',async importOriginal=>{
  const actual=await importOriginal<typeof import('../../src/main/wav-inspection')>();
  return{...actual,inspectVerifiedWavStream:async(...args:Parameters<typeof actual.inspectVerifiedWavStream>)=>{await io.beforeWav?.(args[1]);return actual.inspectVerifiedWavStream(...args);}};
});
const {createId,createProject,entityBase,HUMAN_ACTOR,nowIso,migrateProject,applyProjectTransaction}=core;
const clone=<T,>(value:T):T=>structuredClone(value);
const hash=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const meta=async(path:string)=>{const bytes=await readFile(path);return{path,bytes:bytes.length,sha256:hash(bytes)};};
type Internals={
  projects:Map<string,AIMuseProject>;branches:Map<string,{base:AIMuseProject;current:AIMuseProject;snapshotBinding:string;operationIds:Map<string,number>}>;
  operationIds:Map<string,Map<string,number>>;histories:Map<string,unknown>;
  mutateProject<T>(id:string,work:()=>Promise<T>):Promise<T>;publish():void;
};
type ManagerInternals={tasks:Map<string,{task:Promise<void>}>};
type Gate={entered:Promise<void>;enter():void;wait:Promise<void>;release():void};
type RenderCall={path:string;project:AIMuseProject;frozen:boolean;settingsFrozen:boolean;phase:string};
type OutputMode='normal'|'throw-before'|'throw-after'|'wrong-destination'|'wrong-duration'|'wrong-rate'|'wrong-format'|'truncated'|'mutate-project'|'actual';
let states:string,counter=0;
const caseIndex:{title:string;subjects:{path:string;bytes:number;sha256:string}}[]=[];
let root:string,title:string,service:ProjectService,audio:AudioEngineController,journal:RecoveryJournal,trace:TransactionTraceStore,projectId:string,manager:ActiveVariantRenderManager|undefined;
let known:Set<string>,nonregular:Set<string>,pending:Promise<unknown>[],releases:(()=>void)[],calls:RenderCall[],inputs:unknown[],outcomes:unknown[],changes:unknown[],live:boolean,mode:OutputMode;
let renderGate:Gate|undefined,writtenGate:Gate|undefined,outputInspectionGate:Gate|undefined,beforeMark:Record<string,number>,markedMain:AIMuseProject|undefined;
let registrationGate:{stage:'prepare'|'journal'|'trace'|'commit';gate:Gate}|undefined,outputWarnings:string[],sourceAssetId:string|undefined,variantId:string|undefined;
const inside=()=>service as unknown as Internals;
const current=()=>service.getProject(projectId);
const raw=()=>inside().projects.get(projectId)!;
const track=<T,>(promise:Promise<T>)=>{pending.push(promise);return promise;};
const transaction=(operations:ProjectOperation[],id=projectId):ProjectTransaction=>({id:createId('tx'),clientOperationId:createId('op'),projectId:id,actor:HUMAN_ACTOR,label:'Active variant render fixture',createdAt:nowIso(),checkpointPolicy:'none',operations});
function gate():Gate{let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;}),wait=new Promise<void>(resolve=>{release=resolve;});releases.push(release);return{entered,enter,wait,release};}
async function until(predicate:()=>boolean,message='Fixture continuation did not settle.'){
  const deadline=Date.now()+2500;while(!predicate()){if(Date.now()>deadline)throw new Error(message);await new Promise<void>(resolve=>setTimeout(resolve,2));}
}
const count=()=>({
  start:vi.mocked(audio.start).mock.calls.length,prepare:vi.mocked(audio.prepareProject).mock.calls.length,commit:vi.mocked(audio.commitPreparedProject).mock.calls.length,
  abort:vi.mocked(audio.abortPreparedProject).mock.calls.length,sync:vi.mocked(audio.synchronizeProject).mock.calls.length,clear:vi.mocked(audio.clearProject).mock.calls.length,
  append:vi.mocked(journal.appendTransaction).mock.calls.length,compact:vi.mocked(journal.compact).mock.calls.length,remove:vi.mocked(journal.remove).mock.calls.length,trace:vi.mocked(trace.append).mock.calls.length,
});
const target=(project?:AIMuseProject)=>Boolean(project&&Object.values(project.assets).some(asset=>asset.renderOrigin));
async function stage(name:'prepare'|'journal'|'trace'|'commit',isTarget:boolean){if(isTarget&&registrationGate?.stage===name){registrationGate.gate.enter();await registrationGate.gate.wait;}}
async function snapshots(){for(const project of service.getProjects())for(const asset of Object.values(project.assets))if(asset.kind==='checkpoint'){const path=service.getAssetSource(project.id,asset.id);if(path){expect(isFixtureChild(root, path)).toBe(true);known.add(path);}}}
function writable(){
  const before=raw(),next=clone(before);expect(next).toEqual(before);expect(JSON.stringify(next)).toBe(JSON.stringify(before));inside().projects.set(projectId,next);
  for(const cached of inside().branches.values()){cached.base=clone(cached.base);cached.current=clone(cached.current);}
  changes.push({kind:'Fixture-only equal writable owner/cache copies before comparison capture; production freeze unchanged.'});
  return next;
}
async function snapshotEdit(role:'base'|'variant',edit:(project:AIMuseProject)=>void){
  const main=clone(current()!),record=main.variants[variantId!],id=role==='base'?main.checkpoints[record.baseCheckpointId].snapshotAssetId:record.snapshotAssetId!,path=service.getAssetSource(projectId,id)!;
  const bytes=await readFile(path),backup=join(root,'before-'+role+'-'+changes.length+'.json');await writeFile(backup,bytes,{flag:'wx'});known.add(backup);
  const project=JSON.parse(bytes.toString())as AIMuseProject;edit(project);migrateProject(clone(project));
  const next=Buffer.from(JSON.stringify(project)+'\n');await writeFile(path,next);main.assets[id].sha256=hash(next);main.assets[id].byteLength=next.length;if(role==='variant')main.variants[variantId!].projectRevision=project.revision;
  inside().projects.set(projectId,main);inside().branches.delete(variantId!);changes.push({kind:'Owned recorded snapshot fixture substitution',role,path,before:hash(bytes),after:hash(next)});
}
const projectFrame=(project:AIMuseProject)=>({projectId:project.id,createdAt:project.createdAt,revision:project.revision});
function activeFrame(project:AIMuseProject,id:string){
  const value=project.variants[id];return{variantId:id,createdAt:value.createdAt,revision:value.revision,status:'active'as const,baseCheckpointId:value.baseCheckpointId,snapshotAssetId:value.snapshotAssetId,projectRevision:value.projectRevision};
}
async function packet(id=variantId!):Promise<ActiveVariantRenderRequest>{
  const project=current()!,record=project.variants[id],response=await service.manageHumanVariants({action:'compare',expectedProject:projectFrame(project),expectedVariant:activeFrame(project,id)});
  expect(response.kind).toBe('comparison');if(response.kind!=='comparison')throw new Error('Fixture active comparison unavailable.');
  return{expectedProject:projectFrame(project),expectedVariant:clone(record)as ActiveVariantRenderRequest['expectedVariant'],expectedComparison:clone(response.comparison.comparisonCapture)};
}
async function fakeRender(project:AIMuseProject,path:string){
  if(!live)throw new Error('Fixture dispatch retired.');
  known.add(path);const call={path,project:clone(project),frozen:Object.isFrozen(project),settingsFrozen:Object.isFrozen(project.settings),phase:'entered'};calls.push(call);
  if(renderGate){renderGate.enter();await renderGate.wait;}
  if(mode==='throw-before')throw new Error('PRIVATE controlled renderer failed before output.');
  if(mode==='mutate-project'){project.name='Renderer attempted mutation';throw new Error('Unreachable mutable input.');}
  let result;
  if(mode==='actual')result=await renderProjectToWav({project,destination:path});
  else{
    let bytes=encodeFloat32Wav([new Float32Array(16).fill(0.125),new Float32Array(16).fill(-0.25)],mode==='wrong-rate'?48000:project.settings.sampleRate);
    if(mode==='wrong-format'){bytes=Buffer.from(bytes);bytes.writeUInt16LE(1,20);}
    if(mode==='truncated')bytes=bytes.subarray(0,20);
    await writeFile(path,bytes,{flag:'wx'});
    result={destination:mode==='wrong-destination'?path+'.PRIVATE-other':path,durationSamples:mode==='wrong-duration'?17:16,warnings:outputWarnings.slice()};
  }
  call.phase='written';
  if(writtenGate){writtenGate.enter();await writtenGate.wait;}
  if(mode==='throw-after')throw new Error('PRIVATE controlled renderer acknowledgement failed after writing output.');
  if(outputInspectionGate){const control=outputInspectionGate;let once=false;io.beforeWav=async()=>{if(!once){once=true;control.enter();await control.wait;}};}
  call.phase='returned';return result;
}
function makeManager(){
  if(!manager)manager=new(feature().ActiveVariantRenderManager)({root:join(root,'managed','variant-renders'),projects:service,render:fakeRender});
  return manager;
}
function render(request:unknown){inputs.push(clone(request));return track(makeManager().render(request).then(value=>{outcomes.push(clone(value));return value;}));}
function effects(jobId:string):ActiveVariantRenderEffects{return common().ActiveVariantRenderEffectsSchema.parse(service.getJob(jobId)!.result);}
async function settle(jobId:string){await until(()=>!(manager as unknown as ManagerInternals).tasks.has(jobId));const job=service.getJob(jobId);if(!job)throw new Error('Fixture job disappeared.');return job;}
async function admitted(request:unknown){const response=await render(request);expect(response.ok).toBe(true);if(!response.ok)throw new Error(response.message);return response.jobId;}
async function succeeded(request:unknown){const id=await admitted(request),job=await settle(id);expect(job.status).toBe('completed');expect(effects(id).registration).toBe('committed');return{id,job,asset:current()!.assets[effects(id).assetId!]};}
function mark(){beforeMark=count();markedMain=clone(current()!);io.snapshots=[];}
function noRegistration(){expect(Object.values(current()?.assets??{}).filter(asset=>asset.renderOrigin)).toHaveLength(0);}
function noTargetGraph(){
  expect(vi.mocked(audio.prepareProject).mock.calls.filter(([project])=>target(project))).toHaveLength(0);
  expect(vi.mocked(audio.commitPreparedProject).mock.calls.filter(([project])=>target(project))).toHaveLength(0);
}
async function ready(options:{reference?:'recorded'|'same'|'omitted'|'undefined';simple?:boolean}={}){
  await service.create({kind:'song',name:'Owning Main <literal> &🙂',sampleRate:96000});projectId=service.getActiveProjectId()!;
  const path=join(root,'source.wav'),samples=new Float32Array(11025).fill(0.25),bytes=encodeFloat32Wav([samples],44100);await writeFile(path,bytes,{flag:'wx'});known.add(path);
  const asset:MediaAsset={...entityBase('asset',HUMAN_ACTOR),kind:'audio',name:'Recorded source <literal>.wav',mimeType:'audio/wav',sha256:hash(bytes),byteLength:bytes.length,storage:'managed-cache',externalPath:path,sampleRate:44100,channels:1,durationSamples:samples.length,source:'import'};
  expect(await service.apply(transaction([{kind:'asset.add',asset}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});service.registerAssetSource(asset.id,path);sourceAssetId=asset.id;
  variantId=(await service.createBranch(projectId,'Proposal label é <literal> &🙂')).variantId;
  expect(await service.applyBranch(variantId,transaction([{kind:'project.rename',name:'Proposal snapshot name'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
  if(!options.simple)await snapshotEdit('variant',project=>{
    project.name='Captured proposal é <literal> &🙂';project.revision=83;project.updatedAt='2021-02-03T04:05:06.000Z';project.settings.sampleRate=44100;
    project.tempoEvents[project.tempoOrder[0]].bpm=60;
    const master=Object.values(project.tracks).find(track=>track.kind==='master')!;master.gainDb=-6.020599913279624;
    const trackId='captured-audio-track',clipId='captured-audio-clip';
    project.tracks[trackId]={...clone(master),id:trackId,kind:'audio',name:'Captured audio <literal>',clipIds:[clipId],deviceIds:[],automationLaneIds:[],childTrackIds:[],parentId:undefined,gainDb:0,routing:{...master.routing,outputTrackId:master.id}};
    project.trackOrder.push(trackId);
    const clip:AudioClip={...entityBase('clip',HUMAN_ACTOR),id:clipId,kind:'audio',name:'Captured clip',trackId,color:'#123456',startTick:0,durationTicks:480,muted:false,gainDb:0,fadeIn:{durationTicks:0,curve:'linear'},fadeOut:{durationTicks:0,curve:'linear'},loopEnabled:false,assetId:asset.id,sourceStartSample:0,sourceDurationSamples:samples.length,transposeSemitones:0,stretchMode:'repitch',reverse:false,warpMarkers:[]};
    project.clips[clip.id]=clip;
  });
  if(options.reference&&options.reference!=='recorded'){
    const next=clone(current()!),record=next.variants[variantId];
    if(options.reference==='same')record.snapshotAssetId=next.checkpoints[record.baseCheckpointId].snapshotAssetId;
    else if(options.reference==='undefined')record.snapshotAssetId=undefined;else delete record.snapshotAssetId;
    inside().projects.set(projectId,next);inside().branches.delete(variantId);
    changes.push({kind:'Explicit optional-reference fixture',reference:options.reference,own:Object.hasOwn(record,'snapshotAssetId')});
  }
  await snapshots();writable();const request=await packet();mark();return request;
}
function originExample(project=createProject('song','Origin owner')):ActiveVariantRenderOrigin{
  return{version:1,subject:{kind:'active-variant-render',capturedAt:nowIso(),owner:{projectId:project.id,name:project.name,createdAt:project.createdAt,revision:project.revision},
    actor:{id:HUMAN_ACTOR.id,name:HUMAN_ACTOR.name,kind:'human'},variant:{id:'origin-variant',name:'Recorded label',createdAt:project.createdAt,revision:3,status:'active'},
    snapshot:{assetId:'origin-snapshot',sha256:'1'.repeat(64),byteLength:500,source:'recorded-variant',baseCheckpointId:'origin-checkpoint'},
    proposal:{projectId:project.id,name:'Recorded proposal',createdAt:project.createdAt,updatedAt:project.updatedAt,revision:83},settings:clone(project.settings)},
    scope:{kind:'complete-proposal-mix',startTick:0,requestedEnd:'renderer-default',renderedEndTick:1},output:{sampleRate:project.settings.sampleRate,channels:2,frames:16,encoding:'float32-wav'},inputValidation:'recorded-identities-and-source-bindings'};
}
function originAsset(project:AIMuseProject):MediaAsset{
  return{...entityBase('asset',HUMAN_ACTOR),kind:'audition',name:'Origin.wav',mimeType:'audio/wav',sha256:'2'.repeat(64),byteLength:172,storage:'managed-cache',externalPath:join(root,'descriptive-only.wav'),sampleRate:project.settings.sampleRate,channels:2,durationSamples:16,source:'render',renderOrigin:originExample(project)};
}
beforeAll(async()=>{states=process.env.AIMUSE_ACTIVE_VARIANT_RENDER_EVIDENCE_DIR??await mkdtemp(join(tmpdir(),'aimuse-active-variant-render-'));await mkdir(states,{recursive:true});});
afterAll(async()=>{await writeFile(join(states,'case-index.json'),JSON.stringify({cases:caseIndex},null,2)+'\n',{flag:'wx'});});
beforeEach(async context=>{
  title=context.task.name;root=join(states,'case-'+(++counter));await mkdir(root);known=new Set();nonregular=new Set();pending=[];releases=[];calls=[];inputs=[];outcomes=[];changes=[];live=true;mode='normal';
  manager=undefined;renderGate=undefined;writtenGate=undefined;outputInspectionGate=undefined;registrationGate=undefined;beforeMark={};markedMain=undefined;sourceAssetId=undefined;variantId=undefined;outputWarnings=[];
  io.snapshots=[];io.beforeSnapshot=undefined;io.afterSnapshot=undefined;io.beforeWav=undefined;
  audio=new AudioEngineController();vi.spyOn(audio,'start').mockRejectedValue(new Error('Native startup is outside this isolated Source fixture.'));
  vi.spyOn(audio,'prepareProject').mockImplementation(async project=>{await stage('prepare',target(project));return{graphRevision:project.revision};});
  vi.spyOn(audio,'commitPreparedProject').mockImplementation(async project=>{await stage('commit',target(project));return{graphRevision:project?.revision??0};});
  vi.spyOn(audio,'abortPreparedProject').mockResolvedValue();vi.spyOn(audio,'synchronizeProject').mockImplementation(async project=>({graphRevision:project.revision}));vi.spyOn(audio,'clearProject').mockResolvedValue();
  journal=new RecoveryJournal(join(root,'recovery'));vi.spyOn(journal,'recover').mockResolvedValue([]);vi.spyOn(journal,'appendTransaction').mockImplementation(async(_id,tx)=>{await stage('journal',tx.operations.some(op=>op.kind==='asset.add'&&Boolean(op.asset.renderOrigin)));});
  vi.spyOn(journal,'appendSnapshot').mockResolvedValue();vi.spyOn(journal,'compact').mockResolvedValue();vi.spyOn(journal,'remove').mockResolvedValue();
  trace=new TransactionTraceStore(join(root,'trace'));vi.spyOn(trace,'append').mockImplementation(async entry=>{await stage('trace',Boolean(entry.transaction?.operations.some(op=>op.kind==='asset.add'&&Boolean(op.asset.renderOrigin))));});
  service=new ProjectService({appVersion:'source-fixture',checkpointRoot:join(root,'checkpoints'),journal,trace,audio});await service.initialize();projectId=service.getActiveProjectId()!;
});
afterEach(async()=>{
  live=false;io.beforeSnapshot=undefined;io.afterSnapshot=undefined;io.beforeWav=undefined;const stopping=manager?.stop();for(const release of releases)release();await Promise.allSettled([...pending,...(stopping?[stopping]:[])]);
  await snapshots();const subjects:{path:string;bytes:number;sha256:string}[]=[],absent:string[]=[],special:unknown[]=[];
  for(const path of known){try{subjects.push(await meta(path));}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;absent.push(path);}}
  for(const path of nonregular){const stat=await lstat(path);expect(stat.isFIFO()).toBe(true);special.push({path,kind:'fifo',mode:stat.mode,dev:String(stat.dev),ino:String(stat.ino),size:stat.size});}
  const documents={
    'input.json':{title,root,inputs,changes,qualification:'Actual ProjectService/canonical recorded snapshots and new producer. Controlled render/open-inspection/journal/trace/graph adapters are labelled; actual small offline renderer case is separate. No real profile/native/audio start/MCP constructor/IPC/formal/consumer/provider/build/package/publication. Owned FIFO is a filesystem regular-file refusal fixture, never opened for evidence hashing.'},
    'result.json':{outcomes,calls,jobs:service.snapshot().jobs,currentMain:current(),beforeMain:markedMain,snapshotReads:io.snapshots,branchKeys:[...inside().branches.keys()],operationKeys:[...inside().operationIds]},
    'effects.json':{before:beforeMark,after:count(),graphPrepareSubjects:vi.mocked(audio.prepareProject).mock.calls.map(([p])=>({id:p.id,name:p.name,revision:p.revision,sampleRate:p.settings.sampleRate,hasRenderOrigin:target(p)})),noNativeStart:vi.mocked(audio.start).mock.calls.length===0,profileFilePaths:[...known],nonregularPaths:[...nonregular]},
  };
  for(const[name,value]of Object.entries(documents)){const path=join(root,name);await writeFile(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'});subjects.push(await meta(path));}
  const manifest=join(root,'subjects.json');await writeFile(manifest,JSON.stringify({title,subjects,absent,nonregular:special},null,2)+'\n',{flag:'wx'});caseIndex.push({title,subjects:await meta(manifest)});
  expect(audio.start).not.toHaveBeenCalled();vi.restoreAllMocks();
});


describe('compared active variant render to Media',()=>{
  it('[672 baseline] exposes durable bounded origin in Core',()=>{expect((core as unknown as Record<string,unknown>).ActiveVariantRenderOriginSchema).toBeTypeOf('object');});
  it('[672 baseline] exposes service-owned scoped render capture',()=>{expect((service as unknown as Record<string,unknown>).prepareActiveVariantRender).toBeTypeOf('function');});
  it('[672 baseline] exposes the distinct trusted render producer',()=>{expect(Object.values(featureModules)[0]?.ActiveVariantRenderManager).toBeTypeOf('function');});

  it('keeps old assets unchanged and round-trips durable origin through canonical project JSON',async()=>{
    const project=createProject('song','Stored owner'),asset=originAsset(project),before=clone(project);
    const result=applyProjectTransaction(project,transaction([{kind:'asset.add',asset}],project.id),{authenticatedActor:HUMAN_ACTOR});
    expect(project).toEqual(before);expect(result.project.assets[asset.id].renderOrigin).toEqual(asset.renderOrigin);
    const serialized=JSON.stringify(result.project),path=join(root,'roundtrip-project.json');await writeFile(path,serialized,{flag:'wx'});known.add(path);
    const restored=migrateProject(JSON.parse(await readFile(path,'utf8')));expect(restored.assets[asset.id].renderOrigin).toEqual(asset.renderOrigin);
    const old=clone(asset);delete old.renderOrigin;const legacy=clone(project);legacy.assets[old.id]=old;expect(migrateProject(legacy).assets[old.id]).not.toHaveProperty('renderOrigin');
  });
  it('preserves historical origin after stored owner metadata and storage representation change',()=>{
    const project=createProject('song','Stored owner'),asset=originAsset(project),original=clone(asset.renderOrigin);
    asset.storage='embedded';asset.relativePath='assets/'+asset.sha256;delete asset.externalPath;project.assets[asset.id]=asset;project.name='Later stored name';project.revision=37;
    const restored=migrateProject(JSON.parse(JSON.stringify(project)));expect(restored.assets[asset.id].renderOrigin).toEqual(original);expect(originModule().validActiveVariantRenderOrigin(restored.assets[asset.id])).toBe(true);
  });
  for(const field of ['projectId','createdAt','revision','name']as const)it('refuses a new origin asset when captured owner '+field+' changed',()=>{
    const project=createProject('song','Current owner'),asset=originAsset(project),subject=asset.renderOrigin!.subject;
    if(field==='projectId'){subject.owner.projectId='other-owner';subject.proposal.projectId='other-owner';}
    else if(field==='createdAt'){subject.owner.createdAt='2020-01-01T00:00:00.000Z';subject.proposal.createdAt=subject.owner.createdAt;}
    else if(field==='revision')subject.owner.revision++;else subject.owner.name='Other owner';
    expect(originModule().ActiveVariantRenderOriginSchema.safeParse(asset.renderOrigin).success).toBe(true);
    expect(()=>applyProjectTransaction(project,transaction([{kind:'asset.add',asset}],project.id),{authenticatedActor:HUMAN_ACTOR})).toThrow(/captured render owner/i);expect(project.assets).toEqual({});
  });
  for(const fault of ['version','extra','capability','actor','rate','unsafe revision','long name','creation']as const)it('strict descriptive origin rejects '+fault,()=>{
    const value=originExample();
    if(fault==='version')(value as unknown as{version:number}).version=2;
    else if(fault==='extra')Object.assign(value,{arbitrary:{request:'not allowed'}});
    else if(fault==='capability')Object.assign(value,{comparisonCapture:{stateSha256:'f'.repeat(64)},sessionToken:'PRIVATE'});
    else if(fault==='actor')(value.subject.actor as unknown as{kind:string}).kind='agent';
    else if(fault==='rate')value.output.sampleRate=96000;
    else if(fault==='unsafe revision')value.subject.owner.revision=Number.MAX_SAFE_INTEGER+1;
    else if(fault==='long name')value.subject.variant.name='x'.repeat(501);
    else value.subject.proposal.createdAt='2020-01-01T00:00:00.000Z';
    expect(originModule().ActiveVariantRenderOriginSchema.safeParse(value).success).toBe(false);
  });
  for(const reference of ['recorded','same','omitted','undefined']as const)it('registers the full '+reference+' active proposal with distinct captured origin and one Main asset edit',async()=>{
    const request=await ready({reference}),before=clone(current()!),cache=inside().branches.get(variantId!)!,operations=new Map(cache.operationIds),cacheKeys=[...inside().branches.keys()];
    const{asset,id}=await succeeded(request),after=current()!,origin=asset.renderOrigin!;
    expect(asset.kind).toBe('audition');expect(asset.source).toBe('render');expect(origin.subject.owner).toEqual({projectId:before.id,name:before.name,createdAt:before.createdAt,revision:before.revision});
    expect(origin.subject.variant).toMatchObject({id:variantId,name:before.variants[variantId!].name,status:'active',revision:before.variants[variantId!].revision});
    expect(origin.subject.snapshot.source).toBe(reference==='omitted'||reference==='undefined'?'base-fallback':'recorded-variant');
    if(reference==='recorded'){expect(origin.subject.proposal.name).toBe('Captured proposal é <literal> &🙂');expect(origin.subject.proposal.revision).toBe(83);expect(origin.subject.settings.sampleRate).toBe(44100);}
    else expect(origin.subject.proposal.name).toBe(before.name);
    expect(origin.scope).toMatchObject({kind:'complete-proposal-mix',startTick:0,requestedEnd:'renderer-default'});
    expect(JSON.stringify(origin)).not.toMatch(/ownerIncarnation|comparisonCapture|stateSha256|sessionToken/);
    expect(after.revision).toBe(before.revision+1);expect(Object.keys(after.assets)).toHaveLength(Object.keys(before.assets).length+1);
    for(const key of ['name','settings','tracks','trackOrder','clips','devices','variants','checkpoints','provenance','takeLanes','compSegments','sends','sidechains','automationLanes']as const)expect(after[key]).toEqual(before[key]);
    expect(inside().branches.get(variantId!)).toBe(cache);expect(cache.operationIds).toEqual(operations);expect([...inside().branches.keys()]).toEqual(cacheKeys);
    expect(calls).toHaveLength(1);expect(calls[0].frozen&&calls[0].settingsFrozen).toBe(true);expect(io.snapshots).toHaveLength(2);
    const prepared=vi.mocked(audio.prepareProject).mock.calls.filter(([p])=>target(p));expect(prepared).toHaveLength(1);expect(prepared[0][0].name).toBe(before.name);expect(prepared[0][0].settings).toEqual(before.settings);
    expect(effects(id).output).toBe('completed-retained');expect(effects(id).diagnostics).toEqual([]);expect(audio.start).not.toHaveBeenCalled();
  });
  it('renders actual proposal PCM with proposal rate, tempo, full default end and master fader',async()=>{
    const request=await ready();mode='actual';const before=clone(current()!),{asset}=await succeeded(request),pcm=decodeWav(await readFile(asset.externalPath!));
    expect(pcm.sampleRate).toBe(44100);expect(pcm.frames).toBe(176400);expect(pcm.channels).toBe(2);expect(pcm.data[0][100]).toBeCloseTo(0.125,5);expect(pcm.data[1][100]).toBeCloseTo(0.125,5);
    expect(asset.renderOrigin!.output).toMatchObject({sampleRate:44100,frames:176400,channels:2,encoding:'float32-wav'});expect(asset.renderOrigin!.scope.renderedEndTick).toBe(3840);
    expect(current()!.settings).toEqual(before.settings);expect(current()!.name).toBe(before.name);expect(current()!.clips).toEqual(before.clips);
  });
  it('uses ordinary asset Undo/Redo without deleting or re-rendering output',async()=>{
    const request=await ready(),{asset}=await succeeded(request),origin=clone(asset.renderOrigin),bytes=await meta(asset.externalPath!);
    expect(await service.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(current()!.assets).not.toHaveProperty(asset.id);expect(await meta(asset.externalPath!)).toEqual(bytes);
    expect(await service.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(current()!.assets[asset.id].renderOrigin).toEqual(origin);expect(await meta(asset.externalPath!)).toEqual(bytes);expect(calls).toHaveLength(1);
  });
  it('keeps asset origin after variant rename, discard, explicit removal and volatile job disappearance',async()=>{
    const request=await ready(),{asset,id}=await succeeded(request),origin=clone(asset.renderOrigin);
    let project=current()!;
    expect(await service.manageHumanVariants({action:'rename',expectedProject:projectFrame(project),expectedVariant:activeFrame(project,variantId!),name:'Later proposal name'})).toMatchObject({kind:'edit',result:{status:'committed'}});
    project=current()!;expect(await service.manageHumanVariants({action:'discard',expectedProject:projectFrame(project),expectedVariant:activeFrame(project,variantId!)})).toMatchObject({kind:'edit',result:{status:'committed'}});
    project=current()!;expect(await service.manageHumanVariants({action:'remove',expectedProject:projectFrame(project),expectedProjectName:project.name,expectedVariant:clone(project.variants[variantId!]),retention:'preserve-snapshots'})).toMatchObject({kind:'edit',result:{status:'committed'}});
    (service as unknown as{jobs:Map<string,AsyncJob>}).jobs.delete(id);changes.push({kind:'Fixture volatile completed job disappearance; no file deletion or product history API.'});
    expect(current()!.variants).not.toHaveProperty(variantId!);expect(current()!.assets[asset.id].renderOrigin).toEqual(origin);expect(origin!.subject.variant.name).toBe('Proposal label é <literal> &🙂');
    const path=join(root,'later-project.json');await writeFile(path,JSON.stringify(current()),{flag:'wx'});known.add(path);
    expect(migrateProject(JSON.parse(await readFile(path,'utf8'))).assets[asset.id].renderOrigin).toEqual(origin);
  });
  it('preserves complete renderer warnings without adding export-report retention authority',async()=>{
    const request=await ready();outputWarnings=['','Duplicate warning','Duplicate warning','Long warning <literal> &🙂 '+ 'x'.repeat(4000),...Array.from({length:220},(_,i)=>'Complete warning '+i)];
    const{id}=await succeeded(request);expect(effects(id).warnings).toEqual(outputWarnings);expect(effects(id).action).toBe('render-active-variant');expect(service.getJob(id)!.result).not.toHaveProperty('exportKind');
  });
  for(const targetRoute of ['main','branch']as const)it('refuses forged live render origin through generic '+targetRoute+' asset.add',async()=>{
    await ready();const project=current()!,asset=originAsset(project),before=clone(project),counts=count();
    const response=targetRoute==='main'?await service.apply(transaction([{kind:'asset.add',asset}]),HUMAN_ACTOR):await service.applyBranch(variantId!,transaction([{kind:'asset.add',asset}]),HUMAN_ACTOR);
    expect(response.status).toBe('conflict');expect(response.message).toContain('trusted render registration');expect(current()).toEqual(before);expect(count()).toEqual(counts);expect(calls).toHaveLength(0);
  });
  it('binds comparison reads to open owner identity even when a replacement has equal data',async()=>{
    const request=await ready(),before=clone(current()!),previous=raw();inside().projects.set(projectId,clone(previous));expect(current()).toEqual(before);changes.push({kind:'Raw equal-data owner replacement before dispatch, models a distinct open incarnation; not native close/reopen.'});
    const old=await render(request);expect(old.ok).toBe(false);expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);
    const fresh=await packet();expect(fresh.expectedComparison.stateSha256).not.toBe(request.expectedComparison.stateSha256);await succeeded(fresh);
  });
  it('rejects an old active merge comparison after equal owner replacement and accepts a fresh comparison',async()=>{
    const request=await ready(),before=clone(current()!);inside().projects.set(projectId,clone(raw()));changes.push({kind:'New adjacent active merge integration for ephemeral comparison owner binding.'});
    expect(await service.mergeBranch(variantId!,HUMAN_ACTOR,request.expectedComparison)).toMatchObject({status:'conflict'});expect(current()).toEqual(before);
    const fresh=await packet();expect(await service.mergeBranch(variantId!,HUMAN_ACTOR,fresh.expectedComparison)).toMatchObject({status:'committed'});expect(current()!.variants[variantId!].status).toBe('merged');expect(calls).toHaveLength(0);
  });


  for(const fault of ['raw-project','path','actor','merged','discarded','comparison-version','comparison-extra','bad-hash']as const)it('rejects strict render request '+fault+' before reading snapshots or creating a job',async()=>{
    const request=await ready(),value=clone(request);
    if(fault==='raw-project')Object.assign(value,{project:current()});
    else if(fault==='path')Object.assign(value,{destination:'/PRIVATE/caller.wav'});
    else if(fault==='actor')Object.assign(value,{actor:{id:'caller-agent',kind:'agent',name:'PRIVATE'}});
    else if(fault==='merged'||fault==='discarded')(value.expectedVariant as unknown as{status:string}).status=fault;
    else if(fault==='comparison-version')(value.expectedComparison as unknown as{version:number}).version=2;
    else if(fault==='comparison-extra')Object.assign(value.expectedComparison,{sessionToken:'PRIVATE'});
    else value.expectedComparison.stateSha256='not-a-hash';
    const response=await render(value);expect(response.ok).toBe(false);if(!response.ok)expect(response.code).toBe('invalid');
    expect(io.snapshots).toEqual([]);expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);expect(current()).toEqual(markedMain);expect(count()).toEqual(beforeMark);
  });
  for(const fault of ['record-name','opaque-hash','other-project']as const)it('refuses current render request '+fault+' with no job or output',async()=>{
    const request=await ready(),value=clone(request);
    if(fault==='record-name')value.expectedVariant.name='PRIVATE forged record name';
    else if(fault==='opaque-hash')value.expectedComparison.stateSha256='f'.repeat(64);
    else{
      const other=service.getProjects().find(project=>project.id!==projectId)!;
      value.expectedProject=projectFrame(other);value.expectedComparison.projectId=other.id;value.expectedComparison.projectRevision=other.revision;
    }
    const response=await render(value);expect(response.ok).toBe(false);if(!response.ok){expect(response.code).toBe('conflict');expect(response.message).not.toContain('PRIVATE');}
    expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);expect(current()).toEqual(markedMain);noTargetGraph();
  });
  for(const change of ['name','discard']as const)it('refuses admission after an earlier queued '+change+' mutation without job/output',async()=>{
    const request=await ready(),control=gate(),block=track(inside().mutateProject(projectId,async()=>{control.enter();await control.wait;}));await control.entered;
    const edit=track(service.apply(transaction(change==='name'?[{kind:'project.rename',name:'Queued new Main'}]:[{kind:'variant.update',variantId:variantId!,changes:{status:'discarded'}}]),HUMAN_ACTOR));
    const attempt=render(request);control.release();await block;expect(await edit).toMatchObject({status:'committed'});const response=await attempt;
    expect(response.ok).toBe(false);expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);expect(io.snapshots).toEqual([]);
  });
  for(const role of ['base','variant']as const)for(const fault of ['length','hash']as const)it('refuses recorded '+role+' '+fault+' drift before job/output',async()=>{
    const request=await ready(),project=current()!,record=project.variants[variantId!],assetId=role==='base'?project.checkpoints[record.baseCheckpointId].snapshotAssetId:record.snapshotAssetId!,path=service.getAssetSource(projectId,assetId)!;
    const bytes=await readFile(path),backup=join(root,'recorded-'+role+'-before-fault.json');await writeFile(backup,bytes,{flag:'wx'});known.add(backup);
    const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(path,fault==='length'?changed.subarray(0,changed.length-1):changed);changes.push({kind:'Owned recorded snapshot corruption',role,fault,path});
    const response=await render(request);expect(response.ok).toBe(false);expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);expect(current()).toEqual(markedMain);noTargetGraph();
  });
  for(const role of ['base','variant']as const)it('refuses valid recorded '+role+' with a different project creation identity',async()=>{
    await ready();await snapshotEdit(role,project=>{project.createdAt='2020-01-01T00:00:00.000Z';});writable();const request=await packet();mark();
    const response=await render(request);expect(response.ok).toBe(false);if(!response.ok)expect(response.code).toBe('unavailable');expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);
  });
  for(const fault of ['explicit missing reference','checkpoint alias','snapshot alias']as const)it('refuses '+fault+' without falling back or reading another owner',async()=>{
    const request=await ready(),project=raw(),record=project.variants[variantId!];
    if(fault==='explicit missing reference'){record.snapshotAssetId='PRIVATE-missing-snapshot';request.expectedVariant=clone(record)as ActiveVariantRenderRequest['expectedVariant'];}
    else if(fault==='checkpoint alias')project.checkpoints[record.baseCheckpointId]={...project.checkpoints[record.baseCheckpointId],id:'different-checkpoint'};
    else project.assets[record.snapshotAssetId!]={...project.assets[record.snapshotAssetId!],id:'different-asset'};
    changes.push({kind:'Raw own-reference/id mismatch fixture',fault});
    const response=await render(request);expect(response.ok).toBe(false);expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);expect(io.snapshots).toEqual([]);
  });
  for(const fault of ['length','hash','missing path']as const)it('refuses required musical source '+fault+' before job/output',async()=>{
    const request=await ready(),path=service.getAssetSource(projectId,sourceAssetId!)!,bytes=await readFile(path),backup=join(root,'source-before-fault.wav');await writeFile(backup,bytes,{flag:'wx'});known.add(backup);
    if(fault==='missing path'){const missing=join(root,'PRIVATE-unavailable-source.wav');known.add(missing);service.registerAssetSource(sourceAssetId!,missing);}
    else{const next=Buffer.from(bytes);next[next.length-1]^=1;await writeFile(path,fault==='length'?next.subarray(0,next.length-1):next);}
    changes.push({kind:'Owned required-source fault',fault,path});const response=await render(request);
    expect(response.ok).toBe(false);if(!response.ok)expect(response.code).toBe('unavailable');expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);noTargetGraph();
  });
  it.skipIf(process.platform==='win32')('refuses a FIFO musical reference before job/output without blocking',async()=>{
    const request=await ready(),path=join(root,'source-reference.fifo');execFileSync('mkfifo',[path]);nonregular.add(path);service.registerAssetSource(sourceAssetId!,path);
    changes.push({kind:'Owned FIFO normal-source binding; nonregular manifest uses lstat only, no evidence content read.',path});
    // Failure containment only: an obsolete blocking open gets a writer after the asserted deadline so teardown can drain.
    const timer=setTimeout(()=>{void open(path,constants.O_WRONLY|(constants.O_NONBLOCK??0)).then(file=>file.close(),()=>undefined);},1500);
    try{const started=Date.now(),response=await render(request);expect(response.ok).toBe(false);expect(Date.now()-started).toBeLessThan(1000);}finally{clearTimeout(timer);}
    expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);noTargetGraph();
  });
  it('ignores a cached branch belonging to another binding and renders only named own recorded data',async()=>{
    const request=await ready(),other=createProject('song','PRIVATE other project'),wrong={base:clone(other),current:clone(other),snapshotBinding:'other-project-binding',operationIds:new Map([['other-operation',1]])};inside().branches.set(variantId!,wrong);
    changes.push({kind:'Raw unrelated cache collision under same variant key; no cross-project lookup authorized.'});
    const{asset}=await succeeded(request);expect(asset.renderOrigin!.subject.proposal.name).toBe('Captured proposal é <literal> &🙂');expect(calls[0].project.name).not.toBe(other.name);
    expect(inside().branches.get(variantId!)).toBe(wrong);expect(wrong.operationIds).toEqual(new Map([['other-operation',1]]));
  });


  for(const phase of ['before-base','after-variant']as const)it('refuses a record change '+phase+' snapshot await before job/output',async()=>{
    const request=await ready(),control=gate();
    const wait=async()=>{control.enter();await control.wait;};
    if(phase==='before-base')io.beforeSnapshot=async()=>{if(io.snapshots.length===1)await wait();};
    else io.afterSnapshot=async()=>{if(io.snapshots.length===2)await wait();};
    const attempt=render(request);await control.entered;raw().variants[variantId!].name='Changed while reading';changes.push({kind:'Raw own full-record change across snapshot await',phase});
    control.release();expect(await attempt).toMatchObject({ok:false,code:'conflict'});expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);noTargetGraph();
  });
  for(const change of ['Main edit','proposal edit','discard','record removal','equal record replacement','equal owner replacement','close','source path','source bytes','snapshot bytes','cached proposal']as const)it('retains output without Media when '+change+' changes during rendering',async()=>{
    const request=await ready(),control=gate();renderGate=control;const id=await admitted(request);await control.entered;
    const captured=clone(calls[0].project),originalSource=service.getAssetSource(projectId,sourceAssetId!)!;
    if(change==='Main edit')expect(await service.apply(transaction([{kind:'project.rename',name:'Edited Main while rendering'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
    else if(change==='proposal edit')expect(await service.applyBranch(variantId!,transaction([{kind:'project.rename',name:'Edited proposal while rendering'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
    else if(change==='discard')expect(await service.manageHumanVariants({action:'discard',expectedProject:projectFrame(current()!),expectedVariant:activeFrame(current()!,variantId!)})).toMatchObject({kind:'edit',result:{status:'committed'}});
    else if(change==='record removal')delete raw().variants[variantId!];
    else if(change==='equal record replacement')raw().variants[variantId!]=clone(raw().variants[variantId!]);
    else if(change==='equal owner replacement')inside().projects.set(projectId,clone(raw()));
    else if(change==='close')expect(await service.close(projectId,true)).toEqual({closed:true});
    else if(change==='source path'){const path=join(root,'changed-source-path.wav');await writeFile(path,await readFile(originalSource),{flag:'wx'});known.add(path);service.registerAssetSource(sourceAssetId!,path);}
    else if(change==='source bytes'||change==='snapshot bytes'){
      const path=change==='source bytes'?originalSource:service.getAssetSource(projectId,raw().variants[variantId!].snapshotAssetId!)!,bytes=await readFile(path),backup=join(root,'captured-before-drift.bin');
      await writeFile(backup,bytes,{flag:'wx'});known.add(backup);const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(path,changed);
    }else inside().branches.get(variantId!)!.current.name='Changed cached proposal';
    changes.push({kind:'Concurrent '+change+'; direct raw substitutions are adversarial fixture mutations, normal edits use actual service.'});
    control.release();const job=await settle(id);expect(job.status).toBe('failed');expect(effects(id)).toMatchObject({output:'rendered-unverified',registration:'refused'});
    expect(calls).toHaveLength(1);expect(calls[0].project).toEqual(captured);expect(calls[0].project.assets[sourceAssetId!].externalPath).toBe(originalSource);
    expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);expect(effects(id).diagnostics.length).toBeGreaterThan(0);noRegistration();noTargetGraph();
  });
  it('allows navigation to another open project without cancelling or changing the captured owner selection back',async()=>{
    const request=await ready(),control=gate(),other=service.getProjects().find(project=>project.id!==projectId)!;renderGate=control;
    const id=await admitted(request);await control.entered;await service.activate(other.id);const otherBefore=clone(service.getProject(other.id)!);
    control.release();expect((await settle(id)).status).toBe('completed');expect(effects(id).registration).toBe('committed');expect(service.getActiveProjectId()).toBe(other.id);
    expect(service.getProject(other.id)).toEqual(otherBefore);expect(Object.values(current()!.assets).filter(asset=>asset.renderOrigin)).toHaveLength(1);expect(calls).toHaveLength(1);
  });
  for(const fault of ['wrong-destination','wrong-duration','wrong-rate','wrong-format','truncated','mutate-project','throw-before','throw-after']as const)it('reports '+fault+' without attaching Media or deleting possible output',async()=>{
    const request=await ready();mode=fault;const id=await admitted(request),job=await settle(id),value=effects(id);
    expect(job.status).toBe('failed');expect(value.registration).not.toBe('committed');expect(value.diagnostics.length).toBeGreaterThan(0);expect(calls).toHaveLength(1);noRegistration();noTargetGraph();expect(current()).toEqual(markedMain);
    if(fault==='throw-before'||fault==='throw-after'||fault==='mutate-project')expect(value.output).toBe('may-be-partial');else expect(value.output).toBe('rendered-unverified');
    if(fault==='throw-before'||fault==='mutate-project')await expect(readFile(calls[0].path)).rejects.toMatchObject({code:'ENOENT'});
    else expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);
    if(fault==='throw-after')expect(value.diagnostics).toContainEqual({stage:'render',message:'PRIVATE controlled renderer acknowledgement failed after writing output.'});
  });
  it('refuses output changed between hashing and WAV validation and preserves the actual changed file',async()=>{
    const request=await ready(),control=gate();outputInspectionGate=control;const id=await admitted(request);await control.entered;
    const path=calls[0].path,bytes=await readFile(path),backup=join(root,'output-before-drift.wav');await writeFile(backup,bytes,{flag:'wx'});known.add(backup);
    const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(path,changed);control.release();expect((await settle(id)).status).toBe('failed');
    expect(effects(id)).toMatchObject({output:'rendered-unverified',registration:'refused'});expect(await readFile(path)).toEqual(changed);noRegistration();noTargetGraph();
  });
  for(const point of ['prepare','journal','trace','commit']as const)it('keeps a replacement owner intact across the registration '+point+' await',async()=>{
    const request=await ready(),control=gate(),oldHistory=clone(inside().histories.get(projectId)),oldOperations=new Map(inside().operationIds.get(projectId)!);
    registrationGate={stage:point,gate:control};const id=await admitted(request);await control.entered;const replacement=clone(raw());replacement.name='Replacement at '+point;inside().projects.set(projectId,replacement);
    changes.push({kind:'Raw owner replacement during inert registration adapter '+point+'; not native/durability evidence.'});control.release();expect((await settle(id)).status).toBe('failed');
    expect(effects(id)).toMatchObject({output:'completed-retained',registration:point==='prepare'?'refused':'uncertain'});expect(current()!.name).toBe(replacement.name);noRegistration();
    expect(inside().histories.get(projectId)).toEqual(oldHistory);expect(inside().operationIds.get(projectId)).toEqual(oldOperations);
    const delta=count();expect(delta.prepare-beforeMark.prepare).toBe(1);expect(delta.append-beforeMark.append).toBe(point==='prepare'?0:1);
    expect(delta.commit-beforeMark.commit).toBe(point==='commit'?1:0);expect(calls).toHaveLength(1);expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);
  });


  it('cancels a queued job before renderer entry with no output or Media registration',async()=>{
    const request=await ready(),upsert=service.upsertJob.bind(service);let once=true;
    vi.spyOn(service,'upsertJob').mockImplementation(job=>{upsert(job);if(once&&job.status==='queued'&&(job.result as {action?:unknown}|undefined)?.action==='render-active-variant'){once=false;service.cancelJob(job.id);}});
    const id=await admitted(request);expect((await settle(id)).status).toBe('cancelled');expect(effects(id)).toMatchObject({output:'not-started',registration:'not-started'});expect(calls).toHaveLength(0);noRegistration();noTargetGraph();
  });
  for(const point of ['render','output validation','queued registration']as const)it('cancels before admission at '+point+' and retains truthful settled output',async()=>{
    const request=await ready(),control=gate();let blocker:Promise<unknown>|undefined,queueControl:Gate|undefined;
    if(point==='output validation')outputInspectionGate=control;else renderGate=control;
    const id=await admitted(request);await control.entered;
    if(point==='queued registration'){
      queueControl=gate();const held=queueControl;blocker=track(inside().mutateProject(projectId,async()=>{held.enter();await held.wait;}));await held.entered;control.release();
      await until(()=>service.getJob(id)?.progress===0.9);service.cancelJob(id);held.release();await blocker;
    }else{service.cancelJob(id);control.release();}
    expect((await settle(id)).status).toBe('cancelled');expect(effects(id)).toMatchObject({registration:'refused',output:point==='render'?'rendered-unverified':'completed-retained'});
    expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);expect(calls).toHaveLength(1);noRegistration();noTargetGraph();expect(current()).toEqual(markedMain);
  });
  for(const point of ['prepare','journal','commit']as const)it('preserves actual committed Media when cancellation arrives after registration admission at '+point,async()=>{
    const request=await ready(),control=gate();registrationGate={stage:point,gate:control};const id=await admitted(request);await control.entered;
    service.cancelJob(id);expect(service.getJob(id)!.status).toBe('cancelled');expect((manager as unknown as ManagerInternals).tasks.has(id)).toBe(true);
    control.release();expect((await settle(id)).status).toBe('cancelled');const value=effects(id);expect(value).toMatchObject({registration:'committed',output:'completed-retained'});expect(value.assetId).toBeTypeOf('string');
    expect(current()!.assets[value.assetId!].renderOrigin).toBeDefined();expect(current()!.revision).toBe(markedMain!.revision+1);expect(calls).toHaveLength(1);
    expect(vi.mocked(audio.prepareProject).mock.calls.filter(([p])=>target(p))).toHaveLength(1);expect(vi.mocked(audio.commitPreparedProject).mock.calls.filter(([p])=>target(p))).toHaveLength(1);
  });
  it('updates the same cancelled job with a late renderer error and preserves written output',async()=>{
    const request=await ready(),control=gate();writtenGate=control;mode='throw-after';const id=await admitted(request);await control.entered;
    service.cancelJob(id);expect((manager as unknown as ManagerInternals).tasks.has(id)).toBe(true);control.release();expect((await settle(id)).status).toBe('cancelled');
    expect(effects(id)).toMatchObject({output:'may-be-partial',registration:'not-started'});expect(effects(id).diagnostics).toContainEqual({stage:'render',message:'PRIVATE controlled renderer acknowledgement failed after writing output.'});
    expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);expect(service.snapshot().jobs).toHaveLength(1);noRegistration();noTargetGraph();
  });
  it('retires an in-flight capture before any job and resumes only for a new deliberate request',async()=>{
    const request=await ready(),control=gate();io.beforeSnapshot=async()=>{if(io.snapshots.length===1){control.enter();await control.wait;}};
    const attempt=render(request);await control.entered;const stopping=track(makeManager().stop());control.release();expect(await attempt).toMatchObject({ok:false,code:'unavailable'});await stopping;
    expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);io.beforeSnapshot=undefined;makeManager().resume();expect(service.snapshot().jobs).toHaveLength(0);
    const fresh=await packet();await succeeded(fresh);expect(calls).toHaveLength(1);expect(service.snapshot().jobs).toHaveLength(1);
  });
  it('drains a stopped renderer and retains cancellation effects without automatic work on resume',async()=>{
    const request=await ready(),control=gate();renderGate=control;const id=await admitted(request);await control.entered;
    const stopping=track(makeManager().stop());expect(service.getJob(id)!.status).toBe('cancelled');control.release();await stopping;expect((await settle(id)).status).toBe('cancelled');
    expect(effects(id)).toMatchObject({output:'rendered-unverified',registration:'refused'});makeManager().resume();expect(calls).toHaveLength(1);expect(service.snapshot().jobs).toHaveLength(1);noRegistration();noTargetGraph();
  });
  it('shares one registration promise and one asset for duplicate internal continuations',async()=>{
    const request=await ready(),register=service.registerActiveVariantRender.bind(service);let shared=false;
    vi.spyOn(service,'registerActiveVariantRender').mockImplementation((...args)=>{const first=register(...args),second=register(...args);shared=first===second;return first;});
    await succeeded(request);expect(shared).toBe(true);expect(Object.values(current()!.assets).filter(asset=>asset.renderOrigin)).toHaveLength(1);
    expect(vi.mocked(audio.prepareProject).mock.calls.filter(([p])=>target(p))).toHaveLength(1);expect(calls).toHaveLength(1);
  });
  it('refuses a forged internal admission without opening output or starting a transaction',async()=>{
    await ready();const before=count(),hooks={cancelled:()=>false,admitted:vi.fn()};
    expect(await service.registerActiveVariantRender({}as PreparedActiveVariantRender,{}as Parameters<ProjectService['registerActiveVariantRender']>[1],hooks)).toMatchObject({status:'refused'});
    expect(hooks.admitted).not.toHaveBeenCalled();expect(count()).toEqual(before);expect(service.snapshot().jobs).toHaveLength(0);noRegistration();
  });
  for(const point of ['journal','commit']as const)it('reports uncertain registration after a controlled '+point+' error without retry or compensation',async()=>{
    const request=await ready(),message='PRIVATE controlled '+point+' effect acknowledgement failure '+ 'x'.repeat(2200);
    if(point==='journal')vi.mocked(journal.appendTransaction).mockRejectedValueOnce(new Error(message));
    else vi.mocked(audio.commitPreparedProject).mockRejectedValueOnce(new Error(message));
    const id=await admitted(request);expect((await settle(id)).status).toBe('failed');expect(effects(id)).toMatchObject({output:'completed-retained',registration:'uncertain'});
    expect(effects(id).diagnostics.some(value=>value.message.includes(message))).toBe(true);expect(calls).toHaveLength(1);expect((await readFile(calls[0].path)).length).toBeGreaterThan(0);noRegistration();
    expect(vi.mocked(audio.prepareProject).mock.calls.filter(([p])=>target(p))).toHaveLength(1);
  });
  it('keeps committed Media and a complete late trace warning',async()=>{
    const request=await ready(),message='PRIVATE trace mirror failed '+ 'x'.repeat(2200);vi.mocked(trace.append).mockRejectedValueOnce(new Error(message));
    const{id}=await succeeded(request);expect(effects(id).warnings.some(value=>value.includes(message))).toBe(true);expect(effects(id).registration).toBe('committed');expect(calls).toHaveLength(1);
  });
  it('recognizes a known live commit after one post-install publish error and preserves its complete message',async()=>{
    const request=await ready(),publish=inside().publish.bind(service),message='PRIVATE post-install publish failed '+ 'x'.repeat(2200);let once=true;
    vi.spyOn(inside(),'publish').mockImplementation(()=>{if(once&&target(raw())){once=false;throw new Error(message);}publish();});
    const{id,asset}=await succeeded(request);expect(once).toBe(false);expect(effects(id).warnings.some(value=>value.includes(message))).toBe(true);expect(current()!.assets[asset.id].renderOrigin).toEqual(asset.renderOrigin);expect(calls).toHaveLength(1);
  });
  it('reports an uncertain lost registration acknowledgement while preserving the actual asset without a retry',async()=>{
    const request=await ready(),register=service.registerActiveVariantRender.bind(service),message='PRIVATE lost acknowledgement after actual service commit';
    vi.spyOn(service,'registerActiveVariantRender').mockImplementation(async(...args)=>{const result=await register(...args);if(result.status==='committed')throw new Error(message);return result;});
    const id=await admitted(request);expect((await settle(id)).status).toBe('failed');expect(effects(id)).toMatchObject({output:'completed-retained',registration:'uncertain'});
    expect(effects(id).diagnostics).toContainEqual({stage:'registration',message});expect(Object.values(current()!.assets).filter(asset=>asset.renderOrigin)).toHaveLength(1);expect(calls).toHaveLength(1);
    expect(vi.mocked(audio.prepareProject).mock.calls.filter(([p])=>target(p))).toHaveLength(1);
  });
  it('preserves committed attribution when final output verification fails after Media was added',async()=>{
    const request=await ready(),register=service.registerActiveVariantRender.bind(service);let actualPath:string|undefined;
    vi.spyOn(service,'registerActiveVariantRender').mockImplementation(async(...args)=>{const result=await register(...args);if(result.status==='committed'){actualPath=args[1].destination;const bytes=await readFile(actualPath),backup=join(root,'output-before-late-change.wav');await writeFile(backup,bytes,{flag:'wx'});known.add(backup);const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(actualPath,changed);}return result;});
    const id=await admitted(request);expect((await settle(id)).status).toBe('failed');expect(effects(id)).toMatchObject({output:'rendered-unverified',registration:'committed'});
    expect(current()!.assets[effects(id).assetId!].externalPath).toBe(actualPath);expect(effects(id).diagnostics.some(value=>value.stage==='settlement')).toBe(true);expect(calls).toHaveLength(1);
  });
  it('keeps two deliberate concurrent attempts distinct while only one unchanged comparison can register',async()=>{
    const request=await ready(),control=gate();renderGate=control;const first=await admitted(request),second=await admitted(request);await until(()=>calls.length===2);
    expect(first).not.toBe(second);control.release();await Promise.all([settle(first),settle(second)]);
    const registrations=[effects(first).registration,effects(second).registration];expect(registrations.filter(value=>value==='committed')).toHaveLength(1);expect(registrations.filter(value=>value==='refused')).toHaveLength(1);
    expect(service.snapshot().jobs).toHaveLength(2);expect(Object.values(current()!.assets).filter(asset=>asset.renderOrigin)).toHaveLength(1);expect(calls).toHaveLength(2);
    for(const call of calls)expect((await readFile(call.path)).length).toBeGreaterThan(0);expect(calls[0].path).not.toBe(calls[1].path);
  });
});
