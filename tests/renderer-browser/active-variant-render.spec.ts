import { isFixtureChild } from '../fixtures/owned-source-root';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { createId, createProject, entityBase, HUMAN_ACTOR, migrateProject, nowIso, type AIMuseProject, type AsyncJob, type MediaAsset, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { ActiveVariantRenderManager } from '../../src/main/active-variant-render';
import { ActiveVariantRenderRequestSchema, ActiveVariantRenderEffectsSchema, type ActiveVariantRenderRequest, type ActiveVariantRenderResponse } from '../../src/common/active-variant-render';
import { encodeFloat32Wav } from '../../src/main/wav';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import type { RenderUiSeed, RenderUiState } from './active-variant-render-harness';
type Gate = { entered: Promise<void>; enter(): void; wait: Promise<void>; release(): void };
type Control = Gate & { mode: string; hold: boolean };
type Call = { request: unknown; ownOptional: boolean; stored?: ActiveVariantRenderResponse; delivered?: unknown; phase: string; qualification?: string };
type Internals = { projects: Map<string,AIMuseProject>; branches: Map<string,unknown>; jobs: Map<string,AsyncJob> };
type Scene = {
  page: Page; info: TestInfo; root: string; service: ProjectService; manager: ActiveVariantRenderManager; projectId: string; ids: string[]; assetId: string; seed: RenderUiSeed;
  calls: Call[]; sideCalls: unknown[]; changes: unknown[]; renderInputs: { project: AIMuseProject; path: string; frozen: boolean }[]; known: Set<string>; pending: Promise<unknown>[]; controls: Control[]; next?: Control;
  renderGate?: Gate; effects: Record<string,number>; beforeEffects: Record<string,number>; initialMain: AIMuseProject; live: boolean; warnings: string[];
};
declare global { interface Window {
  __renderUiManage(value: unknown): Promise<unknown>; __renderUiRender(value: unknown, ownOptional: boolean): Promise<unknown>; __renderUiCancel(id: string): Promise<unknown>;
  __renderUiReplies: number; __renderUiRequests: number; __renderUiUnexpected: string[]; __renderUiAudio: { kind: string; url?: string; id?: string }[];
} }
let server: ViteDevServer, url: string;
const scenes = new Map<string,Scene[]>(), clone = <T,>(value:T):T => structuredClone(value);
const hash=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const meta=async(path:string)=>{const bytes=await readFile(path);return{path,bytes:bytes.length,sha256:hash(bytes)};};
const inside=(s:Scene)=>s.service as unknown as Internals;
const current=(s:Scene)=>s.service.getProject(s.projectId)!;
const button=(s:Scene,name:string)=>s.page.getByRole('button',{name,exact:true});
const action=(s:Scene)=>s.page.getByRole('region',{name:'Compared variant render',exact:true});
const status=(s:Scene)=>s.page.getByRole('status',{name:'Variant render request',exact:true});
const jobReport=(s:Scene)=>s.page.getByRole('region',{name:'Compared variant render report',exact:true});
const origin=(s:Scene)=>s.page.locator('details.variant-render-origin');
const tx=(s:Scene,operations:ProjectOperation[]):ProjectTransaction=>({id:createId('tx'),clientOperationId:createId('op'),projectId:s.projectId,actor:HUMAN_ACTOR,label:'Variant render UI fixture',createdAt:nowIso(),checkpointPolicy:'none',operations});
const frame=(p:AIMuseProject)=>({projectId:p.id,createdAt:p.createdAt,revision:p.revision});
const activeFrame=(p:AIMuseProject,id:string)=>{const r=p.variants[id];return{variantId:id,createdAt:r.createdAt,revision:r.revision,status:'active'as const,baseCheckpointId:r.baseCheckpointId,snapshotAssetId:r.snapshotAssetId,projectRevision:r.projectRevision};};
function gate():Gate{let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;}),wait=new Promise<void>(resolve=>{release=resolve;});return{entered,enter,wait,release};}
function control(s:Scene,mode='normal',hold=false){const c={...gate(),mode,hold};s.controls.push(c);s.next=c;return c;}
async function until(predicate:()=>boolean){const end=Date.now()+5000;while(!predicate()){if(Date.now()>end)throw new Error('Renderer fixture continuation did not settle.');await new Promise<void>(resolve=>setTimeout(resolve,2));}}
async function snapshots(s:Scene){for(const p of s.service.getProjects())for(const asset of Object.values(p.assets))if(asset.kind==='checkpoint'){const path=s.service.getAssetSource(p.id,asset.id);if(path){expect(isFixtureChild(s.root, path)).toBe(true);s.known.add(path);}}}
function state(s:Scene):RenderUiState{return{project:current(s),jobs:s.service.snapshot().jobs};}
async function push(s:Scene,value=state(s)){
  const own=Object.values(value.project.variants).filter(r=>Object.hasOwn(r,'snapshotAssetId')&&r.snapshotAssetId===undefined).map(r=>r.id);
  await s.page.evaluate(({value,own})=>{for(const id of own)value.project.variants[id].snapshotAssetId=undefined;window.__renderUiHarness.state(value);},{value,own});
  await expect.poll(async()=>JSON.stringify((await s.page.evaluate(()=>window.__renderUiHarness.get())).project)).toBe(JSON.stringify(value.project));
}
async function compare(s:Scene){await button(s,'Compare variant').click();await expect(s.page.getByRole('status',{name:'Variant action',exact:true})).toContainText('Comparison ready.');}
async function settled(s:Scene){
  await until(()=>(s.manager as unknown as {tasks:Map<string,unknown>}).tasks.size===0);
  return s.service.snapshot().jobs;
}
async function complete(s:Scene){await compare(s);await button(s,'Render compared variant to Media').click();await expect(status(s)).toContainText('Render request accepted.');await settled(s);await push(s);}
async function data(s:Scene){await s.page.evaluate(()=>{window.__renderUiHarness.open(false);window.__renderUiHarness.mode('data');});await expect(s.page.getByRole('region',{name:'Jobs',exact:true})).toBeVisible();}
async function noAutomaticActions(s:Scene){
  expect(await s.page.evaluate(()=>window.__renderUiUnexpected)).toEqual([]);expect(await s.page.evaluate(()=>window.__renderUiAudio)).toEqual([]);
  const value=await s.page.evaluate(()=>window.__renderUiHarness.get());expect(value.actions.apply+value.actions.place+value.actions.import+value.actions.renderMain).toBe(0);expect(s.effects.start).toBe(0);
}
test.beforeAll(async()=>{server=await createServer({configFile:resolve('vite.renderer.config.ts'),logLevel:'silent',server:{host:'127.0.0.1',port:0}});await server.listen();const address=server.httpServer?.address();if(!address||typeof address==='string')throw new Error('Variant render fixture did not bind.');url='http://127.0.0.1:'+address.port;});
test.afterAll(async()=>{await server.close();});
test.afterEach(async({page},info)=>{
  void page;const all=scenes.get(info.testId)??[];
  for(const s of all){s.live=false;await s.page.evaluate(()=>window.__renderUiHarness?.mount(false)).catch(()=>undefined);await s.page.locator('dialog[open]').waitFor({state:'detached',timeout:2000}).catch(()=>undefined);}
  const stopping=all.map(s=>s.manager.stop());for(const s of all){for(const c of s.controls)c.release();s.renderGate?.release();}
  await Promise.allSettled([...all.flatMap(s=>s.pending),...stopping]);
  const subjects:{path:string;bytes:number;sha256:string}[]=[],absent:string[]=[],results:unknown[]=[];
  for(const s of all){
    await snapshots(s);await s.page.waitForFunction(count=>window.__renderUiReplies===count,s.calls.length,{timeout:3000}).catch(cause=>s.changes.push({kind:'Client drain unavailable',reason:String(cause)}));
    const client=await s.page.evaluate(()=>({harness:window.__renderUiHarness.get(),unexpected:window.__renderUiUnexpected,audio:window.__renderUiAudio,replies:window.__renderUiReplies,requests:window.__renderUiRequests})).catch(cause=>({unavailable:String(cause)}));
    const path=join(s.root,'input-and-result.json');await writeFile(path,JSON.stringify({seed:s.seed,initialMain:s.initialMain,finalState:state(s),calls:s.calls,sideCalls:s.sideCalls,changes:s.changes,renderInputs:s.renderInputs,beforeEffects:s.beforeEffects,finalEffects:s.effects,client},null,2)+'\n',{flag:'wx'});s.known.add(path);
    for(const file of s.known){try{subjects.push(await meta(file));}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;absent.push(file);}}
    results.push({root:s.root,calls:s.calls.length,client});expect(s.effects.start).toBe(0);
  }
  await info.attach('active-variant-render-profile-subjects.json',{body:Buffer.from(JSON.stringify({subjects,absent},null,2)),contentType:'application/json'});
  await info.attach('active-variant-render-case-result.json',{body:Buffer.from(JSON.stringify({results,errors:info.errors,qualification:'Actual VariantsDialog/Jobs/useJobActions/Media with exact672 service and new producer. Controlled small valid WAV renderer and inert graph/journal/trace; browser Audio stub records only, no audible/native start. Synthetic result/job delivery mutations occur after real admitted result and are explicitly labelled UI robustness, not producer faults. Ordinary document-flow sidebars/modal are headless Source qualification only. Retire UI/dispatch before stop/release/drain and exact named file hashing; no real profile/Electron IPC/native/CU/formal/provider/build/package/consumer/publication.'},null,2)),contentType:'application/json'});
});
async function replace(s:Scene,edit:(project:AIMuseProject)=>void,publish=true){const p=clone(current(s));edit(p);inside(s).projects.set(p.id,p);s.changes.push({kind:'Detached Main fixture substitution',id:p.id});if(publish)await push(s);return p;}
async function createScene(page:Page,info:TestInfo,options:{long?:boolean;reference?:'same'|'omitted'|'undefined';status?:'merged'|'discarded';warnings?:string[]}={}):Promise<Scene>{
  const all=scenes.get(info.testId)??[],root=info.outputPath('profile-'+all.length);await mkdir(root,{recursive:true});
  const effects:Record<string,number>={start:0,prepare:0,commitGraph:0,abort:0,sync:0,clear:0,recover:0,append:0,snapshot:0,compact:0,remove:0,trace:0};
  const audio=new AudioEngineController();Object.assign(audio,{start:async()=>{effects.start++;throw new Error('Native startup forbidden.');},prepareProject:async(p:AIMuseProject)=>{effects.prepare++;return{graphRevision:p.revision};},commitPreparedProject:async(p?:AIMuseProject)=>{effects.commitGraph++;return{graphRevision:p?.revision??0};},abortPreparedProject:async()=>{effects.abort++;},synchronizeProject:async(p:AIMuseProject)=>{effects.sync++;return{graphRevision:p.revision};},clearProject:async()=>{effects.clear++;}});
  const journal=new RecoveryJournal(join(root,'recovery'));Object.assign(journal,{recover:async()=>{effects.recover++;return[];},appendTransaction:async()=>{effects.append++;},appendSnapshot:async()=>{effects.snapshot++;},compact:async()=>{effects.compact++;},remove:async()=>{effects.remove++;}});
  const trace=new TransactionTraceStore(join(root,'trace'));Object.assign(trace,{append:async()=>{effects.trace++;}});
  const service=new ProjectService({appVersion:'renderer-source-fixture',checkpointRoot:join(root,'checkpoints'),journal,trace,audio});await service.initialize();await service.create({kind:'song',name:options.long?('Owning Main <literal> &🙂 '+'long name '.repeat(20)).slice(0,200):'Owning Main <literal> &🙂',sampleRate:96000});
  const projectId=service.getActiveProjectId()!;
  const manager=new ActiveVariantRenderManager({root:join(root,'managed','variant-renders'),projects:service,render:async(project,path)=>{
    if(!s.live)throw new Error('Fixture dispatch retired.');s.known.add(path);s.renderInputs.push({project:clone(project),path,frozen:Object.isFrozen(project)&&Object.isFrozen(project.settings)});
    if(s.renderGate){s.renderGate.enter();await s.renderGate.wait;}const bytes=encodeFloat32Wav([new Float32Array(16).fill(0.125),new Float32Array(16).fill(-0.25)],project.settings.sampleRate);await writeFile(path,bytes,{flag:'wx'});
    return{destination:path,durationSamples:16,warnings:s.warnings.slice()};
  }});
  const s:Scene={page,info,root,service,manager,projectId,ids:[],assetId:'',seed:{project:service.getProject(projectId)!,jobs:[]},calls:[],sideCalls:[],changes:[],renderInputs:[],known:new Set(),pending:[],controls:[],effects,beforeEffects:{},initialMain:service.getProject(projectId)!,live:true,warnings:options.warnings??[]};all.push(s);scenes.set(info.testId,all);
  const source=join(root,'source.wav'),bytes=encodeFloat32Wav([new Float32Array(16).fill(0.25)],44100);await writeFile(source,bytes,{flag:'wx'});s.known.add(source);
  const asset:MediaAsset={...entityBase('asset',HUMAN_ACTOR),kind:'audio',name:'Old source <literal>.wav',mimeType:'audio/wav',sha256:hash(bytes),byteLength:bytes.length,storage:'managed-cache',externalPath:source,sampleRate:44100,channels:1,durationSamples:16,source:'import'};
  expect(await service.apply(tx(s,[{kind:'asset.add',asset}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});service.registerAssetSource(asset.id,source);s.assetId=asset.id;
  for(let i=0;i<2;i++){const made=await service.createBranch(projectId,i?'Other active proposal':options.long?('Compared variant <img src=x> &🙂 '+'long label '.repeat(25)).slice(0,200):'Compared variant <img src=x> &🙂');s.ids.push(made.variantId);expect(await service.applyBranch(made.variantId,tx(s,[{kind:'project.rename',name:i?'Other proposal snapshot':'Actual proposal snapshot é &🙂'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});}
  const main=clone(current(s)),record=main.variants[s.ids[0]],snapshotId=record.snapshotAssetId!,snapshotPath=service.getAssetSource(projectId,snapshotId)!,original=await readFile(snapshotPath),backup=join(root,'original-proposal.json');await writeFile(backup,original,{flag:'wx'});s.known.add(backup);
  const proposal=JSON.parse(original.toString())as AIMuseProject;proposal.name=options.long?('Actual proposal snapshot <literal> &🙂 '+'long actual '.repeat(20)).slice(0,200):'Actual proposal snapshot é &🙂';proposal.revision=83;proposal.updatedAt='2021-02-03T04:05:06.000Z';proposal.settings.sampleRate=44100;proposal.settings.masterLufsTarget=-17.123456789;
  migrateProject(clone(proposal));const nextBytes=Buffer.from(JSON.stringify(proposal)+'\n');await writeFile(snapshotPath,nextBytes);main.assets[snapshotId].byteLength=nextBytes.length;main.assets[snapshotId].sha256=hash(nextBytes);record.projectRevision=proposal.revision;
  if(options.reference==='same')record.snapshotAssetId=main.checkpoints[record.baseCheckpointId].snapshotAssetId;
  else if(options.reference==='omitted')delete record.snapshotAssetId;else if(options.reference==='undefined')record.snapshotAssetId=undefined;
  if(options.status)record.status=options.status;
  inside(s).projects.set(projectId,main);inside(s).branches.delete(s.ids[0]);s.changes.push({kind:'Owned proposal snapshot fixture substitution',path:snapshotPath,reference:options.reference,status:options.status});
  await snapshots(s);s.seed={...state(s),...(options.reference==='undefined'?{ownUndefinedSnapshotIds:[s.ids[0]]}:{})};s.initialMain=clone(current(s));s.beforeEffects=clone(effects);
  await page.exposeFunction('__renderUiManage',async(value:unknown)=>{if(!s.live)throw new Error('Fixture retired.');const result=await service.manageHumanVariants(value);s.sideCalls.push({action:'manageHumanVariants',request:clone(value),result:clone(result)});return result;});
  await page.exposeFunction('__renderUiGetState',()=>state(s));
  await page.exposeFunction('__renderUiCancel',(id:string)=>{const result=service.cancelJob(id);s.sideCalls.push({action:'cancelJob',id,result});return result;});
  await page.exposeFunction('__renderUiRender',(value:unknown,ownOptional:boolean)=>{
    const promise=(async()=>{
      if(!s.live)throw new Error('Fixture dispatch retired.');const packet=clone(value)as ActiveVariantRenderRequest;
      // Browser binding JSON drops own undefined; this explicit metadata restores only that fixture wire distinction.
      if(ownOptional&&packet.expectedVariant&&packet.expectedVariant.snapshotAssetId===undefined)packet.expectedVariant.snapshotAssetId=undefined;
      const call:Call={request:clone(packet),ownOptional,phase:'received'};s.calls.push(call);const c=s.next;s.next=undefined;
      const result=await manager.render(packet);call.stored=clone(result);call.phase='server-admitted';let delivered:unknown=clone(result);
      if(c&&c.mode!=='normal'){call.qualification='Synthetic '+c.mode+' response delivery after actual producer admission; no rollback or producer-failure claim.';
        if(c.mode==='extra')delivered={...result,comparisonCapture:{unexpected:'PRIVATE'}};
        else if(c.mode==='empty-job'&&result.ok)delivered={...result,jobId:''};
        else if(c.mode==='malformed')delivered={ok:'true',jobId:123};
        else if(['invalid','conflict','unavailable'].includes(c.mode))delivered={ok:false,code:c.mode,message:'PRIVATE server detail must not echo'};
      }
      call.delivered=clone(delivered);if(c){c.enter();if(c.hold)await c.wait;if(c.mode==='throw'){call.phase='rejected';throw new Error('PRIVATE lost delivery');}}
      call.phase='returned';return delivered;
    })();s.pending.push(promise);return promise;
  });
  await page.addInitScript((seed:RenderUiSeed)=>{
    for(const id of seed.ownUndefinedSnapshotIds??[])seed.project.variants[id].snapshotAssetId=undefined;
    window.__renderUiSeed=seed;window.__renderUiReplies=0;window.__renderUiRequests=0;window.__renderUiUnexpected=[];window.__renderUiAudio=[];
    class InertAudio { loop=false;onended:(()=>void)|null=null;onerror:(()=>void)|null=null;constructor(public src=''){window.__renderUiAudio.push({kind:'construct',url:src});}async play(){window.__renderUiAudio.push({kind:'play',url:this.src});}pause(){window.__renderUiAudio.push({kind:'pause',url:this.src});} }
    window.Audio=InertAudio as unknown as typeof Audio;
    const partial={
      manageHumanVariants:(value:unknown)=>window.__renderUiManage(value),
      renderActiveVariant:async(value:ActiveVariantRenderRequest)=>{window.__renderUiRequests++;try{return await window.__renderUiRender(value,Object.hasOwn(value.expectedVariant,'snapshotAssetId'));}finally{window.__renderUiReplies++;}},
      cancelJob:async(id:string)=>{const result=await window.__renderUiCancel(id);window.__renderUiHarness.state(await window.__renderUiGetState());return result;},
      mediaUrl:(_projectId:string,id:string)=>{window.__renderUiAudio.push({kind:'url',id});return'about:blank#inert-'+id;},
    };
    window.aimuse=new Proxy(partial,{get(target,key){if(key in target)return target[key as keyof typeof target];if(key==='then')return undefined;return()=>{window.__renderUiUnexpected.push(String(key));throw new Error('Unexpected application action '+String(key));};}})as unknown as AIMuseDesktopAPI;
  },s.seed);
  const path='/__active-variant-render-fixture',html=await server.transformIndexHtml(path,'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/active-variant-render-harness.tsx"></script></body></html>');
  await page.route('**'+path,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto(url+path);await page.waitForFunction(()=>Boolean(window.__renderUiHarness));await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[0]);return s;
}


test('[673 baseline] exposes explicit Render after a real active comparison in the actual dialog',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);await expect(page.getByRole('heading',{name:'Comparison',exact:true})).toBeVisible();
  expect(s.calls).toHaveLength(0);await expect(button(s,'Render compared variant to Media')).toHaveCount(1);
});
test('explicitly renders the named complete compared proposal and keeps normal Media/history effects separate',async({page},info)=>{
  const s=await createScene(page,info);expect(s.calls).toHaveLength(0);await expect(button(s,'Render compared variant to Media')).toHaveCount(0);await compare(s);
  await expect(action(s)).toContainText('managed WAV and a job');await expect(action(s)).toContainText('ordinary history and Undo');await expect(action(s)).toContainText('normal end and tail');await expect(action(s)).toContainText('unregistered');
  await expect(action(s)).toContainText(s.initialMain.variants[s.ids[0]].name);await expect(action(s).locator('img')).toHaveCount(0);await noAutomaticActions(s);
  await button(s,'Render compared variant to Media').click();await expect(status(s)).toContainText('Render request accepted.');await settled(s);
  const packet=ActiveVariantRenderRequestSchema.parse(s.calls[0].request);expect(Object.keys(packet).sort()).toEqual(['expectedComparison','expectedProject','expectedVariant']);expect(packet.expectedVariant).toEqual(s.initialMain.variants[s.ids[0]]);
  expect(packet.expectedProject).toEqual(frame(s.initialMain));expect(s.renderInputs).toHaveLength(1);expect(s.renderInputs[0].frozen).toBe(true);expect(s.renderInputs[0].project.name).toBe('Actual proposal snapshot é &🙂');expect(s.renderInputs[0].project.settings.sampleRate).toBe(44100);
  const after=current(s),added=Object.values(after.assets).filter(asset=>asset.renderOrigin);expect(added).toHaveLength(1);expect(after.revision).toBe(s.initialMain.revision+1);
  for(const key of ['tracks','trackOrder','clips','devices','variants','checkpoints','settings','provenance']as const)expect(after[key]).toEqual(s.initialMain[key]);
  expect(added[0].renderOrigin!.subject.proposal.revision).toBe(83);expect(added[0].renderOrigin!.subject.owner.name).toBe(s.initialMain.name);
  expect((await page.evaluate(()=>window.__renderUiHarness.get())).open).toBe(true);await noAutomaticActions(s);
});
for(const reference of ['same','omitted','undefined']as const)test('discloses captured '+reference+' snapshot origin through actual UI render admission',async({page},info)=>{
  const s=await createScene(page,info,{reference});await complete(s);await data(s);await expect(jobReport(s)).toBeVisible();
  await expect(jobReport(s)).toContainText(reference==='same'?'Recorded Variant snapshot':'Base fallback: optional Variant reference was unset');
  expect(s.calls[0].ownOptional).toBe(reference!=='omitted');expect(Object.hasOwn((s.calls[0].request as ActiveVariantRenderRequest).expectedVariant,'snapshotAssetId')).toBe(reference!=='omitted');
  await origin(s).locator('summary').first().click();await expect(origin(s)).toContainText('Complete proposal mix');await expect(origin(s)).toContainText('Output frames');await noAutomaticActions(s);
});
for(const statusValue of ['merged','discarded']as const)test('keeps '+statusValue+' inspection independent and offers no render action',async({page},info)=>{
  const s=await createScene(page,info,{status:statusValue});await expect(button(s,'Inspect retained proposal')).toHaveCount(1);await expect(button(s,'Render compared variant to Media')).toHaveCount(0);expect(s.calls).toHaveLength(0);await noAutomaticActions(s);
});
for(const change of ['Main name','record name','record creation','snapshot reference','open membership']as const)test('withholds render after observed '+change+' changes without dispatching an API',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const changed=clone(s.initialMain);
  if(change==='Main name')changed.name='Observed new Main name';
  else if(change==='record name')changed.variants[s.ids[0]].name='Observed replacement record name';
  else if(change==='record creation')changed.variants[s.ids[0]].createdAt='2020-01-01T00:00:00.000Z';
  else if(change==='snapshot reference')changed.variants[s.ids[0]].snapshotAssetId=changed.checkpoints[changed.variants[s.ids[0]].baseCheckpointId].snapshotAssetId;
  if(change==='open membership')await page.evaluate(()=>window.__renderUiHarness.openProjects([]));else await push(s,{project:changed,jobs:[]});
  s.changes.push({kind:'UI-only observed replacement, not a server mutation',change});
  if(change==='open membership')await expect(button(s,'Render compared variant to Media')).toHaveCount(0);
  else{await expect(button(s,'Render compared variant to Media')).toHaveAttribute('aria-disabled','true');await button(s,'Render compared variant to Media').evaluate(el=>(el as HTMLButtonElement).click());}
  expect(await page.evaluate(()=>window.__renderUiRequests)).toBe(0);expect(s.calls).toHaveLength(0);expect(s.service.snapshot().jobs).toHaveLength(0);await noAutomaticActions(s);
});
for(const retire of ['select','close','unmount','A-B-A']as const)test('ignores a held receipt after '+retire+' while its admitted render continues independently',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const c=control(s,'normal',true);await button(s,'Render compared variant to Media').click();await c.entered;
  if(retire==='select'||retire==='A-B-A')await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[1]);
  else if(retire==='close')await button(s,'Close variants dialog').click();else await page.evaluate(()=>window.__renderUiHarness.mount(false));
  await settled(s);expect(s.service.snapshot().jobs).toHaveLength(1);expect(Object.values(current(s).assets).filter(a=>a.renderOrigin)).toHaveLength(1);
  if(retire==='A-B-A'){await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[0]);await push(s);await compare(s);await expect(status(s)).toHaveText('');}
  c.release();await page.waitForFunction(()=>window.__renderUiReplies===1);expect(s.calls).toHaveLength(1);
  if(retire==='A-B-A')await expect(status(s)).toHaveText('');else await expect(action(s)).toHaveCount(0);await noAutomaticActions(s);
});
test('retires pending feedback on a full-record replacement without recapturing it under the old comparison',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const c=control(s,'normal',true);await button(s,'Render compared variant to Media').click();await c.entered;
  const changed=clone(s.initialMain);changed.variants[s.ids[0]].name='New full record, same metadata frame';await push(s,{project:changed,jobs:[]});s.changes.push({kind:'UI-only same-frame full-record replacement during held receipt'});
  await expect(action(s)).toHaveAttribute('aria-busy','false');await expect(button(s,'Render compared variant to Media')).toHaveAttribute('aria-disabled','true');
  c.release();await page.waitForFunction(()=>window.__renderUiReplies===1);await expect(status(s)).toHaveText('');await settled(s);expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('retains a known admitted receipt after its own Main asset commit while disabling the old comparison',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const c=control(s,'normal',true);await button(s,'Render compared variant to Media').click();await c.entered;await settled(s);await push(s);
  await expect(button(s,'Render compared variant to Media')).toHaveAttribute('aria-disabled','true');c.release();await expect(status(s)).toContainText('Render request accepted.');
  expect(Object.values(current(s).assets).filter(a=>a.renderOrigin)).toHaveLength(1);expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('excludes repeated clicks and composing/repeated keyboard activation and requires a fresh explicit Compare for another attempt',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const c=control(s,'normal',true),start=button(s,'Render compared variant to Media');
  await start.dispatchEvent('keydown',{key:'Enter',isComposing:true});await start.dispatchEvent('keydown',{key:'Enter',repeat:true});expect(await page.evaluate(()=>window.__renderUiRequests)).toBe(0);
  await start.evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click();});await c.entered;expect(s.calls).toHaveLength(1);await expect(start).toHaveAttribute('aria-disabled','true');
  c.release();await expect(status(s)).toContainText('Render request accepted.');await settled(s);await start.evaluate(el=>(el as HTMLButtonElement).click());expect(await page.evaluate(()=>window.__renderUiRequests)).toBe(1);
  await push(s);await compare(s);await button(s,'Render compared variant to Media').click();await expect(status(s)).toContainText('Render request accepted.');await settled(s);expect(s.calls).toHaveLength(2);expect(s.service.snapshot().jobs).toHaveLength(2);await noAutomaticActions(s);
});
for (const fault of ['extra', 'throw', 'invalid', 'conflict', 'unavailable'] as const) test('bounds '+fault+' delivery feedback without replaying an actually admitted render',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);control(s,fault);await button(s,'Render compared variant to Media').click();
  await expect(status(s)).not.toContainText('Requesting');await expect(status(s)).not.toContainText('Render request accepted.');await expect(status(s)).not.toContainText('PRIVATE');
  await page.waitForFunction(()=>window.__renderUiReplies===1);await settled(s);await expect(button(s,'Render compared variant to Media')).toHaveAttribute('aria-disabled','true');await button(s,'Render compared variant to Media').evaluate(el=>(el as HTMLButtonElement).click());
  expect(s.calls).toHaveLength(1);expect(s.calls[0].stored?.ok).toBe(true);expect(s.service.snapshot().jobs).toHaveLength(1);expect(await page.evaluate(()=>window.__renderUiRequests)).toBe(1);await noAutomaticActions(s);
});
test('shows a genuine stale server comparison refusal without jobs or an automatic retry',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);await replace(s,p=>{p.name='Server owner changed before dispatch';},false);
  await button(s,'Render compared variant to Media').click();await expect(status(s)).toContainText('comparison changed');expect(s.calls[0].stored).toMatchObject({ok:false,code:'conflict'});
  expect(s.service.snapshot().jobs).toHaveLength(0);expect(s.renderInputs).toHaveLength(0);await noAutomaticActions(s);
});


