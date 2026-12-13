import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@aimuse/core';
import type { AIMuseProject, AudioClip, MediaAsset, Device, ProjectOperation, ProjectTransaction, TransportState } from '@aimuse/core';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ProjectService } from '../../src/main/project-service';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav, decodeWav } from '../../src/main/wav';
import { renderProjectToWav } from '../../src/main/project-renderer';
import type { TrackBounceRequest, TrackBounceEffects } from '../../src/common/track-bounce';
import type { TrackBounceManager, PreparedTrackBounce, TrackBounceOutput } from '../../src/main/track-bounce';
type Feature=typeof import('../../src/main/track-bounce');
type Common=typeof import('../../src/common/track-bounce');
const featureModules=import.meta.glob<Feature>('../../src/main/track-bounce.ts',{eager:true});
const commonModules=import.meta.glob<Common>('../../src/common/track-bounce.ts',{eager:true});
const feature=()=>{const value=Object.values(featureModules)[0];if(!value)throw new Error('Track bounce producer is absent.');return value;};
const common=()=>{const value=Object.values(commonModules)[0];if(!value)throw new Error('Track bounce request schema is absent.');return value;};
const {createProject,createTrack,entityBase,HUMAN_ACTOR,nowIso,createId,ticksToSamples}=core;
const clone=<T,>(value:T):T=>structuredClone(value);
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const meta=async(path:string)=>{const bytes=await readFile(path);return{path,bytes:bytes.length,sha256:hash(bytes)};};
type Internals={projects:Map<string,AIMuseProject>;mutateProject<T>(id:string,work:()=>Promise<T>):Promise<T>;publish():void;operationIds:Map<string,Map<string,number>>};
type Gate={entered:Promise<void>;enter():void;wait:Promise<void>;release():void};
let states:string,counter=0,title:string,root:string;
const caseIndex:{title:string;subjects:{path:string;bytes:number;sha256:string}}[]=[];
let service:ProjectService,audio:AudioEngineController,journal:RecoveryJournal,trace:TransactionTraceStore,projectId:string,sourceId:string,masterId:string,sourcePath:string;
let manager:TrackBounceManager|undefined,known:Set<string>,pending:Promise<unknown>[],releases:(()=>void)[],inputs:unknown[],outcomes:unknown[],calls:unknown[],notes:unknown[],transport:TransportState,retired:boolean;
let renderGate:Gate|undefined,stageGate:{name:string;gate:Gate}|undefined,mode:string,warnings:string[],admission:PreparedTrackBounce|undefined;
const inside=()=>service as unknown as Internals;
const raw=()=>inside().projects.get(projectId)!;
const current=()=>service.getProject(projectId)!;
const track=<T,>(promise:Promise<T>)=>{pending.push(promise);return promise;};
function gate():Gate{let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;}),wait=new Promise<void>(resolve=>{release=resolve;});releases.push(release);return{entered,enter,wait,release};}
async function stage(name:string){if(stageGate?.name===name){stageGate.gate.enter();await stageGate.gate.wait;}}
const target=(project:AIMuseProject|undefined)=>Boolean(project&&Object.values(project.assets).some(asset=>asset.trackBounceOrigin));
const tx=(operations:ProjectOperation[],actor=HUMAN_ACTOR):ProjectTransaction=>({id:createId('tx'),clientOperationId:createId('op'),projectId,actor,label:'Track bounce adjacent fixture edit',createdAt:nowIso(),checkpointPolicy:'none',operations});
function replace(edit:(project:AIMuseProject)=>void=()=>undefined){const next=clone(current());edit(next);inside().projects.set(projectId,next);notes.push({kind:'Explicit owned fixture Main substitution',sha256:hash(JSON.stringify(next))});return next;}
function observation(tailTicks=0):Extract<TrackBounceRequest,{action:'review'}>{
  const project=current();return{action:'review',expectedProject:{projectId,createdAt:project.createdAt,revision:project.revision},expectedMainSha256:hash(JSON.stringify(project)),expectedTrack:clone(project.tracks[sourceId]),tailTicks};
}
async function request(tailTicks=0):Promise<Extract<TrackBounceRequest,{action:'bounce'}>>{
  const review=observation(tailTicks),result=await manage(review);expect(result.kind).toBe('ready');if(result.kind!=='ready')throw new Error('Fixture review unavailable: '+JSON.stringify(result));
  return{...review,action:'bounce',expectedCapture:result.capture};
}
async function renderer(project:AIMuseProject,path:string,sourceTrackId:string,endTick:number){
  if(retired)throw new Error('Fixture renderer dispatch is retired.');
  known.add(path);calls.push({project:clone(project),path,sourceTrackId,endTick,frozen:Object.isFrozen(project),nestedFrozen:Object.isFrozen(project.tracks[sourceTrackId]),qualifier:mode==='actual'?'actual offline renderer':'controlled exact-sized WAV producer'});
  if(renderGate){renderGate.enter();await renderGate.wait;}
  if(mode==='throw-before')throw new Error('Controlled renderer failure before file creation.');
  if(mode==='mutate-frozen')project.tracks[sourceTrackId].name='Should not mutate a captured render';
  if(mode==='actual')return renderProjectToWav({project,destination:path,startTick:0,endTick,trackIds:[sourceTrackId],stem:true});
  const frames=ticksToSamples(project,endTick),actualFrames=mode==='wrong-frames'?frames+1:frames;
  let bytes=encodeFloat32Wav([new Float32Array(actualFrames).fill(0.125),new Float32Array(actualFrames).fill(-0.25)],mode==='wrong-rate'?44100:project.settings.sampleRate);
  if(mode==='wrong-format'){bytes=Buffer.from(bytes);bytes.writeUInt16LE(1,20);}
  if(mode==='truncated')bytes=bytes.subarray(0,20);
  await writeFile(path,bytes,{flag:'wx'});
  if(mode==='throw-after')throw new Error('Controlled renderer failed after a retained file.');
  return{destination:mode==='wrong-destination'?path+'.other':path,durationSamples:mode==='wrong-duration'?frames+1:frames,warnings:warnings.slice()};
}
function makeManager(){
  if(!manager)manager=new(feature().TrackBounceManager)({root:join(root,'managed','track-bounces'),projects:service,render:renderer});
  return manager;
}
function manage(value:unknown){inputs.push(clone(value));return track(makeManager().manage(value).then(result=>{outcomes.push(clone(result));return result;}));}
async function until(predicate:()=>boolean){const deadline=Date.now()+4000;while(!predicate()){if(Date.now()>deadline)throw new Error('Fixture did not settle.');await new Promise<void>(resolve=>setTimeout(resolve,2));}}
async function settle(id:string){await until(()=>!(manager as unknown as {tasks:Map<string,unknown>}).tasks.has(id));return service.getJob(id)!;}
function effects(id:string):TrackBounceEffects{return common().TrackBounceEffectsSchema.parse(service.getJob(id)!.result);}
async function admitted(value:unknown){const result=await manage(value);expect(result.kind).toBe('job');if(result.kind!=='job')throw new Error(JSON.stringify(result));return result.jobId;}
async function success(tailTicks=0){const id=await admitted(await request(tailTicks)),job=await settle(id);expect(job.status).toBe('completed');expect(effects(id).installation).toBe('committed');return{id,job,effects:effects(id)};}
function noInstallation(){expect(Object.values(current()?.assets??{}).filter(asset=>asset.trackBounceOrigin)).toHaveLength(0);}
const counts=()=>({nativeStart:vi.mocked(audio.start).mock.calls.length,prepare:vi.mocked(audio.prepareProject).mock.calls.length,commit:vi.mocked(audio.commitPreparedProject).mock.calls.length,abort:vi.mocked(audio.abortPreparedProject).mock.calls.length,transactions:vi.mocked(journal.appendTransaction).mock.calls.length,snapshots:vi.mocked(journal.appendSnapshot).mock.calls.length,traces:vi.mocked(trace.append).mock.calls.length});
function utility(project:AIMuseProject,gainDb=-6.020599913279624):Device{
  const device:Device={...entityBase('device'),trackId:sourceId,format:'builtin',builtinKind:'utility',name:'Source utility',bypassed:false,degraded:false,latencySamples:0,parameters:{gain:{id:'gain',name:'Gain',value:gainDb,defaultValue:0,min:-48,max:24,automatable:true},width:{id:'width',name:'Width',value:1,defaultValue:1,min:0,max:2,automatable:true}}};
  project.devices[device.id]=device;project.tracks[sourceId].deviceIds.push(device.id);return device;
}
async function setup(){
  await service.create({kind:'song',name:'Bounce Main <literal> é &🙂',sampleRate:48000});projectId=service.getActiveProjectId()!;
  const original=current(),project=createProject('song',original.name);project.id=projectId;project.createdAt=original.createdAt;
  sourceId=project.trackOrder[0];masterId=project.trackOrder[1];const source=project.tracks[sourceId];source.kind='audio';source.name='Source <literal> é &🙂';source.routing.monitor='off';
  sourcePath=join(root,'source.wav');const bytes=encodeFloat32Wav([new Float32Array(400).fill(0.25),new Float32Array(400).fill(0.25)],48000);
  await writeFile(sourcePath,bytes,{flag:'wx'});known.add(sourcePath);
  const asset:MediaAsset={...entityBase('asset'),kind:'audio',name:'Source.wav',mimeType:'audio/wav',sha256:hash(bytes),byteLength:bytes.length,storage:'managed-cache',externalPath:sourcePath,sampleRate:48000,channels:2,durationSamples:400,source:'import'};
  project.assets[asset.id]=asset;
  const clip:AudioClip={...entityBase('clip'),kind:'audio',name:'Source phrase',trackId:sourceId,color:source.color,startTick:4,durationTicks:4,muted:false,gainDb:0,fadeIn:{durationTicks:0,curve:'linear'},fadeOut:{durationTicks:0,curve:'linear'},loopEnabled:false,assetId:asset.id,sourceStartSample:0,sourceDurationSamples:100,transposeSemitones:0,stretchMode:'repitch',reverse:false,warpMarkers:[]};
  project.clips[clip.id]=clip;source.clipIds.push(clip.id);
  const muted={...clone(clip),id:createId('clip'),name:'Later muted stored region',startTick:8,durationTicks:8,muted:true};
  project.clips[muted.id]=muted;source.clipIds.push(muted.id);
  core.validateProjectIntegrity(project);inside().projects.set(projectId,project);service.registerAssetSource(asset.id,sourcePath);notes.push({kind:'Explicit controlled fresh Main fixture with real source WAV; no product behavior inferred from fixture substitution.'});
}
beforeAll(async()=>{states=process.env.AIMUSE_TRACK_BOUNCE_EVIDENCE_DIR??await mkdtemp(join(tmpdir(),'aimuse-track-bounce-'));await mkdir(states,{recursive:true});});
afterAll(async()=>{await writeFile(join(states,'case-index.json'),JSON.stringify({cases:caseIndex},null,2)+'\n',{flag:'wx'});});
beforeEach(async context=>{
  title=context.task.name;root=join(states,'case-'+(++counter));await mkdir(root);known=new Set();pending=[];releases=[];inputs=[];outcomes=[];calls=[];notes=[];mode='normal';warnings=[];retired=false;manager=undefined;renderGate=undefined;stageGate=undefined;admission=undefined;
  audio=new AudioEngineController();transport=audio.snapshot();
  vi.spyOn(audio,'snapshot').mockImplementation(()=>clone(transport));
  vi.spyOn(audio,'start').mockRejectedValue(new Error('Native startup is outside Source fixture authority.'));
  vi.spyOn(audio,'prepareProject').mockImplementation(async project=>{if(target(project))await stage('prepare');return{graphRevision:project.revision};});
  vi.spyOn(audio,'commitPreparedProject').mockImplementation(async project=>{if(target(project))await stage('commit');return{graphRevision:project?.revision??0};});
  vi.spyOn(audio,'abortPreparedProject').mockResolvedValue();vi.spyOn(audio,'synchronizeProject').mockImplementation(async project=>({graphRevision:project.revision}));vi.spyOn(audio,'clearProject').mockResolvedValue();
  journal=new RecoveryJournal(join(root,'recovery'));vi.spyOn(journal,'recover').mockResolvedValue([]);
  vi.spyOn(journal,'appendTransaction').mockImplementation(async(_id,value)=>{if(value.operations.some(op=>op.kind==='asset.add'&&Boolean(op.asset.trackBounceOrigin)))await stage('journal');});
  vi.spyOn(journal,'appendSnapshot').mockImplementation(async project=>{if(target(project))await stage('redo-journal');});
  vi.spyOn(journal,'compact').mockResolvedValue();vi.spyOn(journal,'remove').mockResolvedValue();
  trace=new TransactionTraceStore(join(root,'trace'));vi.spyOn(trace,'append').mockImplementation(async entry=>{if(entry.transaction?.operations.some(op=>op.kind==='asset.add'&&Boolean(op.asset.trackBounceOrigin)))await stage('trace');});
  service=new ProjectService({appVersion:'source-bounce-fixture',checkpointRoot:join(root,'checkpoints'),journal,trace,audio});await service.initialize();projectId=service.getActiveProjectId()!;
});
afterEach(async()=>{
  retired=true;const stopping=manager?.stop();for(const release of releases)release();await Promise.allSettled([...pending,...(stopping?[stopping]:[])]);await admission?.dispose();
  const subjects:{path:string;bytes:number;sha256:string}[]=[],absent:string[]=[];
  for(const path of known){try{subjects.push(await meta(path));}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;absent.push(path);}}
  for(const[name,value]of Object.entries({
    'input.json':{title,inputs,notes,qualification:'Actual Core/ProjectService/new producer; controlled graph/journal/trace/transport and synthetic exact-sized WAV lifecycle. The one actual offline PCM case is separately labelled. Explicit own fixture Main substitutions simulate drift; no native/device/audible/formal/build/provider/consumer/publication.'},
    'result.json':{outcomes,calls,jobs:service.snapshot().jobs,currentMain:service.getProject(projectId),transport,counts:counts()},
  })){const path=join(root,name);await writeFile(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'});subjects.push(await meta(path));}
  const manifest=join(root,'subjects.json');await writeFile(manifest,JSON.stringify({title,subjects,absent},null,2)+'\n',{flag:'wx'});caseIndex.push({title,subjects:await meta(manifest)});
  expect(audio.start).not.toHaveBeenCalled();vi.restoreAllMocks();
});

describe('reversible independent track bounce',()=>{
  it('[674 baseline] exposes bounded durable Core origin',()=>{expect((core as unknown as Record<string,unknown>).TrackBounceOriginSchema).toBeTypeOf('object');});
  it('[674 baseline] exposes service-owned bounce capture',()=>{expect((service as unknown as Record<string,unknown>).prepareTrackBounce).toBeTypeOf('function');});
  it('[674 baseline] exposes a distinct trusted bounce producer',()=>{expect(Object.values(featureModules)[0]?.TrackBounceManager).toBeTypeOf('function');});

  it('reviews tick zero through the complete clip-set end and an explicit tail without job or graph effects',async()=>{
    await setup();const before=current(),mark=counts();const result=await manage(observation(12));
    expect(result.kind).toBe('ready');if(result.kind!=='ready')throw new Error('No review');
    expect(result.subject.scope).toEqual({startTick:0,contentEndTick:16,tailTicks:12,endTick:28,frames:700});
    expect(result.subject.tap).toBe('source-stem-after-inserts-and-fader-before-master');expect(result.subject.mainSha256).toBe(hash(JSON.stringify(before)));
    expect(current()).toEqual(before);expect(counts()).toEqual(mark);expect(calls).toHaveLength(0);expect(service.snapshot().jobs).toHaveLength(0);
  });
  it('atomically installs one asset neutral adjacent track clip and source mute as one ordinary history entry',async()=>{
    await setup();const before=current(),mark=counts(),result=await success(3),after=current(),fx=result.effects;
    const asset=after.assets[fx.assetId!],track=after.tracks[fx.trackId!],clip=after.clips[fx.clipId!]as AudioClip;
    expect(new Set([asset.id,track.id,clip.id,sourceId]).size).toBe(4);
    expect(after.trackOrder).toEqual([sourceId,track.id,masterId]);expect(after.tracks[sourceId].mute).toBe(true);
    expect({...after.tracks[sourceId],mute:false,revision:before.tracks[sourceId].revision,updatedAt:before.tracks[sourceId].updatedAt,updatedBy:before.tracks[sourceId].updatedBy}).toEqual(before.tracks[sourceId]);
    expect(after.tracks[masterId]).toEqual(before.tracks[masterId]);for(const[id,old]of Object.entries(before.clips))expect(after.clips[id]).toEqual(old);
    expect(track).toMatchObject({kind:'audio',gainDb:0,pan:0,mute:false,solo:false,armed:false,frozen:false,clipIds:[clip.id],deviceIds:[],automationLaneIds:[],childTrackIds:[],routing:{outputTrackId:masterId,monitor:'off'}});
    expect(Object.keys(track.routing).sort()).toEqual(['monitor','outputTrackId']);
    expect(clip).toMatchObject({startTick:0,durationTicks:19,assetId:asset.id,sourceStartSample:0,sourceDurationSamples:475,transposeSemitones:0,stretchMode:'repitch',reverse:false,warpMarkers:[],loopEnabled:false,gainDb:0,fadeIn:{durationTicks:0},fadeOut:{durationTicks:0}});
    expect(asset.trackBounceOrigin?.subject.scope.frames).toBe(475);expect(asset.renderOrigin).toBeUndefined();expect(after.provenance).toEqual(before.provenance);
    expect(counts().transactions-mark.transactions).toBe(1);expect(counts().prepare-mark.prepare).toBe(1);expect(counts().commit-mark.commit).toBe(1);
    const install=vi.mocked(journal.appendTransaction).mock.calls.at(-1)![1];expect(install.operations.map(op=>op.kind)).toEqual(['asset.add','track.add','clip.add','track.update']);
    expect(calls).toMatchObject([{frozen:true,nestedFrozen:true,sourceTrackId:sourceId,endTick:19}]);expect(result.job.message).toMatch(/original muted/i);
  });
  it('real offline PCM preserves leading silence exact tail source tap and applies source/master processing once',async()=>{
    await setup();mode='actual';
    replace(project=>{project.tracks[sourceId].gainDb=-6.020599913279624;project.tracks[masterId].gainDb=-6.020599913279624;project.clips[project.tracks[sourceId].clipIds[0]].gainDb=-6.020599913279624;utility(project);});
    const before=current(),beforePath=join(root,'before-mix.wav');known.add(beforePath);
    await renderProjectToWav({project:before,destination:beforePath,startTick:0,endTick:20});
    const result=await success(4),asset=current().assets[result.effects.assetId!],bake=decodeWav(await readFile(asset.externalPath!));
    expect(bake.frames).toBe(500);expect(bake.data[0].slice(0,100).every(value=>value===0)).toBe(true);
    expect(bake.data[0][150]).toBeCloseTo(0.03125,7);expect(bake.data[1][150]).toBeCloseTo(0.03125,7);expect(bake.data[0].slice(200).every(value=>value===0)).toBe(true);
    const afterPath=join(root,'after-mix.wav');known.add(afterPath);await renderProjectToWav({project:current(),destination:afterPath,startTick:0,endTick:20});
    const old=decodeWav(await readFile(beforePath)),now=decodeWav(await readFile(afterPath));expect(old.frames).toBe(now.frames);
    for(let channel=0;channel<2;channel++)for(let i=0;i<old.frames;i++)expect(now.data[channel][i]).toBeCloseTo(old.data[channel][i],7);
    expect(now.data[0][150]).toBeCloseTo(0.015625,7);expect(audio.start).not.toHaveBeenCalled();
    outcomes.push({actualOfflinePCM:{bakeFrames:bake.frames,leadingSilenceFrames:100,cutoffFrame:500,sourceStemAt150:bake.data[0][150],masterMixAt150:now.data[0][150],allBeforeAfterFramesCompared:true}});
  });
  it('derives frames from captured tempo map and retains the captured end ticks without reconversion',async()=>{
    await setup();replace(project=>{project.settings.sampleRate=44100;project.tempoEvents[project.tempoOrder[0]].bpm=73;});
    const review=await request(7),expected=ticksToSamples(current(),23),id=await admitted(review);await settle(id);
    const fx=effects(id);expect(fx.installation).toBe('committed');expect(fx.subject.scope.frames).toBe(expected);
    expect(current().clips[fx.clipId!].durationTicks).toBe(23);expect(current().assets[fx.assetId!].durationSamples).toBe(expected);
  });
  it('accepts an instrument source and normal implicit direct-master resolution',async()=>{
    await setup();replace(project=>{
      project.tracks[sourceId].kind='instrument';delete project.tracks[sourceId].routing.outputTrackId;
      for(const id of project.tracks[sourceId].clipIds){
        const clip=project.clips[id];
        project.clips[id]={...entityBase('clip'),id:clip.id,kind:'midi',trackId:sourceId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:clip.fadeIn,fadeOut:clip.fadeOut,loopEnabled:false,notes:{},noteOrder:[],controls:{},controlOrder:[],pitchBends:{},pitchBendOrder:[]};
      }
    });const result=await success();
    expect(current().tracks[result.effects.trackId!].routing.outputTrackId).toBe(masterId);
  });
  it('allows unrelated ordinary routing and leaves it intact',async()=>{
    await setup();replace(project=>{const bus=createTrack('aux','Unrelated bus','#112233'),other=createTrack('audio','Unrelated input','#223344');bus.routing={outputTrackId:masterId,monitor:'off'};other.routing={outputTrackId:bus.id,monitor:'off'};project.tracks[bus.id]=bus;project.tracks[other.id]=other;project.trackOrder.push(bus.id,other.id);});
    const before=current();await success();for(const id of before.trackOrder.filter(id=>id!==sourceId))expect(current().tracks[id]).toEqual(before.tracks[id]);
  });
  it.each([-1,0.5,Number.NaN,Number.POSITIVE_INFINITY])('refuses invalid explicit tail %s before any render',async tail=>{
    await setup();expect(await manage({...observation(),tailTicks:tail})).toMatchObject({kind:'refused',code:'invalid'});expect(calls).toHaveLength(0);
  });
  it.each([Number.MAX_SAFE_INTEGER,4_000_000,1_500_000])('refuses overflow or existing renderer/source capacity tail %s',async tail=>{
    await setup();const result=await manage(observation(tail));expect(result).toMatchObject({kind:'refused',message:expect.stringMatching(tail===1_500_000?/256 MiB/:tail===4_000_000?/30 minutes/:/safe tick/)});expect(service.snapshot().jobs).toHaveLength(0);expect(calls).toHaveLength(0);
  });
  const restrictions:[string,(project:AIMuseProject)=>void][]=[
    ['mono',p=>{p.settings.channelLayout='mono';}],
    ['muted',p=>{p.tracks[sourceId].mute=true;}],
    ['armed',p=>{p.tracks[sourceId].armed=true;}],
    ['monitor',p=>{p.tracks[sourceId].routing.monitor='auto';}],
    ['legacy frozen',p=>{p.tracks[sourceId].frozen=true;}],
    ['external MIDI',p=>{p.tracks[sourceId].routing.midiOutputDeviceId='configured-device';}],
    ['solo',p=>{p.tracks[masterId].solo=true;}],
    ['legacy MIDI kind',p=>{p.tracks[sourceId].kind='midi';}],
    ['empty source',p=>{for(const id of p.tracks[sourceId].clipIds)delete p.clips[id];p.tracks[sourceId].clipIds=[];}],
    ['all clips muted',p=>{for(const clip of Object.values(p.clips))clip.muted=true;}],
    ['nested source',p=>{const folder=createTrack('folder','Folder','#123456');folder.childTrackIds=[sourceId];p.tracks[folder.id]=folder;p.tracks[sourceId].parentId=folder.id;p.trackOrder[0]=folder.id;}],
    ['incoming route',p=>{const other=createTrack('audio','Incoming','#123456');other.routing={outputTrackId:sourceId,monitor:'off'};p.tracks[other.id]=other;p.trackOrder.push(other.id);}],
    ['bus output',p=>{const bus=createTrack('aux','Bus','#123456');bus.routing={outputTrackId:masterId,monitor:'off'};p.tracks[bus.id]=bus;p.trackOrder.push(bus.id);p.tracks[sourceId].routing.outputTrackId=bus.id;}],
    ['disabled send',p=>{const bus=createTrack('aux','Return','#123456');bus.routing={outputTrackId:masterId,monitor:'off'};p.tracks[bus.id]=bus;p.trackOrder.push(bus.id);const send={...entityBase('send'),sourceTrackId:sourceId,destinationTrackId:bus.id,gainDb:0,preFader:false,enabled:false};p.sends[send.id]=send;}],
    ['take lane',p=>{const lane={...entityBase('take'),trackId:sourceId,name:'Take',clipIds:[],active:false};p.takeLanes[lane.id]=lane;}],
    ['comp mode',p=>{p.tracks[sourceId].compPlaybackEnabled=true;}],
    ['dangling clip',p=>{delete p.clips[p.tracks[sourceId].clipIds[0]];}],
    ['unsafe timing',p=>{p.clips[p.tracks[sourceId].clipIds[0]].startTick=Number.MAX_SAFE_INTEGER;}],
  ];
  it.each(restrictions)('refuses restricted %s source without modifying it',async(_label,edit)=>{
    await setup();replace(edit);const before=current(),mark=counts();expect(await manage(observation())).toMatchObject({kind:'refused'});
    expect(current()).toEqual(before);expect(counts()).toEqual(mark);expect(calls).toHaveLength(0);expect(service.snapshot().jobs).toHaveLength(0);
  });
  it.each(['playing','recording']as const)('refuses %s transport without stopping it',async status=>{
    await setup();transport.status=status;expect(await manage(observation())).toMatchObject({kind:'refused',message:expect.stringMatching(/stop or pause/i)});expect(transport.status).toBe(status);expect(calls).toHaveLength(0);
  });
  it('admits paused transport without starting it',async()=>{await setup();transport.status='paused';await success();expect(transport.status).toBe('paused');});
  it.each(['actor','project','destination','variantId'])('refuses raw caller %s authority fields',async key=>{
    await setup();expect(await manage({...observation(),[key]:'arbitrary'})).toMatchObject({kind:'refused',code:'invalid'});expect(calls).toHaveLength(0);
  });
  it.each(['main','track','capture','tail','equal-owner','optional-presence'])('rejects reviewed %s drift before job/output effects',async drift=>{
    await setup();const value=await request();
    if(drift==='main')replace(p=>{p.name='Changed Main';});
    if(drift==='track')value.expectedTrack.name='Wrong source';
    if(drift==='capture')value.expectedCapture.stateSha256='f'.repeat(64);
    if(drift==='tail')value.tailTicks=1;
    if(drift==='equal-owner')replace();
    if(drift==='optional-presence'){const next=clone(current());next.tracks[sourceId].parentId=undefined;inside().projects.set(projectId,next);}
    expect(await manage(value)).toMatchObject({kind:'refused',code:'conflict'});expect(calls).toHaveLength(0);expect(service.snapshot().jobs).toHaveLength(0);
  });
  it('rechecks a queued admission without recapture',async()=>{
    await setup();const value=await request(),held=gate(),block=track(inside().mutateProject(projectId,async()=>{held.enter();await held.wait;}));await held.entered;
    const started=manage(value);replace(p=>{p.name='Changed while queued';});held.release();await block;expect(await started).toMatchObject({kind:'refused',code:'conflict'});expect(calls).toHaveLength(0);
  });
  it.each(['changed','missing-binding'])('refuses %s required media before creating a job',async kind=>{
    await setup();const value=await request();
    if(kind==='changed')await writeFile(sourcePath,Buffer.from('changed own source'));else service.registerAssetSource(Object.keys(current().assets)[0],join(root,'missing.wav'));
    expect(await manage(value)).toMatchObject({kind:'refused',message:expect.stringMatching(/media|source/i)});expect(calls).toHaveLength(0);expect(service.snapshot().jobs).toHaveLength(0);
  });
  it.each(['main','transport','path','source-bytes','equal-owner','close'])('retains output and refuses installation after %s changes during render',async drift=>{
    await setup();renderGate=gate();const id=await admitted(await request());await renderGate.entered;
    if(drift==='main')replace(p=>{p.name='Changed during render';});
    if(drift==='transport')transport.status='playing';
    if(drift==='path')service.registerAssetSource(Object.keys(current().assets)[0],join(root,'other.wav'));
    if(drift==='source-bytes')await writeFile(sourcePath,Buffer.from('changed during render'));
    if(drift==='equal-owner')replace();
    if(drift==='close')await service.close(projectId,true);
    renderGate.release();const job=await settle(id);expect(job.status).toBe('failed');expect(effects(id).installation).toBe('refused');expect(effects(id).output).toBe('rendered-unverified');
    expect(vi.mocked(journal.appendTransaction).mock.calls.filter(([,value])=>value.operations.some(op=>op.kind==='asset.add'&&op.asset.trackBounceOrigin))).toHaveLength(0);
    if(drift!=='close')noInstallation();expect(transport.status).toBe(drift==='transport'?'playing':'stopped');
  });
  it.each(['prepare','journal','trace','commit'])('guards %s-time Main replacement without stale owner overwrite',async name=>{
    await setup();stageGate={name,gate:gate()};const id=await admitted(await request());await stageGate.gate.entered;const changed=replace(p=>{p.name='Replacement at '+name;});stageGate.gate.release();await settle(id);
    expect(current()).toEqual(changed);noInstallation();expect(effects(id).installation).toBe(name==='prepare'?'refused':'uncertain');
    if(name==='prepare')expect(effects(id).output).toBe('completed-retained');
  });
  it.each(['throw-before','throw-after','wrong-destination','wrong-duration','wrong-rate','wrong-frames','wrong-format','truncated','mutate-frozen'])('records %s output failure without installation or retry',async value=>{
    await setup();mode=value;const id=await admitted(await request()),job=await settle(id);expect(job.status).toBe('failed');expect(effects(id).installation).toBe('refused');expect(effects(id).diagnostics.length).toBeGreaterThan(0);noInstallation();expect(calls).toHaveLength(1);
  });
  it('preserves full duplicate empty and long renderer warnings in the job',async()=>{
    await setup();warnings=['','same','same','literal🙂'.repeat(2000)];const result=await success();expect(result.effects.warnings).toEqual(warnings);
  });
  it('cancels during render without installation and retains the actual output state',async()=>{
    await setup();renderGate=gate();const id=await admitted(await request());await renderGate.entered;expect(service.cancelJob(id)?.status).toBe('cancelled');renderGate.release();expect((await settle(id)).status).toBe('cancelled');expect(effects(id)).toMatchObject({output:'rendered-unverified',installation:'refused'});noInstallation();
  });
  it.each(['prepare','journal','commit'])('retains actual committed effects after cancellation at admitted %s',async name=>{
    await setup();stageGate={name,gate:gate()};const id=await admitted(await request());await stageGate.gate.entered;service.cancelJob(id);stageGate.gate.release();expect((await settle(id)).status).toBe('cancelled');expect(effects(id).installation).toBe('committed');expect(current().tracks[sourceId].mute).toBe(true);
  });
  it('shares the same single installation promise for duplicate internal continuations',async()=>{
    await setup();
    const original=service.prepareTrackBounce.bind(service);vi.spyOn(service,'prepareTrackBounce').mockImplementation(async(...args)=>{admission=await original(...args);return admission;});
    const install=service.installTrackBounce.bind(service);let repeated:Promise<unknown>|undefined;
    vi.spyOn(service,'installTrackBounce').mockImplementation((source,value,hooks)=>{const first=install(source,value,hooks),second=install(source,value,hooks);expect(second).toBe(first);repeated=second;return first;});
    await success();await repeated;expect(vi.mocked(journal.appendTransaction).mock.calls.filter(([,value])=>value.operations.some(op=>op.kind==='asset.add'&&op.asset.trackBounceOrigin))).toHaveLength(1);
  });
  it('rejects a forged capture object and refuses generic live Main and branch origin writes',async()=>{
    await setup();expect(await service.installTrackBounce({ownerProjectId:projectId}as PreparedTrackBounce,{}as TrackBounceOutput,{cancelled:()=>false,admitted:()=>undefined})).toMatchObject({status:'refused'});
    const result=await success(),asset=clone(current().assets[result.effects.assetId!]);asset.id=createId('forged');
    expect(await service.apply(tx([{kind:'asset.add',asset}]),HUMAN_ACTOR)).toMatchObject({status:'conflict',conflict:{retryable:false}});
    const branch=(await service.createBranch(projectId,'Separate branch')).variantId;
    for(const item of Object.values(current().assets))if(item.kind==='checkpoint'){const path=service.getAssetSource(projectId,item.id);if(path)known.add(path);}
    expect(await service.applyBranch(branch,tx([{kind:'asset.add',asset}]),HUMAN_ACTOR)).toMatchObject({status:'conflict',conflict:{retryable:false}});
  });
  it.each(['own-undefined','inherited'])('rejects %s generic origin authority before schema normalization',async kind=>{
    await setup();const asset=clone(Object.values(current().assets)[0]);asset.id=createId('forged');
    if(kind==='own-undefined')asset.trackBounceOrigin=undefined;else Object.setPrototypeOf(asset,{trackBounceOrigin:undefined});
    expect(await service.apply(tx([{kind:'asset.add',asset}]),HUMAN_ACTOR)).toMatchObject({status:'conflict',conflict:{retryable:false}});
  });
  it.each(['project','source'])('preflights the complete %s revision budget before graph/journal effects',async kind=>{
    await setup();replace(p=>{if(kind==='project')p.revision=Number.MAX_SAFE_INTEGER;else p.tracks[sourceId].revision=Number.MAX_SAFE_INTEGER;});
    const mark=counts(),id=await admitted(await request());await settle(id);expect(effects(id).installation).toBe('failed');expect(counts()).toEqual(mark);noInstallation();
  });
  it('Undo removes all registered bounce entities restores the source and preserves the same WAV for Redo',async()=>{
    await setup();const before=current(),result=await success(5),fx=result.effects,asset=clone(current().assets[fx.assetId!]),bytes=await readFile(asset.externalPath!);
    expect(await service.undo(projectId)).toMatchObject({status:'committed'});expect(current().tracks[sourceId].mute).toBe(false);
    expect(current().tracks[fx.trackId!]).toBeUndefined();expect(current().clips[fx.clipId!]).toBeUndefined();expect(current().assets[fx.assetId!]).toBeUndefined();
    expect(current().clips).toEqual(before.clips);expect(await readFile(asset.externalPath!)).toEqual(bytes);const callCount=calls.length;
    expect(await service.redo(projectId)).toMatchObject({status:'committed'});expect(calls).toHaveLength(callCount);expect({...current().assets[asset.id],revision:asset.revision,updatedAt:asset.updatedAt,updatedBy:asset.updatedBy}).toEqual(asset);expect(current().tracks[fx.trackId!].clipIds).toEqual([fx.clipId]);
  });
  it.each(['changed','missing','same-bytes-new-inode'])('verifies %s WAV at Redo without rerender or substitute',async kind=>{
    await setup();const result=await success(),asset=current().assets[result.effects.assetId!],path=asset.externalPath!,bytes=await readFile(path);
    await service.undo(projectId);const before=current(),mark=counts(),backup=join(root,'preserved-bounce.wav');
    if(kind==='changed')await writeFile(path,Buffer.from('changed bounce'));
    else{await rename(path,backup);known.add(backup);if(kind==='same-bytes-new-inode')await writeFile(path,bytes,{flag:'wx'});}
    const redo=await service.redo(projectId);
    if(kind==='same-bytes-new-inode'){
      // Redo's recorded identity is content/geometry and its current binding; no old live descriptor is persisted.
      expect(redo.status).toBe('committed');
    }else{expect(redo.status).toBe('conflict');expect(current()).toEqual(before);expect(counts()).toEqual(mark);}
    expect(calls).toHaveLength(1);
  });
  it('refuses late Redo file drift before durable effects and retains ordinary history ordering',async()=>{
    await setup();const result=await success(),path=current().assets[result.effects.assetId!].externalPath!;await service.undo(projectId);
    stageGate={name:'prepare',gate:gate()};const redo=track(service.redo(projectId));await stageGate.gate.entered;await writeFile(path,Buffer.from('changed during Redo prepare'));stageGate.gate.release();
    expect((await redo).status).toBe('conflict');noInstallation();expect(calls).toHaveLength(1);
  });
  it('marks durable Redo drift uncertain without overwriting a changed Main or retrying it',async()=>{
    await setup();await success();await service.undo(projectId);stageGate={name:'redo-journal',gate:gate()};const redo=track(service.redo(projectId));await stageGate.gate.entered;
    const changed=replace(p=>{p.name='Changed at durable Redo';});stageGate.gate.release();expect((await redo).status).toBe('engine-error');expect(current()).toEqual(changed);
    const mark=counts();expect((await service.redo(projectId)).status).toBe('conflict');expect(counts()).toEqual(mark);noInstallation();
  });
  it('keeps ordinary original edits explicit and normal history ordering without rerender pairing',async()=>{
    await setup();const result=await success(),asset=clone(current().assets[result.effects.assetId!]);
    expect(await service.apply(tx([{kind:'track.update',trackId:sourceId,changes:{name:'Editable original',mute:false},expectedRevision:current().tracks[sourceId].revision}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
    expect(current().tracks[sourceId].mute).toBe(false);expect(current().tracks[result.effects.trackId!].mute).toBe(false);expect(current().assets[asset.id]).toEqual(asset);
    await service.undo(projectId);expect(current().tracks[sourceId].mute).toBe(true);expect(current().tracks[result.effects.trackId!]).toBeDefined();await service.undo(projectId);noInstallation();expect(calls).toHaveLength(1);
  });
  it('round-trips historical descriptive origin after owner revision/name changes and rejects corrupted or authority-bearing origin',async()=>{
    await setup();const result=await success(),asset=current().assets[result.effects.assetId!],project=clone(current());project.name='Later owner';project.revision+=10;
    expect(core.migrateProject(JSON.parse(JSON.stringify(project))).assets[asset.id].trackBounceOrigin).toEqual(asset.trackBounceOrigin);
    const schema=(core as unknown as {TrackBounceOriginSchema:{safeParse(value:unknown):{success:boolean}}}).TrackBounceOriginSchema;
    const origin=clone(asset.trackBounceOrigin!);expect(schema.safeParse({...origin,capture:{stateSha256:'1'.repeat(64)}}).success).toBe(false);
    expect(schema.safeParse({...origin,output:{...origin.output,frames:origin.output.frames+1}}).success).toBe(false);
    const bad=clone(project);bad.assets[asset.id].channels=1;expect(()=>core.validateProjectIntegrity(bad)).toThrow(/bounce origin/i);
    expect(core.validateProjectIntegrity(project)).toBeUndefined();
  });
  it('preserves a known complete installation when publish throws after live commit',async()=>{
    await setup();const ordinary=inside().publish.bind(inside());let injected=false;vi.spyOn(inside(),'publish').mockImplementation(()=>{if(!injected&&target(raw())){injected=true;throw new Error('Controlled late notification failure');}ordinary();});
    const result=await success();expect(result.effects.warnings.join('\n')).toContain('Controlled late notification failure');expect(current().tracks[sourceId].mute).toBe(true);
  });
  it('retires in-flight work on manager stop and resumes only a fresh deliberate reviewed attempt',async()=>{
    await setup();renderGate=gate();const id=await admitted(await request());await renderGate.entered;const stopping=track(manager!.stop());renderGate.release();await stopping;
    expect(service.getJob(id)?.status).toBe('cancelled');expect(effects(id).installation).toBe('refused');noInstallation();renderGate=undefined;
    expect(await manage(observation())).toMatchObject({kind:'refused',code:'unavailable'});manager!.resume();await success();expect(calls).toHaveLength(2);
  });

  it('bounds the derived track and clip names for a maximum-length eligible source',async()=>{
    await setup();replace(p=>{p.tracks[sourceId].name='x'.repeat(200);});const result=await success();
    expect(current().tracks[result.effects.trackId!].name).toHaveLength(200);expect(current().tracks[result.effects.trackId!].name.endsWith(' bounce')).toBe(true);
    expect(current().clips[result.effects.clipId!].name).toHaveLength(200);
  });
  it.each(['detector','destination-device'])('refuses a sidechain involving source as %s without rewriting routes',async kind=>{
    await setup();replace(p=>{
      const other=createTrack('audio','Other','#123456');other.routing={outputTrackId:masterId,monitor:'off'};p.tracks[other.id]=other;p.trackOrder.push(other.id);
      const owner=kind==='detector'?other.id:sourceId,device:Device={...entityBase('device'),trackId:owner,format:'builtin',builtinKind:'compressor',name:'Detector compressor',bypassed:false,degraded:false,latencySamples:0,parameters:{}};
      p.devices[device.id]=device;p.tracks[owner].deviceIds.push(device.id);
      const route={...entityBase('sidechain'),sourceTrackId:kind==='detector'?sourceId:other.id,destinationDeviceId:device.id,busIndex:0,enabled:true};p.sidechains[route.id]=route;
    });const before=current();expect(await manage(observation())).toMatchObject({kind:'refused',message:expect.stringMatching(/sidechain/i)});expect(current()).toEqual(before);expect(calls).toHaveLength(0);
  });
  it('actual offline stem bakes supported source automation and pan without copying them to the new track',async()=>{
    await setup();mode='actual';replace(p=>{
      p.tracks[sourceId].pan=0.5;
      const point={...entityBase('point'),tick:0,value:(-6.020599913279624+60)/72,curve:'hold'as const};
      const lane={...entityBase('lane'),trackId:sourceId,target:{kind:'track'as const,parameter:'gainDb'as const},points:{[point.id]:point},pointOrder:[point.id],armed:false,visible:true};
      p.automationLanes[lane.id]=lane;p.tracks[sourceId].automationLaneIds.push(lane.id);
    });
    const result=await success(),asset=current().assets[result.effects.assetId!],bake=decodeWav(await readFile(asset.externalPath!));
    expect(bake.data[0][150]).toBeCloseTo(0.125*Math.SQRT1_2,7);expect(bake.data[1][150]).toBeCloseTo(0.125,7);
    expect(current().tracks[result.effects.trackId!]).toMatchObject({pan:0,gainDb:0,automationLaneIds:[]});expect(current().tracks[sourceId].automationLaneIds).toHaveLength(1);
    outcomes.push({actualOfflineAutomationAndPan:{left:bake.data[0][150],right:bake.data[1][150],frame:150}});
  });
  it('cancellation while installation is queued prevents admission after the WAV completes',async()=>{
    await setup();renderGate=gate();const id=await admitted(await request());await renderGate.entered;
    const held=gate(),block=track(inside().mutateProject(projectId,async()=>{held.enter();await held.wait;}));await held.entered;renderGate.release();
    await until(()=>Boolean(service.getJob(id)?.message.startsWith('WAV complete.')));service.cancelJob(id);held.release();await block;
    expect((await settle(id)).status).toBe('cancelled');expect(effects(id)).toMatchObject({output:'completed-retained',installation:'refused'});noInstallation();
  });
  it('keeps an admitted journal rejection uncertain with all original entities preserved',async()=>{
    await setup();const before=current();vi.mocked(journal.appendTransaction).mockRejectedValueOnce(new Error('Controlled durable append rejection'));
    const id=await admitted(await request());await settle(id);expect(effects(id).installation).toBe('uncertain');expect(current()).toEqual(before);noInstallation();expect(calls).toHaveLength(1);
    expect(effects(id).diagnostics.map(item=>item.message).join('\n')).toContain('Controlled durable append rejection');
  });
  it('preserves ordinary peer-conflict protection when Undo would overwrite later source changes',async()=>{
    await setup();const result=await success(),peer={...HUMAN_ACTOR,id:'peer-fixture',kind:'agent'as const,name:'Peer'};
    expect(await service.apply(tx([{kind:'track.update',trackId:sourceId,changes:{name:'Peer changed source',mute:false},expectedRevision:current().tracks[sourceId].revision}],peer),peer)).toMatchObject({status:'committed'});
    const before=current();expect((await service.undo(projectId)).status).toBe('conflict');expect(current()).toEqual(before);expect(current().tracks[result.effects.trackId!]).toBeDefined();expect(calls).toHaveLength(1);
  });
});
