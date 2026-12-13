import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { createId, createProject, createTrack, entityBase, HUMAN_ACTOR, nowIso, ticksToSamples, type AIMuseProject, type AsyncJob, type AudioClip, type MediaAsset, type ProjectOperation, type ProjectTransaction, type TransportState } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { TrackBounceManager } from '../../src/main/track-bounce';
import { TrackBounceRequestSchema, TrackBounceEffectsSchema, type TrackBounceResponse, type TrackBounceRequest } from '../../src/common/track-bounce';
import { encodeFloat32Wav } from '../../src/main/wav';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import type { BounceUiSeed, BounceUiState } from './track-bounce-harness';
type Gate={entered:Promise<void>;enter():void;wait:Promise<void>;release():void};
type Control=Gate&{action:'review'|'bounce';mode:string;hold:boolean;used:boolean};
type Call={request:unknown;undefinedPaths:string[][];stored?:TrackBounceResponse;delivered?:unknown;phase:string;qualification?:string};
type Internals={projects:Map<string,AIMuseProject>;jobs:Map<string,AsyncJob>};
type Scene={
  page:Page;info:TestInfo;root:string;service:ProjectService;manager:TrackBounceManager;projectId:string;sourceId:string;otherId:string;masterId:string;assetId:string;seed:BounceUiSeed;
  calls:Call[];sideCalls:unknown[];changes:unknown[];renderInputs:unknown[];known:Set<string>;pending:Promise<unknown>[];controls:Control[];
  renderGate?:Gate;installGate?:Gate;effects:Record<string,number>;beforeEffects:Record<string,number>;initialMain:AIMuseProject;live:boolean;warnings:string[];transport:TransportState;
};
declare global{interface Window{
  __bounceUiManage(value:unknown,undefinedPaths:string[][]):Promise<unknown>;__bounceUiCancel(id:string):Promise<unknown>;
  __bounceUiReplies:number;__bounceUiRequests:number;__bounceUiUnexpected:string[];__bounceUiAudio:{kind:string;url?:string;id?:string}[];
  __bounceHashHold:boolean;__bounceHashEntered:number;__bounceHashReleases:(()=>void)[];
}}
let server:ViteDevServer,url:string;
const scenes=new Map<string,Scene[]>(),clone=<T,>(value:T):T=>structuredClone(value);
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const meta=async(path:string)=>{const bytes=await readFile(path);return{path,bytes:bytes.length,sha256:hash(bytes)};};
const inside=(s:Scene)=>s.service as unknown as Internals;
const current=(s:Scene)=>s.service.getProject(s.projectId)!;
const button=(s:Scene,name:string)=>s.page.getByRole('button',{name,exact:true});
const action=(s:Scene)=>s.page.getByRole('region',{name:'Selected track bounce',exact:true});
const status=(s:Scene)=>s.page.getByRole('status',{name:'Track bounce request',exact:true});
const report=(s:Scene)=>s.page.getByRole('region',{name:'Track bounce report',exact:true});
const origin=(s:Scene)=>s.page.locator('details.track-bounce-origin');
const tx=(s:Scene,operations:ProjectOperation[]):ProjectTransaction=>({id:createId('tx'),clientOperationId:createId('op'),projectId:s.projectId,actor:HUMAN_ACTOR,label:'Track bounce UI adjacent edit',createdAt:nowIso(),checkpointPolicy:'none',operations});
const shapeFields=[['parentId'],['compPlaybackEnabled'],...['outputTrackId','inputDeviceId','inputChannels','midiInputDeviceId','midiOutputDeviceId'].map(key=>['routing',key])];
function missingValues(value:unknown):string[][]{
  if(!value||typeof value!=='object')return[];
  return shapeFields.filter(path=>{let cursor=value as Record<string,unknown>;for(const key of path.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=='object')return false;cursor=cursor[key]as Record<string,unknown>;}return Object.hasOwn(cursor,path.at(-1)!)&&cursor[path.at(-1)!]===undefined;});
}
function restore(value:unknown,paths:string[][]):void{
  if(!value||typeof value!=='object')return;
  for(const path of paths){if(!shapeFields.some(allowed=>JSON.stringify(allowed)===JSON.stringify(path)))throw new Error('Invalid fixture shape metadata');let cursor=value as Record<string,unknown>;for(const key of path.slice(0,-1))cursor=cursor[key]as Record<string,unknown>;cursor[path.at(-1)!]=undefined;}
}
function gate():Gate{let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;}),wait=new Promise<void>(resolve=>{release=resolve;});return{entered,enter,wait,release};}
function control(s:Scene,action:'review'|'bounce',mode='normal',hold=false){const c={...gate(),action,mode,hold,used:false};s.controls.push(c);return c;}
async function until(predicate:()=>boolean){const end=Date.now()+5000;while(!predicate()){if(Date.now()>end)throw new Error('Bounce UI continuation did not settle.');await new Promise<void>(resolve=>setTimeout(resolve,2));}}
function state(s:Scene):BounceUiState{return{project:current(s),jobs:s.service.snapshot().jobs,transportStatus:s.transport.status};}
async function push(s:Scene,value=state(s)){
  const own=Object.values(value.project.tracks).map(track=>({id:track.id,paths:missingValues(track)})).filter(row=>row.paths.length);
  await s.page.evaluate(({value,own})=>{for(const row of own)for(const path of row.paths){let cursor=value.project.tracks[row.id]as unknown as Record<string,unknown>;for(const key of path.slice(0,-1))cursor=cursor[key]as Record<string,unknown>;cursor[path.at(-1)!]=undefined;}window.__bounceUiHarness.state(value);},{value,own});
  await expect.poll(async()=>JSON.stringify((await s.page.evaluate(()=>window.__bounceUiHarness.get())).project)).toBe(JSON.stringify(value.project));
}
async function replace(s:Scene,edit:(project:AIMuseProject)=>void,publish=true){const project=clone(current(s));edit(project);inside(s).projects.set(project.id,project);s.changes.push({kind:'Explicit owned Main fixture substitution',sha256:hash(JSON.stringify(project))});if(publish)await push(s);return project;}
async function review(s:Scene,tail='0'){await s.page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill(tail);await button(s,'Review track bounce').click();await expect(status(s)).toContainText('Review ready.');}
async function settled(s:Scene){await until(()=>(s.manager as unknown as {tasks:Map<string,unknown>}).tasks.size===0);return s.service.snapshot().jobs;}
async function submitReviewedBounce(s:Scene) {
  await button(s,'Bounce to new audio track and mute original').click();
  // An empty task map can mean the request has not reached the manager yet.
  await expect(status(s)).toContainText('Bounce job accepted.');
  await settled(s);
}
async function complete(s:Scene,tail='0'){await review(s,tail);await submitReviewedBounce(s);await push(s);}
async function jobs(s:Scene){await button(s,'Show bounce Jobs').click();await expect(s.page.getByRole('region',{name:'Jobs',exact:true})).toBeVisible();}
async function media(s:Scene){await button(s,'Show bounce Media').click();await expect(s.page.getByRole('button',{name:'Import',exact:true})).toHaveCount(1);}
async function noAutomaticActions(s:Scene){
  expect(await s.page.evaluate(()=>window.__bounceUiUnexpected)).toEqual([]);expect(await s.page.evaluate(()=>window.__bounceUiAudio)).toEqual([]);
  const value=await s.page.evaluate(()=>window.__bounceUiHarness.get());expect(value.actions.apply+value.actions.place+value.actions.import+value.actions.renderMain).toBe(0);expect(s.effects.start).toBe(0);
}
test.beforeAll(async () => {
  test.setTimeout(90_000);
  server = await createServer({
    configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Bounce UI server did not bind.');
  url = 'http://127.0.0.1:' + address.port;
  // Compile the inspector's module graph before the first navigation.
  await server.warmupRequest('/tests/renderer-browser/track-bounce-harness.tsx');
  await server.waitForRequestsIdle();
});
test.afterAll(async()=>{await server.close();});
test.afterEach(async({page},info)=>{
  void page;const all=scenes.get(info.testId)??[];
  for(const s of all){s.live=false;await s.page.evaluate(()=>{window.__bounceUiHarness?.mount(false);window.__bounceHashHold=false;for(const release of window.__bounceHashReleases.splice(0))release();}).catch(()=>undefined);}
  const stopping=all.map(s=>s.manager.stop());for(const s of all){for(const c of s.controls)c.release();s.renderGate?.release();s.installGate?.release();}
  await Promise.allSettled([...all.flatMap(s=>s.pending),...stopping]);
  const subjects:{path:string;bytes:number;sha256:string}[]=[],absent:string[]=[],results:unknown[]=[];
  for(const s of all){
    await s.page.waitForFunction(count=>window.__bounceUiReplies===count,s.calls.length,{timeout:3000}).catch(cause=>s.changes.push({kind:'Client drain unavailable',reason:String(cause)}));
    const client=await s.page.evaluate(()=>({harness:window.__bounceUiHarness.get(),unexpected:window.__bounceUiUnexpected,audio:window.__bounceUiAudio,replies:window.__bounceUiReplies,requests:window.__bounceUiRequests,hashes:window.__bounceHashEntered})).catch(cause=>({unavailable:String(cause)}));
    const path=join(s.root,'input-and-result.json');await writeFile(path,JSON.stringify({seed:s.seed,initialMain:s.initialMain,finalState:state(s),calls:s.calls,sideCalls:s.sideCalls,changes:s.changes,renderInputs:s.renderInputs,beforeEffects:s.beforeEffects,finalEffects:s.effects,client},null,2)+'\n',{flag:'wx'});s.known.add(path);
    for(const file of s.known){try{subjects.push(await meta(file));}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;absent.push(file);}}
    results.push({root:s.root,calls:s.calls.length,client});expect(s.effects.start).toBe(0);
  }
  await info.attach('track-bounce-profile-subjects.json',{body:Buffer.from(JSON.stringify({subjects,absent},null,2)),contentType:'application/json'});
  await info.attach('track-bounce-case-result.json',{body:Buffer.from(JSON.stringify({results,errors:info.errors,qualification:'Actual Inspector/TrackProperties/entity commands/project name/Jobs/useJobActions/Media with674 service+producer. Controlled exact-sized valid WAV and inert graph/journal/trace/transport; browser Audio recorder only. Synthetic response/subject/job mutations labelled downstream UI robustness after actual review/admission. Bounded318px component panels in a document wrapper/headless only; no native window/AT/scaling/acoustic/crash durability/IPC/formal/provider/build/package/consumer/publication or old backend97 replay. Retire UI/dispatch then stop/release/drain before exact named output hashes; raw payloads opaque.'},null,2)),contentType:'application/json'});
});
async function createScene(page:Page,info:TestInfo,options:{long?:boolean;warnings?:string[];ownUndefined?:boolean}={}):Promise<Scene>{
  const all=scenes.get(info.testId)??[],root=info.outputPath('profile-'+all.length);await mkdir(root,{recursive:true});
  const effects:Record<string,number>={start:0,prepare:0,commitGraph:0,abort:0,sync:0,clear:0,recover:0,append:0,snapshot:0,compact:0,remove:0,trace:0};
  const audio=new AudioEngineController(),transport=audio.snapshot();
  Object.assign(audio,{snapshot:()=>clone(transport),start:async()=>{effects.start++;throw new Error('Native start forbidden.');},
    prepareProject:async(project:AIMuseProject)=>{effects.prepare++;if(Object.values(project.assets).some(asset=>asset.trackBounceOrigin)&&s.installGate){s.installGate.enter();await s.installGate.wait;}return{graphRevision:project.revision};},
    commitPreparedProject:async(project?:AIMuseProject)=>{effects.commitGraph++;return{graphRevision:project?.revision??0};},abortPreparedProject:async()=>{effects.abort++;},
    synchronizeProject:async(project:AIMuseProject)=>{effects.sync++;return{graphRevision:project.revision};},clearProject:async()=>{effects.clear++;}});
  const journal=new RecoveryJournal(join(root,'recovery'));Object.assign(journal,{recover:async()=>{effects.recover++;return[];},appendTransaction:async()=>{effects.append++;},appendSnapshot:async()=>{effects.snapshot++;},compact:async()=>{effects.compact++;},remove:async()=>{effects.remove++;}});
  const trace=new TransactionTraceStore(join(root,'trace'));Object.assign(trace,{append:async()=>{effects.trace++;}});
  const service=new ProjectService({appVersion:'bounce-ui-source-fixture',checkpointRoot:join(root,'checkpoints'),journal,trace,audio});
  await service.initialize();await service.create({kind:'song',name:'Bounce Main',sampleRate:48000});const projectId=service.getActiveProjectId()!;
  const project=createProject('song',options.long?('Main <literal> é &🙂 '+'long name '.repeat(25)).slice(0,200):'Main <literal> é &🙂');project.id=projectId;project.createdAt=service.getProject(projectId)!.createdAt;
  const sourceId=project.trackOrder[0],masterId=project.trackOrder[1],source=project.tracks[sourceId];source.kind='audio';source.name=options.long?('Source <img src=x> é &🙂 '+'long source '.repeat(25)).slice(0,200):'Source <img src=x> é &🙂';source.routing.monitor='off';if(options.ownUndefined)source.parentId=undefined;
  const other=createTrack('audio','Other eligible source','#123456');other.routing={outputTrackId:masterId,monitor:'off'};project.tracks[other.id]=other;project.trackOrder.splice(1,0,other.id);
  const path=join(root,'source.wav'),bytes=encodeFloat32Wav([new Float32Array(400).fill(0.25),new Float32Array(400).fill(0.25)],48000);await writeFile(path,bytes,{flag:'wx'});
  const asset:MediaAsset={...entityBase('asset'),kind:'audio',name:'Old source.wav',mimeType:'audio/wav',sha256:hash(bytes),byteLength:bytes.length,storage:'managed-cache',externalPath:path,sampleRate:48000,channels:2,durationSamples:400,source:'import'};project.assets[asset.id]=asset;
  const clip:AudioClip={...entityBase('clip'),kind:'audio',name:'Source phrase',trackId:sourceId,color:source.color,startTick:4,durationTicks:4,muted:false,gainDb:0,fadeIn:{durationTicks:0,curve:'linear'},fadeOut:{durationTicks:0,curve:'linear'},loopEnabled:false,assetId:asset.id,sourceStartSample:0,sourceDurationSamples:100,transposeSemitones:0,stretchMode:'repitch',reverse:false,warpMarkers:[]};
  project.clips[clip.id]=clip;source.clipIds=[clip.id];const muted={...clone(clip),id:createId('clip'),name:'Later muted region',startTick:8,durationTicks:8,muted:true};project.clips[muted.id]=muted;source.clipIds.push(muted.id);
  const otherClip={...clone(clip),id:createId('clip'),trackId:other.id,name:'Other later project content',startTick:100,durationTicks:8};project.clips[otherClip.id]=otherClip;other.clipIds=[otherClip.id];
  (service as unknown as Internals).projects.set(projectId,project);service.registerAssetSource(asset.id,path);
  const manager=new TrackBounceManager({root:join(root,'managed','track-bounces'),projects:service,render:async(captured,destination,sourceTrackId,endTick)=>{
    if(!s?.live)throw new Error('Fixture dispatch retired.');s.known.add(destination);s.renderInputs.push({project:clone(captured),destination,sourceTrackId,endTick,frozen:Object.isFrozen(captured)&&Object.isFrozen(captured.tracks[sourceTrackId])});
    if(s.renderGate){s.renderGate.enter();await s.renderGate.wait;}const frames=ticksToSamples(captured,endTick),wav=encodeFloat32Wav([new Float32Array(frames).fill(0.125),new Float32Array(frames).fill(-0.25)],captured.settings.sampleRate);await writeFile(destination,wav,{flag:'wx'});
    return{destination,durationSamples:frames,warnings:s.warnings.slice()};
  }});
  const s:Scene={page,info,root,service,manager,projectId,sourceId,otherId:other.id,masterId,assetId:asset.id,seed:{project:service.getProject(projectId)!,jobs:[],transportStatus:transport.status,sourceId},calls:[],sideCalls:[],changes:[{kind:'Explicit owned valid audio Main fixture with later unrelated content;674 producer is real, controlled renderer does no acoustic claim.'}],renderInputs:[],known:new Set([path]),pending:[],controls:[],effects,beforeEffects:clone(effects),initialMain:service.getProject(projectId)!,live:true,warnings:options.warnings??[],transport};
  const scene=s;all.push(scene);scenes.set(info.testId,all);scene.seed.undefinedTrackFields=Object.values(project.tracks).map(track=>({id:track.id,paths:missingValues(track)})).filter(row=>row.paths.length);
  await page.exposeFunction('__bounceUiGetState',()=>state(scene));
  await page.exposeFunction('__bounceUiCancel',(id:string)=>{const result=service.cancelJob(id);scene.sideCalls.push({action:'cancelJob',id,result});return result;});
  await page.exposeFunction('__bounceUiManage',(value:unknown,undefinedPaths:string[][])=>{
    const promise=(async()=>{
      if(!scene.live)throw new Error('Fixture dispatch retired.');const packet=clone(value)as TrackBounceRequest;restore(packet.expectedTrack,undefinedPaths);
      const call:Call={request:clone(packet),undefinedPaths,phase:'received'};scene.calls.push(call);const c=scene.controls.find(c=>!c.used&&c.action===packet.action);if(c)c.used=true;
      const result=await manager.manage(packet);call.stored=clone(result);call.phase='server-settled';let delivered:unknown=clone(result);
      if(c&&c.mode!=='normal'){
        call.qualification='Synthetic '+c.mode+' response delivery after actual server review/admission; no producer fault/rollback claim.';
        if(c.mode==='extra')delivered={...result,unexpected:'PRIVATE'};
        else if(c.mode==='empty-job'&&result.kind==='job')delivered={...result,jobId:''};
        else if(c.mode==='malformed')delivered={kind:'job',jobId:123};
        else if(c.mode.startsWith('refused-'))delivered={kind:'refused',code:c.mode.slice(8),message:'Captured server restriction <img src=x> &🙂'};
        else if(result.kind==='ready'){
          const wrong=clone(result);
          if(c.mode==='wrong-source')wrong.subject.source.name='Different returned source';
          if(c.mode==='wrong-cutoff'){wrong.subject.scope.contentEndTick++;wrong.subject.scope.endTick++;wrong.subject.scope.frames++;}
          if(c.mode==='wrong-settings')wrong.subject.settings.sampleRate=44100;
          if(c.mode==='wrong-hash')wrong.subject.mainSha256='f'.repeat(64);
          delivered=wrong;
        }
      }
      call.delivered=clone(delivered);if(c){c.enter();if(c.hold)await c.wait;if(c.mode==='throw'){call.phase='rejected';throw new Error('PRIVATE lost delivery');}}
      call.phase='returned';return delivered;
    })();scene.pending.push(promise);return promise;
  });
  await page.addInitScript((seed:BounceUiSeed)=>{
    for(const row of seed.undefinedTrackFields??[])for(const path of row.paths){let cursor=seed.project.tracks[row.id]as unknown as Record<string,unknown>;for(const key of path.slice(0,-1))cursor=cursor[key]as Record<string,unknown>;cursor[path.at(-1)!]=undefined;}
    window.__bounceUiSeed=seed;window.__bounceUiReplies=0;window.__bounceUiRequests=0;window.__bounceUiUnexpected=[];window.__bounceUiAudio=[];
    window.__bounceHashHold=false;window.__bounceHashEntered=0;window.__bounceHashReleases=[];
    const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(algorithm,data)=>{const result=await digest(algorithm,data);window.__bounceHashEntered++;if(window.__bounceHashHold)await new Promise<void>(resolve=>window.__bounceHashReleases.push(resolve));return result;};
    class InertAudio{loop=false;onended:(()=>void)|null=null;onerror:(()=>void)|null=null;constructor(public src=''){window.__bounceUiAudio.push({kind:'construct',url:src});}async play(){window.__bounceUiAudio.push({kind:'play',url:this.src});}pause(){window.__bounceUiAudio.push({kind:'pause',url:this.src});}}
    window.Audio=InertAudio as unknown as typeof Audio;
    const own=(value:unknown)=>{
      if(!value||typeof value!=='object')return[]as string[][];
      const fields=[['parentId'],['compPlaybackEnabled'],...['outputTrackId','inputDeviceId','inputChannels','midiInputDeviceId','midiOutputDeviceId'].map(key=>['routing',key])];
      return fields.filter(path=>{let cursor=value as Record<string,unknown>;for(const key of path.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=='object')return false;cursor=cursor[key]as Record<string,unknown>;}return Object.hasOwn(cursor,path.at(-1)!)&&cursor[path.at(-1)!]===undefined;});
    };
    const partial={
      manageTrackBounce:async(value:TrackBounceRequest)=>{window.__bounceUiRequests++;try{return await window.__bounceUiManage(value,own(value.expectedTrack));}finally{window.__bounceUiReplies++;}},
      cancelJob:async(id:string)=>{const result=await window.__bounceUiCancel(id);window.__bounceUiHarness.state(await window.__bounceUiGetState());return result;},
      mediaUrl:(_projectId:string,id:string)=>{window.__bounceUiAudio.push({kind:'url',id});return'about:blank#inert-'+id;},
    };
    window.aimuse=new Proxy(partial,{get(target,key){if(key in target)return target[key as keyof typeof target];if(key==='then')return undefined;return()=>{window.__bounceUiUnexpected.push(String(key));throw new Error('Unexpected action '+String(key));};}})as unknown as AIMuseDesktopAPI;
  },scene.seed);
  const route='/__track-bounce-fixture',html=await server.transformIndexHtml(route,'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/track-bounce-harness.tsx"></script></body></html>');
  await page.route('**'+route,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto(url+route);await page.waitForFunction(()=>Boolean(window.__bounceUiHarness));return scene;
}

test('[675 baseline] exposes deliberate track Review in the actual Main Inspector',async({page},info)=>{
  const s=await createScene(page,info);await expect(page.getByRole('group',{name:'Track properties',exact:true})).toBeVisible();expect(s.calls).toHaveLength(0);
  await expect(button(s,'Review track bounce')).toHaveCount(1);
});
test('requires authored zero tail and explicit Review then one atomic actual bounce without automatic actions',async({page},info)=>{
  const s=await createScene(page,info);expect(s.calls).toHaveLength(0);await expect(button(s,'Review track bounce')).toBeDisabled();await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);
  await expect(action(s)).toContainText('one undoable action');await expect(action(s)).toContainText('unmuting it can play both tracks');await noAutomaticActions(s);
  await review(s);await expect(action(s)).toContainText('Zero extra tail was selected');await expect(action(s)).toContainText('Any effect decay beyond the final cutoff is cut.');
  await expect(action(s).locator('img')).toHaveCount(0);await expect(button(s,'Bounce to new audio track and mute original')).toBeEnabled();
  await button(s,'Bounce to new audio track and mute original').click();await expect(status(s)).toContainText('Bounce job accepted.');await settled(s);
  expect(s.calls).toHaveLength(2);const request=TrackBounceRequestSchema.parse(s.calls[1].request);expect(request.action).toBe('bounce');
  expect(Object.keys(request).sort()).toEqual(['action','expectedCapture','expectedMainSha256','expectedProject','expectedTrack','tailTicks']);expect(request.expectedTrack).toEqual(s.initialMain.tracks[s.sourceId]);expect(request.expectedMainSha256).toBe(hash(JSON.stringify(s.initialMain)));
  const after=current(s),added=Object.values(after.assets).filter(asset=>asset.trackBounceOrigin);expect(added).toHaveLength(1);
  const track=after.tracks[after.trackOrder[1]];expect(after.trackOrder).toEqual([s.sourceId,track.id,s.otherId,s.masterId]);expect(track).toMatchObject({kind:'audio',gainDb:0,pan:0,deviceIds:[],automationLaneIds:[],routing:{monitor:'off',outputTrackId:s.masterId}});
  expect(after.tracks[s.sourceId].mute).toBe(true);expect(after.tracks[s.masterId]).toEqual(s.initialMain.tracks[s.masterId]);expect(s.renderInputs).toMatchObject([{sourceTrackId:s.sourceId,endTick:16,frozen:true}]);
  expect((await page.evaluate(()=>window.__bounceUiHarness.get())).mode).toBe('inspector');await noAutomaticActions(s);
});
test('shows the resolved complete source range plus explicit tail instead of unrelated project or selection end',async({page},info)=>{
  const s=await createScene(page,info);await page.evaluate(id=>window.__bounceUiHarness.selection({trackIds:[id],clipIds:[],startTick:900,endTick:999}),s.sourceId);await review(s,'12');
  const data=action(s).getByLabel('Captured track bounce subject',{exact:true});await expect(data.getByText('Content end tick',{exact:true}).locator('..').locator('dd')).toHaveText('16');await expect(data.getByText('Final cutoff tick',{exact:true}).locator('..').locator('dd')).toHaveText('28');await expect(data.getByText('Captured render frames',{exact:true}).locator('..').locator('dd')).toHaveText('700');
  await submitReviewedBounce(s);expect(s.renderInputs).toMatchObject([{endTick:28}]);await noAutomaticActions(s);
});
test('withholds Review for an invalid authored tail until corrected', async ({ page }, info) => {
  const s = await createScene(page, info);
  const input = page.getByRole('textbox', { name: 'Bounce tail ticks', exact: true });
  await input.fill('1e3');
  await expect(button(s, 'Review track bounce')).toBeDisabled();
  await expect(button(s, 'Bounce to new audio track and mute original')).toHaveCount(0);
  await input.fill('0');
  await expect(button(s, 'Review track bounce')).toBeEnabled();
  expect(s.calls).toHaveLength(0);
  await noAutomaticActions(s);
});
for(const selection of ['multiple tracks','clip selection','master'])test('offers no track bounce for '+selection,async({page},info)=>{
  const s=await createScene(page,info),value=selection==='multiple tracks'?{trackIds:[s.sourceId,s.otherId],clipIds:[]}:selection==='clip selection'?{trackIds:[s.sourceId],clipIds:[s.initialMain.tracks[s.sourceId].clipIds[0]]}:{trackIds:[s.masterId],clipIds:[]};
  await page.evaluate(value=>window.__bounceUiHarness.selection(value),value);await expect(action(s)).toHaveCount(0);expect(s.calls).toHaveLength(0);await noAutomaticActions(s);
});
for(const transport of ['playing','recording']as const)test('requires stopped or paused observed '+transport+' transport without stopping it',async({page},info)=>{
  const s=await createScene(page,info);s.transport.status=transport;await push(s);await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await expect(button(s,'Review track bounce')).toBeDisabled();
  await expect(action(s)).toContainText('Transport is never stopped automatically');expect(s.transport.status).toBe(transport);expect(s.calls).toHaveLength(0);await noAutomaticActions(s);
});
test('shows a useful authoritative source restriction without creating a job or rewriting the source',async({page},info)=>{
  const s=await createScene(page,info);await replace(s,p=>{p.tracks[s.sourceId].routing.monitor='auto';});await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await button(s,'Review track bounce').click();
  await expect(status(s)).toContainText('monitor off');expect(s.calls).toHaveLength(1);expect(s.service.snapshot().jobs).toHaveLength(0);expect(current(s).tracks[s.sourceId].routing.monitor).toBe('auto');await noAutomaticActions(s);
});
test('preserves own undefined track fields across the fixture binding and actual producer admission',async({page},info)=>{
  const s=await createScene(page,info,{ownUndefined:true});await complete(s);
  for(const call of s.calls){expect(call.undefinedPaths).toContainEqual(['parentId']);expect(Object.hasOwn((call.request as TrackBounceRequest).expectedTrack,'parentId')).toBe(true);}
  expect(Object.values(current(s).assets).filter(asset=>asset.trackBounceOrigin)).toHaveLength(1);await noAutomaticActions(s);
});
for(const drift of ['Main','source record','own optional presence','transport'])test('withholds Bounce after observed '+drift+' changes without recapture',async({page},info)=>{
  const s=await createScene(page,info);await review(s);
  if(drift==='Main')await replace(s,p=>{p.lyrics='Observed changed complete Main';});
  else if(drift==='source record')await replace(s,p=>{p.tracks[s.sourceId].gainDb=-3;});
  else if(drift==='own optional presence')await replace(s,p=>{p.tracks[s.sourceId].parentId=undefined;});
  else{s.transport.status='playing';await push(s);}
  await expect(button(s,'Bounce to new audio track and mute original')).toBeDisabled();await expect(action(s)).toContainText('review is no longer current');expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('retires the old review when the authored tail changes and requires a new explicit Review',async({page},info)=>{
  const s=await createScene(page,info);await review(s);await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('5');await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);
  expect(s.calls).toHaveLength(1);await button(s,'Review track bounce').click();await expect(status(s)).toContainText('Review ready.');expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
test('captures Main and source before hashing and sends no Review if they change during the hash await',async({page},info)=>{
  const s=await createScene(page,info);await page.evaluate(()=>{window.__bounceHashHold=true;});await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await button(s,'Review track bounce').click();await page.waitForFunction(()=>window.__bounceHashEntered===3);
  await replace(s,p=>{p.name='Changed before hash returned';});await page.evaluate(()=>{window.__bounceHashHold=false;for(const release of window.__bounceHashReleases.splice(0))release();});
  await expect(status(s)).toContainText('changed');expect(s.calls).toHaveLength(0);await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);await noAutomaticActions(s);
});
test('rejects a late real Review response after complete Main changes without accepting a fresh observation',async({page},info)=>{
  const s=await createScene(page,info),c=control(s,'review','normal',true);await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await button(s,'Review track bounce').click();await c.entered;
  await replace(s,p=>{p.tempoEvents[p.tempoOrder[0]].bpm=91;});c.release();await expect(status(s)).toContainText('changed during review');await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('retires late Review across selection A to B to A and leaves the fresh draft empty',async({page},info)=>{
  const s=await createScene(page,info),c=control(s,'review','normal',true);await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await button(s,'Review track bounce').click();await c.entered;
  await page.evaluate(id=>window.__bounceUiHarness.selection({trackIds:[id],clipIds:[]}),s.otherId);await expect(action(s)).toContainText('Other eligible source');
  await page.evaluate(id=>window.__bounceUiHarness.selection({trackIds:[id],clipIds:[]}),s.sourceId);await expect(page.getByRole('textbox',{name:'Bounce tail ticks',exact:true})).toHaveValue('');c.release();
  await expect.poll(()=>s.calls[0].phase).toBe('returned');await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);await expect(status(s)).toHaveText('');expect(s.calls).toHaveLength(1);
});
for(const mode of ['wrong-source','wrong-cutoff','wrong-settings','wrong-hash'])test('refuses a schema-valid '+mode+' Review delivery without enabling Bounce',async({page},info)=>{
  const s=await createScene(page,info);control(s,'review',mode);await page.getByRole('textbox',{name:'Bounce tail ticks',exact:true}).fill('0');await button(s,'Review track bounce').click();
  await expect(status(s)).toContainText('did not match');await expect(button(s,'Bounce to new audio track and mute original')).toHaveCount(0);expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('admits at most one Bounce across repeated clicks double-click detail IME and keyboard repeats',async({page},info)=>{
  const s=await createScene(page,info);await review(s);const c=control(s,'bounce','normal',true),target=button(s,'Bounce to new audio track and mute original');
  await target.dispatchEvent('keydown',{key:'Enter',isComposing:true,keyCode:229});await target.dispatchEvent('click',{detail:2});expect(s.calls).toHaveLength(1);
  await target.evaluate(element=>{for(let i=0;i<4;i++)element.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));element.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',repeat:true}));});
  await c.entered;expect(s.calls).toHaveLength(2);await expect(target).toBeDisabled();c.release();await expect(status(s)).toContainText('Bounce job accepted.');await settled(s);expect(s.calls).toHaveLength(2);
  await expect(target).toBeDisabled();await noAutomaticActions(s);
});
for (const delivery of ['extra', 'throw', 'refused-conflict']) test('keeps '+delivery+' Bounce acknowledgement unconfirmed without retrying admitted work',async({page},info)=>{
  const s=await createScene(page,info);await review(s);control(s,'bounce',delivery);await button(s,'Bounce to new audio track and mute original').click();
  await expect(status(s)).toContainText('Check Main and Jobs');await expect(button(s,'Bounce to new audio track and mute original')).toBeDisabled();await settled(s);
  expect(s.calls).toHaveLength(2);expect(Object.values(current(s).assets).filter(asset=>asset.trackBounceOrigin)).toHaveLength(1);
  await expect(action(s).locator('img')).toHaveCount(0);await noAutomaticActions(s);
});
test('describes an admitted job after its own Main commit without claiming the old review is current',async({page},info)=>{
  const s=await createScene(page,info);await review(s);const c=control(s,'bounce','normal',true);await button(s,'Bounce to new audio track and mute original').click();await c.entered;await settled(s);await push(s);c.release();
  await expect(status(s)).toContainText('Bounce job accepted.');await expect(action(s)).toContainText('review is no longer current');await expect(button(s,'Bounce to new audio track and mute original')).toBeDisabled();expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
for(const retirement of ['selection roundtrip','Inspector roundtrip','unmount'])test('retires a pending Bounce receipt across '+retirement+' without cancelling or replaying it',async({page},info)=>{
  const s=await createScene(page,info);await review(s);const c=control(s,'bounce','normal',true);await button(s,'Bounce to new audio track and mute original').click();await c.entered;
  if(retirement==='selection roundtrip'){
    await page.evaluate(id=>window.__bounceUiHarness.selection({trackIds:[id],clipIds:[]}),s.otherId);await expect(action(s)).toContainText('Other eligible source');await page.evaluate(id=>window.__bounceUiHarness.selection({trackIds:[id],clipIds:[]}),s.sourceId);
  }else if(retirement==='Inspector roundtrip'){await jobs(s);await button(s,'Show track Inspector').click();}
  else{await page.evaluate(()=>window.__bounceUiHarness.mount(false));await expect(action(s)).toHaveCount(0);await page.evaluate(()=>window.__bounceUiHarness.mount(true));}
  await expect(page.getByRole('textbox',{name:'Bounce tail ticks',exact:true})).toHaveValue('');c.release();await expect.poll(()=>s.calls[1].phase).toBe('returned');await settled(s);
  await expect(status(s)).toHaveText('');expect(s.calls).toHaveLength(2);expect(s.sideCalls).toHaveLength(0);expect(Object.values(current(s).assets).filter(asset=>asset.trackBounceOrigin)).toHaveLength(1);await noAutomaticActions(s);
});

for(const installation of ['not-started','refused','failed','committed','uncertain']as const)test('renders distinct '+installation+' installation and output phases as data rather than terminal assumptions',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const job=clone(s.service.snapshot().jobs[0]),result=TrackBounceEffectsSchema.parse(job.result);
  const outputs={ 'not-started':'not-started',refused:'rendered-unverified',failed:'may-be-partial',committed:'completed-retained',uncertain:'completed-retained'}as const;
  result.installation=installation;result.output=outputs[installation];result.reason='Literal phase '+installation+' <img src=x> &🙂';job.result=result;job.status=installation==='committed'?'cancelled':'failed';job.message='Data-only downstream '+installation+' report';inside(s).jobs.set(job.id,job);s.changes.push({kind:'Synthetic downstream descriptive job phase',installation});
  await push(s);await jobs(s);await expect(report(s)).toContainText(result.reason);
  const descriptions={'not-started':'installation has not started',refused:'Installation was refused',failed:'Installation failed',committed:'were installed and the original was muted',uncertain:'Installation is unconfirmed and may have committed'};
  await expect(report(s)).toContainText(descriptions[installation]);if(installation==='committed')await expect(report(s)).toContainText('job remains cancelled');
  await expect(report(s).locator('img')).toHaveCount(0);expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
for(const invalid of ['owner','kind','phase'])test('withholds misleading track attribution for invalid '+invalid+' job data',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const job=clone(s.service.snapshot().jobs[0]);
  if(invalid==='owner')job.projectId='foreign-project';else if(invalid==='kind')job.kind='analysis';else(job.result as {installation:string}).installation='approved-as-recovery';
  inside(s).jobs.set(job.id,job);s.changes.push({kind:'Synthetic invalid downstream job record',invalid});await push(s);await jobs(s);
  await expect(page.getByText('Track bounce details are unavailable. Check current Main and Jobs before a new deliberate attempt.',{exact:true})).toBeVisible();await expect(report(s)).toHaveCount(0);await noAutomaticActions(s);
});
test('retains complete duplicate empty and long warnings and diagnostics with local pages and full strict JSON',async({page},info)=>{
  const warnings=['','duplicate','duplicate',...Array.from({length:7},(_,i)=>'Warning '+i),'last🙂<img>'.repeat(1500)];
  const s=await createScene(page,info,{warnings});await complete(s);const job=clone(s.service.snapshot().jobs[0]),result=TrackBounceEffectsSchema.parse(job.result);
  result.diagnostics=Array.from({length:10},(_,i)=>({stage:'settlement'as const,message:i===0?'':i===1?'same':i===2?'same':'Diagnostic '+i+'🙂'.repeat(100)}));job.result=result;inside(s).jobs.set(job.id,job);s.changes.push({kind:'Synthetic downstream complete diagnostic data, actual renderer warnings retained'});
  await push(s);await jobs(s);await expect(report(s).getByText('Empty message',{exact:true})).toHaveCount(2);await expect(report(s).getByText('duplicate',{exact:true})).toHaveCount(2);
  await report(s).getByRole('button',{name:'Next track bounce warnings',exact:true}).click();await expect(report(s).getByLabel('Complete track bounce warnings',{exact:true})).toContainText(warnings.at(-1)!);
  await report(s).getByRole('button',{name:'Next track bounce diagnostics',exact:true}).click();await expect(report(s).getByLabel('Complete track bounce diagnostics',{exact:true})).toContainText(result.diagnostics.at(-1)!.message);
  await report(s).getByText('Complete track bounce report JSON',{exact:true}).click();const json=await report(s).locator('pre[aria-label="Complete track bounce report JSON"]').textContent();expect(JSON.parse(json!)).toEqual(result);
  expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
for(const stage of ['render','admitted installation'])test('keeps actual Cancel and late effects truthful during '+stage,async({page},info)=>{
  const s=await createScene(page,info);await review(s);const held=gate();if(stage==='render')s.renderGate=held;else s.installGate=held;
  await button(s,'Bounce to new audio track and mute original').click();await held.entered;await push(s);await jobs(s);
  await button(s,'Cancel').click();await expect.poll(()=>s.sideCalls.length).toBe(1);held.release();await settled(s);await push(s);
  const fx=TrackBounceEffectsSchema.parse(s.service.snapshot().jobs[0].result);expect(s.service.snapshot().jobs[0].status).toBe('cancelled');expect(fx.installation).toBe(stage==='render'?'refused':'committed');
  await expect(report(s)).toContainText('job remains cancelled');await expect(report(s)).toContainText(stage==='render'?'Installation was refused':'were installed and the original was muted');
  expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
test('keeps durable captured Media origin after job removal and ordinary source deletion or owner edits',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const bake=Object.values(current(s).assets).find(asset=>asset.trackBounceOrigin)!;
  expect(await s.service.apply(tx(s,[{kind:'track.delete',trackId:s.sourceId,cascade:true,expectedRevision:current(s).tracks[s.sourceId].revision},{kind:'project.rename',name:'Later owning Main'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
  inside(s).jobs.clear();s.changes.push({kind:'Owned downstream fixture job-list removal; file/origin retained; source deletion and rename used actual ordinary service edits.'});await push(s);await media(s);
  await origin(s).locator('summary').first().click();await expect(origin(s)).toContainText(s.initialMain.tracks[s.sourceId].name);await expect(origin(s)).toContainText(s.initialMain.name);await expect(origin(s)).toContainText('48000 Hz');await expect(origin(s)).toContainText('400');
  await origin(s).getByText('Captured bounce identities and settings',{exact:true}).click();await expect(origin(s)).toContainText(s.sourceId);await expect(origin(s)).toContainText(hash(JSON.stringify(s.initialMain)));
  await origin(s).getByText('Complete track bounce origin JSON',{exact:true}).click();expect(JSON.parse((await origin(s).locator('pre[aria-label="Complete track bounce origin JSON"]').textContent())!)).toEqual(bake.trackBounceOrigin);
  expect(s.calls).toHaveLength(2);await noAutomaticActions(s);
});
test('opening Media origin never constructs audio or URLs and preserves a later deliberate ordinary Preview',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const bake=Object.values(current(s).assets).find(asset=>asset.trackBounceOrigin)!;await media(s);
  await expect(origin(s)).not.toHaveAttribute('open','');await origin(s).locator('summary').first().click();await expect(origin(s)).toContainText('does not check current files or start playback');await noAutomaticActions(s);
  await button(s,'Preview '+bake.name).click();await expect.poll(()=>page.evaluate(()=>window.__bounceUiAudio.filter(row=>row.kind==='play').length)).toBe(1);
  expect(await page.evaluate(()=>window.__bounceUiUnexpected)).toEqual([]);expect(s.calls).toHaveLength(2);
});
test('shows old assets without invented origin and rejects corrupted descriptive bounce origin',async({page},info)=>{
  const s=await createScene(page,info);await media(s);await expect(origin(s)).toHaveCount(0);await button(s,'Show track Inspector').click();await complete(s);
  const shown=state(s),bake=Object.values(shown.project.assets).find(asset=>asset.trackBounceOrigin)!;bake.channels=1;await push(s,shown);await media(s);
  await expect(page.getByText('Recorded track bounce origin is unavailable.',{exact:true})).toBeVisible();await expect(origin(s)).toHaveCount(0);await noAutomaticActions(s);
});
test('preserves adjacent existing active-variant and generic Main job consumers',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const original=clone(s.service.snapshot().jobs[0]),fx=TrackBounceEffectsSchema.parse(original.result),subject=fx.subject;
  const legacy:AsyncJob={...original,id:'data-only-variant-job',message:'Data-only existing variant consumer',result:{
    action:'render-active-variant',subject:{kind:'active-variant-render',capturedAt:subject.capturedAt,owner:subject.owner,actor:subject.actor,
      variant:{id:'descriptive-variant',name:'Historical variant label',createdAt:subject.owner.createdAt,revision:3,status:'active'},
      snapshot:{assetId:'descriptive-snapshot',sha256:'1'.repeat(64),byteLength:1,source:'recorded-variant',baseCheckpointId:'descriptive-base'},
      proposal:{projectId:subject.owner.projectId,name:'Historical proposal',createdAt:subject.owner.createdAt,updatedAt:subject.capturedAt,revision:4},settings:subject.settings},
    output:'completed-retained',registration:'committed',assetId:'descriptive-media',warnings:[],diagnostics:[]}};
  const generic:AsyncJob={...original,id:'data-only-main-job',message:'Data-only generic Main consumer',result:{resource:'aimuse://projects/'+s.projectId+'/media/descriptive-main',warnings:['Generic retained warning']}};
  inside(s).jobs.set(legacy.id,legacy);inside(s).jobs.set(generic.id,generic);s.changes.push({kind:'Synthetic adjacent existing consumer data only; no old producer execution'});await push(s);await jobs(s);
  await expect(page.getByRole('region',{name:'Compared variant render report',exact:true})).toHaveCount(1);await expect(report(s)).toHaveCount(1);
  await expect(page.getByText('Generic retained warning',{exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Compared variant render report',exact:true})).toContainText('Historical variant label');await noAutomaticActions(s);
});
async function capture(s:Scene,name:string){
  const path=s.info.outputPath(name+'.png'),geometry=await s.page.evaluate(()=>{
    const panel=document.querySelector('.bounce-ui-panel')!,aside=panel.querySelector('aside')!,scroll=aside.querySelector('.right-content')??aside.querySelector('.browser-main')!;
    const bounds=(element:Element)=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,clientWidth:element.clientWidth,scrollWidth:element.scrollWidth,clientHeight:element.clientHeight,scrollHeight:element.scrollHeight,scrollTop:element.scrollTop};};
    return{viewport:{width:innerWidth,height:innerHeight},panel:bounds(panel),aside:bounds(aside),scroll:bounds(scroll),qualification:'Actual bounded318px component panel with760px height in a document wrapper; this exact scroll position only, no native window/dock/AT/scaling or full hidden-field visibility claim.'};
  });
  expect(geometry.panel.width).toBeLessThanOrEqual(319);expect(geometry.aside.scrollWidth).toBeLessThanOrEqual(geometry.aside.clientWidth+1);
  await s.page.screenshot({path,fullPage:true});await s.info.attach(name,{path,contentType:'image/png'});await s.info.attach(name+'-geometry.json',{body:Buffer.from(JSON.stringify(geometry,null,2)),contentType:'application/json'});
}
for (const [width, long] of [[1280, false], [640, true]] as const) test('original '+(long?'long':'normal')+' bounded panel layout at '+width,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  const s=await createScene(page,info,{long,warnings:long?['','same','same',...Array.from({length:8},(_,i)=>'Long warning '+i+' <literal> 🙂'.repeat(30))]:[]});await review(s,'12');
  await button(s,'Bounce to new audio track and mute original').scrollIntoViewIfNeeded();await capture(s,'bounce-action-'+width+'-'+(long?'long':'normal'));
  if(long){
    await submitReviewedBounce(s);await push(s);await jobs(s);
    await report(s).getByText('Captured bounce identities and settings',{exact:true}).click();await report(s).getByRole('button',{name:'Next track bounce warnings',exact:true}).click();
    await report(s).getByLabel('Complete track bounce warnings',{exact:true}).scrollIntoViewIfNeeded();await capture(s,'bounce-jobs-'+width+'-long');
    await media(s);await origin(s).locator('summary').first().click();await origin(s).getByText('Captured bounce identities and settings',{exact:true}).click();
    await origin(s).locator('summary').first().scrollIntoViewIfNeeded();await capture(s,'bounce-origin-'+width+'-long');
  }
  await noAutomaticActions(s);
});