test('retires an old receipt when the displayed project owner changes',async({page},info)=>{
  const s=await createScene(page,info);await compare(s);const c=control(s,'normal',true);await button(s,'Render compared variant to Media').click();await c.entered;
  const other=createProject('song','Other displayed owner');await push(s,{project:other,jobs:[]});s.changes.push({kind:'UI-only displayed owner replacement while original server attempt continues'});
  c.release();await page.waitForFunction(()=>window.__renderUiReplies===1);await expect(action(s)).toHaveCount(0);await settled(s);
  expect(Object.values(current(s).assets).filter(a=>a.renderOrigin)).toHaveLength(1);expect(s.calls).toHaveLength(1);await noAutomaticActions(s);
});
test('shows complete duplicate and empty warnings, diagnostics, settings and strict report JSON',async({page},info)=>{
  const warnings=['','Duplicate warning','Duplicate warning','Long warning <literal> &🙂 '+'x'.repeat(4000),...Array.from({length:17},(_,i)=>'Final warning '+i)];
  const s=await createScene(page,info,{warnings});await complete(s);await data(s);const report=jobReport(s);await expect(report).toContainText('Compared variant <img src=x> &🙂');await expect(report).toContainText('Actual proposal snapshot é &🙂');
  await expect(report.getByLabel('Complete variant render warnings',{exact:true}).locator('li')).toHaveCount(8);await expect(report.getByText('Duplicate warning',{exact:true})).toHaveCount(2);await expect(report).toContainText('Empty message');
  expect(await report.getByLabel('Complete variant render warnings',{exact:true}).textContent()).toContain(warnings[3]);
  await report.getByRole('button',{name:'Next variant render warnings',exact:true}).click();await report.getByRole('button',{name:'Next variant render warnings',exact:true}).click();await expect(report).toContainText('Final warning 16');
  const job=clone(s.service.snapshot().jobs[0]),value=ActiveVariantRenderEffectsSchema.parse(job.result);value.diagnostics=Array.from({length:17},(_,i)=>({stage:'registration'as const,message:i===0?'':'Full diagnostic '+i+' <literal> &🙂 '+(i===16?'z'.repeat(3500):'')}));job.result=value;
  s.changes.push({kind:'Synthetic data-only diagnostic display after real completed render; no new storage or producer fault'});await page.evaluate(job=>window.__renderUiHarness.jobs([job]),job);
  await expect(report.getByLabel('Complete variant render diagnostics',{exact:true}).locator('li')).toHaveCount(8);await report.getByRole('button',{name:'Next variant render diagnostics',exact:true}).click();await report.getByRole('button',{name:'Next variant render diagnostics',exact:true}).click();
  expect(await report.getByLabel('Complete variant render diagnostics',{exact:true}).textContent()).toContain(value.diagnostics[16].message);
  await report.getByText('Captured identities and settings',{exact:true}).click();await expect(report).toContainText('44100 Hz');await expect(report).toContainText('-17.123456789 LUFS');await expect(report).toContainText('2021-02-03T04:05:06.000Z');
  await report.getByText('Complete variant render report JSON',{exact:true}).click();await expect(report.getByLabel('Complete variant render report JSON',{exact:true})).toBeVisible();
  expect(JSON.parse((await report.getByLabel('Complete variant render report JSON',{exact:true}).textContent())!)).toEqual(value);await noAutomaticActions(s);
});
test('describes every output and registration phase without treating terminal Cancel as settled execution',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);await data(s);const original=s.service.snapshot().jobs[0];
  const examples=[
    {output:'not-started',registration:'not-started',text:'No output render has started.',detail:'Media registration has not started.'},
    {output:'may-be-partial',registration:'failed',text:'may be incomplete',detail:'failed without a confirmed addition'},
    {output:'rendered-unverified',registration:'refused',text:'unverified',detail:'refused before a confirmed Media addition'},
    {output:'completed-retained',registration:'uncertain',text:'verified and is retained',detail:'may have committed'},
    {output:'completed-retained',registration:'committed',text:'verified and is retained',detail:'Cancellation does not undo this committed effect'},
  ]as const;
  for(const example of examples){const job=clone(original),value=ActiveVariantRenderEffectsSchema.parse(job.result);value.output=example.output;value.registration=example.registration;job.result=value;job.status='cancelled';job.cancellable=false;
    s.changes.push({kind:'Synthetic data-only phase presentation after real completed render',example});await page.evaluate(job=>window.__renderUiHarness.jobs([job]),job);
    await expect(jobReport(s)).toContainText(example.text);await expect(jobReport(s)).toContainText(example.detail);await expect(jobReport(s)).toContainText('Terminal status alone does not confirm execution has settled');
    await expect(button(s,'Keep settled report')).toHaveCount(0);
  }await noAutomaticActions(s);
});
for(const fault of ['extra','owner','proposal creation','kind']as const)test('withholds misleading variant report details for '+fault+' mismatch',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);await data(s);const job=clone(s.service.snapshot().jobs[0]),value=ActiveVariantRenderEffectsSchema.parse(job.result);
  if(fault==='extra')Object.assign(value,{sessionToken:'PRIVATE-unexpected'});
  else if(fault==='owner')job.ownerActorId='other-owner';
  else if(fault==='proposal creation')value.subject.proposal.createdAt='2020-01-01T00:00:00.000Z';else job.kind='pack';
  job.result=value;s.changes.push({kind:'Synthetic malformed descriptive job payload',fault});await page.evaluate(job=>window.__renderUiHarness.jobs([job]),job);
  await expect(jobReport(s)).toHaveCount(0);await expect(page.getByText('Variant render details are unavailable. Review current Jobs and Media before starting another deliberate render.',{exact:true})).toBeVisible();
  await expect(page.getByRole('note',{name:'Render source',exact:true})).toHaveCount(0);await noAutomaticActions(s);
});
test('keeps durable Media origin after job and variant disappearance and previews only on a later explicit action',async({page},info)=>{
  const s=await createScene(page,info);await complete(s);const asset=Object.values(current(s).assets).find(a=>a.renderOrigin)!,captured=clone(asset.renderOrigin),jobId=s.service.snapshot().jobs[0].id;
  let p=current(s);expect(await s.service.manageHumanVariants({action:'rename',expectedProject:frame(p),expectedVariant:activeFrame(p,s.ids[0]),name:'Later renamed variant'})).toMatchObject({kind:'edit',result:{status:'committed'}});
  p=current(s);expect(await s.service.manageHumanVariants({action:'discard',expectedProject:frame(p),expectedVariant:activeFrame(p,s.ids[0])})).toMatchObject({kind:'edit',result:{status:'committed'}});
  p=current(s);expect(await s.service.manageHumanVariants({action:'remove',expectedProject:frame(p),expectedProjectName:p.name,expectedVariant:clone(p.variants[s.ids[0]]),retention:'preserve-snapshots'})).toMatchObject({kind:'edit',result:{status:'committed'}});
  inside(s).jobs.delete(jobId);s.changes.push({kind:'Actual existing rename/discard/record-only removal then fixture volatile job disappearance, for downstream historical Media-origin presentation'});
  await push(s);await data(s);await expect(page.getByText('No live jobs',{exact:true})).toBeVisible();await origin(s).locator('summary').first().click();
  await expect(origin(s)).toContainText(captured!.subject.variant.name);await expect(origin(s)).not.toContainText('Later renamed variant');await expect(origin(s)).toContainText('Output frames');await expect(origin(s)).toContainText('16');
  await origin(s).getByText('Complete variant render origin JSON',{exact:true}).click();await expect(origin(s).getByLabel('Complete variant render origin JSON',{exact:true})).toBeVisible();
  expect(JSON.parse((await origin(s).getByLabel('Complete variant render origin JSON',{exact:true}).textContent())!)).toEqual(captured);await noAutomaticActions(s);
  await button(s,'Preview '+asset.name).click();await expect.poll(async()=>await page.evaluate(()=>window.__renderUiAudio.filter(a=>a.kind==='play').length)).toBe(1);
  expect(await page.evaluate(()=>window.__renderUiAudio.filter(a=>a.kind==='url').length)).toBe(1);expect(s.calls).toHaveLength(1);expect((await page.evaluate(()=>window.__renderUiHarness.get())).actions.place).toBe(0);
});
test('keeps old Media rows unchanged and bounds an invalid claimed origin without probing files',async({page},info)=>{
  const s=await createScene(page,info);await data(s);await expect(origin(s)).toHaveCount(0);await expect(button(s,'Preview Old source <literal>.wav')).toHaveCount(1);await noAutomaticActions(s);
  await page.evaluate(()=>{window.__renderUiHarness.mode('variants');window.__renderUiHarness.open(true);});await complete(s);await data(s);
  const observed=state(s),asset=Object.values(observed.project.assets).find(a=>a.renderOrigin)!;asset.renderOrigin!.output.sampleRate=0;await push(s,observed);s.changes.push({kind:'UI-only invalid origin payload after real committed output'});
  await expect(origin(s)).toHaveCount(0);await expect(page.getByText('Recorded variant render origin is unavailable.',{exact:true})).toBeVisible();await noAutomaticActions(s);
});
test('uses existing Jobs Cancel while rendering and shows its later retained output without registration',async({page},info)=>{
  const s=await createScene(page,info);s.renderGate=gate();await compare(s);await button(s,'Render compared variant to Media').click();await s.renderGate.entered;await expect(status(s)).toContainText('Render request accepted.');await push(s);await data(s);
  await button(s,'Cancel').click();await expect(jobReport(s)).toContainText('The job remains cancelled');expect(s.sideCalls.filter(c=>(c as{action?:string}).action==='cancelJob')).toHaveLength(1);
  s.renderGate.release();await settled(s);await push(s);await expect(jobReport(s)).toContainText('unverified');await expect(jobReport(s)).toContainText('refused before a confirmed Media addition');
  expect(Object.values(current(s).assets).filter(a=>a.renderOrigin)).toHaveLength(0);expect(s.calls).toHaveLength(1);await expect(button(s,'Cancel')).toHaveCount(0);await noAutomaticActions(s);
});
test('new report dispatch preserves an ordinary Main audition consumer as an adjacent integration',async({page},info)=>{
  const s=await createScene(page,info),at=nowIso(),job:AsyncJob={id:'ordinary-audition-fixture',ownerActorId:HUMAN_ACTOR.id,projectId:s.projectId,kind:'render',status:'completed',progress:1,message:'Ordinary Main audition',createdAt:at,updatedAt:at,cancellable:false,result:{action:'audition',renderSubject:{projectId:s.projectId,projectName:s.initialMain.name,revision:s.initialMain.revision,startTick:0},warnings:['Same existing warning','Same existing warning',''],partial:{cache:'retained',project:'asset-committed'}}};
  await push(s,{project:current(s),jobs:[job]});await data(s);s.changes.push({kind:'New adjacent existing Main audition data-only consumer, no producer campaign'});
  await expect(jobReport(s)).toHaveCount(0);await expect(page.getByRole('note',{name:'Render source',exact:true})).toContainText(s.initialMain.name);await expect(page.getByText('Same existing warning',{exact:true})).toHaveCount(1);
  expect(s.calls).toHaveLength(0);await noAutomaticActions(s);
});
for (const [width, long] of [[1280, false], [640, true]] as const) test('ordinary viewport '+width+' '+(long?'long':'normal')+' render disclosure and Jobs/Media origin layout',async({page},info)=>{
  await page.setViewportSize({width,height:1000});const s=await createScene(page,info,{long,warnings:long?['','Repeated warning','Repeated warning','Long warning <literal> &🙂 '+'x'.repeat(4000),...Array.from({length:17},(_,i)=>'Warning '+i)]:['Existing renderer warning']});await compare(s);
  await page.locator('.variants-dialog').evaluate(el=>{el.scrollTop=0;});await expect(button(s,'Render compared variant to Media')).toBeVisible();
  const modal=await page.evaluate(()=>{const element=document.querySelector('.variants-dialog')!,r=element.getBoundingClientRect(),a=document.querySelector('.active-variant-render-action')!.getBoundingClientRect();return{dialog:{x:r.x,y:r.y,width:r.width,height:r.height,clientHeight:element.clientHeight,scrollHeight:element.scrollHeight,scrollTop:element.scrollTop},action:{width:a.width,height:a.height},viewport:{width:innerWidth,height:innerHeight}};});
  const first=info.outputPath('variant-render-modal.png');await page.screenshot({path:first,fullPage:true});await info.attach('variant-render-modal',{path:first,contentType:'image/png'});
  await button(s,'Render compared variant to Media').click();await expect(status(s)).toContainText('Render request accepted.');await settled(s);await push(s);await data(s);
  await jobReport(s).getByText('Captured identities and settings',{exact:true}).click();await origin(s).locator('summary').first().click();await origin(s).getByText('Captured identities and settings',{exact:true}).click();
  await origin(s).getByText('Complete variant render origin JSON',{exact:true}).click();await expect(origin(s).getByLabel('Complete variant render origin JSON',{exact:true})).toBeVisible();
  const second=info.outputPath('variant-render-jobs-media.png');await page.screenshot({path:second,fullPage:true});await info.attach('variant-render-jobs-media',{path:second,contentType:'image/png'});
  const geometry=await page.evaluate(()=>({viewport:{width:innerWidth,height:innerHeight},document:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight},panels:[...document.querySelectorAll('.left-browser,.right-sidebar')].map(el=>({width:el.getBoundingClientRect().width,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight}))}));
  await info.attach('active-variant-render-layout.json',{body:Buffer.from(JSON.stringify({width,long,modal,geometry,qualification:'Original actual modal plus deliberate Jobs/Media document-flow sidebar state at ordinary1000-high viewport. Explicit fixture sidebar max360px; fullPage height and inner scroll are recorded, not native dock/window/AT/scaling acceptance. No image modification or aesthetic retake.'},null,2)),contentType:'application/json'});
  expect(modal.dialog.width).toBeLessThanOrEqual(width);expect(modal.dialog.height).toBeLessThanOrEqual(1000);expect(geometry.document.width).toBeLessThanOrEqual(width);for(const panel of geometry.panels)expect(panel.width).toBeLessThanOrEqual(360);await noAutomaticActions(s);
});
