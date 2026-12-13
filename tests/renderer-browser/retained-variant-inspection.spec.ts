import { isFixtureChild } from '../fixtures/owned-source-root';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { createId, HUMAN_ACTOR, migrateProject, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import { RetainedVariantInspectionRequestSchema, RetainedVariantInspectionResponseSchema, type RetainedVariantInspectionRequest, type RetainedVariantInspectionResponse } from '../../src/common/retained-variant-inspection';
import type { InspectionSeed } from './retained-variant-inspection-harness';
type FixtureSeed = InspectionSeed & { ownUndefinedSnapshotIds?: string[] };
type Call = { request: unknown; storedResult?: RetainedVariantInspectionResponse; deliveredResult?: unknown; phase: string; control?: string };
type Control = { mode: string; hold: boolean; entered: Promise<void>; enter(): void; gate: Promise<void>; release(): void; started: boolean };
type Internals = { projects: Map<string,AIMuseProject>; branches: Map<string,unknown>; operationIds: Map<string,unknown>; histories: Map<string,unknown> };
type Scene = { page: Page; info: TestInfo; root: string; service: ProjectService; projectId: string; ids: string[]; active?: string; seed: FixtureSeed; calls: Call[]; sideCalls: unknown[]; changes: unknown[]; known: Set<string>; pending: Promise<unknown>[]; controls: Control[]; next?: Control; effects: Record<string,number>; beforeEffects: Record<string,number>; initialMain: AIMuseProject; live: boolean };
declare global { interface Window {
  __retainedInspectionRead(request: RetainedVariantInspectionRequest): Promise<unknown>;
  __retainedInspectionManage(value: unknown): Promise<unknown>;
  __retainedInspectionReplies: number; __retainedInspectionUnexpected: string[];
  __retainedInspectionDigest: { hold(): void; release(): void; state(): { calls: number; pending: number } };
} }
let server: ViteDevServer, url: string;
const scenes = new Map<string,Scene[]>(), at = '2021-02-03T04:05:06.000Z';
const hash = (bytes: Buffer|string) => createHash('sha256').update(bytes).digest('hex');
const clone = <T,>(value:T):T => structuredClone(value);
const internals = (s:Scene) => s.service as unknown as Internals;
const current = (s:Scene) => s.service.getProject(s.projectId)!;
const meta = async(path:string) => { const b=await readFile(path);return{path,bytes:b.length,sha256:hash(b)}; };
test.beforeAll(async()=>{server=await createServer({configFile:resolve('vite.renderer.config.ts'),logLevel:'silent',server:{host:'127.0.0.1',port:0}});await server.listen();const address=server.httpServer?.address();if(!address||typeof address==='string')throw new Error('Inspection fixture did not bind.');url='http://127.0.0.1:'+address.port;});
test.afterAll(async()=>{await server.close();});
test.afterEach(async({page},info)=>{
  void page;
  const all=scenes.get(info.testId)??[];
  for(const s of all){s.live=false;await s.page.evaluate(()=>window.__retainedInspectionHarness?.mount(false)).catch(()=>undefined);await s.page.locator('dialog[open]').waitFor({state:'detached',timeout:2000}).catch(()=>undefined);}
  for(const s of all){for(const c of s.controls)c.release();await s.page.evaluate(()=>window.__retainedInspectionDigest?.release()).catch(()=>undefined);}
  await Promise.allSettled(all.flatMap(s=>s.pending));
  const subjects:{path:string;bytes:number;sha256:string}[]=[],absent:string[]=[],results:unknown[]=[];
  for(const s of all){
    await s.page.waitForFunction(count=>window.__retainedInspectionReplies===count&&window.__retainedInspectionDigest.state().pending===0,s.calls.length,{timeout:3000}).catch(cause=>s.changes.push({kind:'Client drain unavailable',reason:String(cause)}));
    for(const path of s.known){try{subjects.push(await meta(path));}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;absent.push(path);}}
    const state=await s.page.evaluate(()=>({harness:window.__retainedInspectionHarness.get(),unexpected:window.__retainedInspectionUnexpected,replies:window.__retainedInspectionReplies,digest:window.__retainedInspectionDigest.state()})).catch(cause=>({unavailable:String(cause)}));
    const report=join(s.root,'input-and-result.json');await writeFile(report,JSON.stringify({seed:s.seed,initialMain:s.initialMain,finalMain:current(s),calls:s.calls,sideCalls:s.sideCalls,changes:s.changes,beforeEffects:s.beforeEffects,finalEffects:s.effects,branchCacheKeys:[...internals(s).branches.keys()],operationMapKeys:[...internals(s).operationIds.keys()],state},null,2)+'\n',{flag:'wx'});subjects.push(await meta(report));results.push({root:s.root,calls:s.calls.length,state});
    expect(s.effects.start).toBe(0);
  }
  await info.attach('retained-variant-inspection-profile-subjects.json',{body:Buffer.from(JSON.stringify({subjects,absent},null,2)),contentType:'application/json'});
  await info.attach('retained-variant-inspection-case-result.json',{body:Buffer.from(JSON.stringify({results,errors:info.errors,qualification:'Actual VariantsDialog and exact670 ProjectService with real owned recorded snapshots. Inert graph/journal/trace adapters; native startup forbidden. Browser digest gates and controlled delivery delay/throw/malformed data occur around a real settled server result, not new storage fault evidence. Detached fixture Main replacement is labelled. Teardown retires UI before releasing and draining all tracked calls/digests, then hashes only named fixture files. No real profile/Electron/native/audio/MCP/formal/CU/assistive-technology acceptance.'},null,2)),contentType:'application/json'});
});
async function snapshotFiles(s:Scene){for(const p of s.service.getProjects())for(const asset of Object.values(p.assets))if(asset.kind==='checkpoint'){const path=s.service.getAssetSource(p.id,asset.id);if(path){expect(isFixtureChild(s.root, path)).toBe(true);s.known.add(path);}}}
async function substitute(s:Scene,role:'base'|'variant',edit:(p:AIMuseProject)=>void){
  const main=clone(current(s)),record=main.variants[s.ids[0]],id=role==='base'?main.checkpoints[record.baseCheckpointId].snapshotAssetId:record.snapshotAssetId!,path=s.service.getAssetSource(main.id,id)!;
  const original=await readFile(path),backup=join(s.root,'original-'+role+'.json');await writeFile(backup,original,{flag:'wx'});s.known.add(backup);
  const data=JSON.parse(original.toString())as AIMuseProject;edit(data);migrateProject(clone(data));const bytes=Buffer.from(JSON.stringify(data)+'\n');await writeFile(path,bytes);
  main.assets[id].byteLength=bytes.length;main.assets[id].sha256=hash(bytes);internals(s).projects.set(main.id,main);s.changes.push({kind:'Owned snapshot substitution before visible inspection',role,path,originalSha256:hash(original),nextSha256:hash(bytes)});
}
async function replaceMain(s:Scene,edit:(p:AIMuseProject)=>void,publish=true){const next=clone(current(s));edit(next);internals(s).projects.set(next.id,next);s.changes.push({kind:'Detached Main fixture replacement',projectId:next.id});if(publish)await s.page.evaluate(p=>window.__retainedInspectionHarness.project(p),next);return next;}
async function createScene(page:Page,info:TestInfo,options:{status?:'merged'|'discarded';layout?:'same'|'omitted'|'undefined';rich?:boolean;long?:boolean;active?:boolean}={}):Promise<Scene>{
  const all=scenes.get(info.testId)??[],root=info.outputPath('profile-'+all.length);await mkdir(root,{recursive:true});const effects:Record<string,number>={start:0,prepare:0,commitGraph:0,abort:0,sync:0,clear:0,recover:0,append:0,snapshot:0,compact:0,remove:0,trace:0};
  const audio=new AudioEngineController();Object.assign(audio,{
    start:async()=>{effects.start++;throw new Error('Native startup forbidden.');},
    prepareProject:async(p:AIMuseProject)=>{effects.prepare++;return{graphRevision:p.revision};},commitPreparedProject:async(p?:AIMuseProject)=>{effects.commitGraph++;return{graphRevision:p?.revision??0};},
    abortPreparedProject:async()=>{effects.abort++;},synchronizeProject:async(p:AIMuseProject)=>{effects.sync++;return{graphRevision:p.revision};},clearProject:async()=>{effects.clear++;},
  });
  const journal=new RecoveryJournal(join(root,'recovery'));Object.assign(journal,{recover:async()=>{effects.recover++;return[];},appendTransaction:async()=>{effects.append++;},appendSnapshot:async()=>{effects.snapshot++;},compact:async()=>{effects.compact++;},remove:async()=>{effects.remove++;}});
  const trace=new TransactionTraceStore(join(root,'trace'));Object.assign(trace,{append:async()=>{effects.trace++;}});
  const service=new ProjectService({appVersion:'renderer-source-fixture',checkpointRoot:join(root,'checkpoints'),journal,trace,audio});await service.initialize();const projectId=service.getActiveProjectId()!;
  const s:Scene={page,info,root,service,projectId,ids:[],seed:{project:service.getProject(projectId)!},calls:[],sideCalls:[],changes:[],known:new Set(),pending:[],controls:[],effects,beforeEffects:{},initialMain:service.getProject(projectId)!,live:true};all.push(s);scenes.set(info.testId,all);
  const tx=(operations:ProjectOperation[]):ProjectTransaction=>({id:createId('tx'),clientOperationId:createId('op'),projectId,actor:HUMAN_ACTOR,label:'Inspection UI fixture setup',createdAt:nowIso(),checkpointPolicy:'none',operations});
  for(let i=0;i<2;i++){const{variantId}=await service.createBranch(projectId,i?'Other retained proposal':options.long?('Proposal <img src=x> &🙂 '+'long label '.repeat(18)).slice(0,200):'Proposal <img src=x> &🙂');s.ids.push(variantId);
    expect(await service.applyBranch(variantId,tx([{kind:'project.rename',name:i?'Other recorded snapshot':'Recorded proposal é <literal>'}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
    expect(await service.apply(tx([{kind:'variant.update',variantId,changes:{status:options.status??'discarded'}}]),HUMAN_ACTOR)).toMatchObject({status:'committed'});
  }
  if(options.active){s.active=(await service.createBranch(projectId,'Active adjacent proposal')).variantId;}
  if(options.rich||options.long){
    await substitute(s,'base',p=>{p.revision=37;p.updatedAt='2020-01-02T03:04:05.000Z';p.lyrics='';});
    await substitute(s,'variant',p=>{
      p.revision=83;p.updatedAt=at;p.name=options.long?('Recorded <img src=x> &🙂 '+'full subject '.repeat(18)).slice(0,200):'Recorded proposal é <literal>';
      p.lyrics='\n é <img src=x> &🙂 '+(options.long?'Long literal lyric line\n'.repeat(120):'');p.settings.masterLufsTarget=-17.123456789;p.settings.sampleRate=96000;
      const master=Object.values(p.tracks).find(t=>t.kind==='master')!;master.gainDb=-1.123456789;
      for(let i=0;i<123;i++){const id=i===0?'constructor':i===1?'revision':i===2?'updatedAt':'recorded-track-'+i;p.tracks={...p.tracks,[id]:{...clone(master),id,kind:'audio',name:('Literal <img> é🙂 '+i+(options.long?' '+'long track '.repeat(12):'')).slice(0,200),clipIds:[],deviceIds:[],automationLaneIds:[],childTrackIds:[],routing:{...master.routing,outputTrackId:master.id},parentId:undefined}};p.trackOrder.push(id);}
    });
    await replaceMain(s,p=>{p.lyrics=' \n';const master=Object.values(p.tracks).find(t=>t.kind==='master')!;master.name='Main-only master';master.gainDb=-2.987654321;},false);
  }
  if(options.layout)await replaceMain(s,p=>{const r=p.variants[s.ids[0]];if(options.layout==='same')r.snapshotAssetId=p.checkpoints[r.baseCheckpointId].snapshotAssetId;else if(options.layout==='undefined')r.snapshotAssetId=undefined;else delete r.snapshotAssetId;},false);
  await snapshotFiles(s);s.seed={project:current(s),...(options.layout==='undefined'?{ownUndefinedSnapshotIds:[s.ids[0]]}:{})};s.initialMain=clone(s.seed.project);s.beforeEffects=clone(effects);
  await page.exposeFunction('__retainedInspectionRead',(request:unknown)=>{
    const promise=(async()=>{if(!s.live)throw new Error('Fixture owner retired.');const call:Call={request:clone(request),phase:'received'};s.calls.push(call);const control=s.next;s.next=undefined;if(control)control.started=true;
      const result=await service.inspectRetainedVariant(request);call.storedResult=clone(result);call.phase='server-settled';let delivered:unknown=clone(result);
      if(control&&control.mode!=='normal'){call.control='Synthetic '+control.mode+' delivery after real server settlement.';
        if(control.mode==='extra')delivered={...result,comparisonCapture:{authority:'forbidden'}};
        if(control.mode==='record'&&result.ok)delivered={...result,inspection:{...result.inspection,record:{...result.inspection.record,name:'Different original'}}};
        if(control.mode==='main'&&result.ok)delivered={...result,inspection:{...result.inspection,main:{...result.inspection.main,revision:result.inspection.main.revision+1}}};
        if(control.mode==='reference'&&result.ok)delivered={...result,inspection:{...result.inspection,variant:{...result.inspection.variant,assetId:'wrong-asset'}}};
        if(control.mode==='details'&&result.ok){const comparison={...result.inspection.comparison};delete comparison.trackChanges;delivered={...result,inspection:{...result.inspection,comparison}};}
        if(control.mode==='conflict'||control.mode==='unavailable'||control.mode==='invalid')delivered={ok:false,code:control.mode,message:'PRIVATE reply detail should not echo'};
      }
      call.deliveredResult=clone(delivered);if(control){control.enter();if(control.hold)await control.gate;if(control.mode==='throw'){call.phase='rejected';throw new Error('PRIVATE transport failure');}}
      call.phase='returned';return delivered;
    })();s.pending.push(promise);return promise;
  });
  await page.exposeFunction('__retainedInspectionManage',async(value:unknown)=>{if(!s.live)throw new Error('Fixture retired.');const result=await service.manageHumanVariants(value);s.sideCalls.push({request:clone(value),result:clone(result)});return result;});
  await page.exposeFunction('__retainedInspectionGetProject',()=>current(s));
  await page.addInitScript((seed:FixtureSeed)=>{
    // addInitScript serializes object seeds as JSON; preserve this explicit own-undefined fixture separately.
    for(const id of seed.ownUndefinedSnapshotIds??[])seed.project.variants[id].snapshotAssetId=undefined;
    window.__retainedInspectionSeed=seed;window.__retainedInspectionReplies=0;window.__retainedInspectionUnexpected=[];
    const realDigest=crypto.subtle.digest.bind(crypto.subtle);let held=false,release:()=>void=()=>undefined,gate=Promise.resolve(),calls=0,pending=0;
    crypto.subtle.digest=async(...args:Parameters<SubtleCrypto['digest']>)=>{calls++;pending++;try{const result=await realDigest(...args);if(held)await gate;return result;}finally{pending--;}};
    window.__retainedInspectionDigest={hold:()=>{held=true;gate=new Promise<void>(resolve=>{release=resolve;});},release:()=>{held=false;release();},state:()=>({calls,pending})};
    const partial={inspectRetainedVariant:async(request:RetainedVariantInspectionRequest)=>{try{return await window.__retainedInspectionRead(request);}finally{window.__retainedInspectionReplies++;}},manageHumanVariants:(value:unknown)=>window.__retainedInspectionManage(value)};
    window.aimuse=new Proxy(partial,{get(target,key){if(key in target)return target[key as keyof typeof target];if(key==='then')return undefined;return()=>{window.__retainedInspectionUnexpected.push(String(key));throw new Error('Unexpected application action '+String(key));};}})as unknown as AIMuseDesktopAPI;
  },s.seed);
  const path='/__retained-inspection-fixture',html=await server.transformIndexHtml(path,'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/retained-variant-inspection-harness.tsx"></script></body></html>');
  await page.route('**'+path,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto(url+path);await page.waitForFunction(()=>Boolean(window.__retainedInspectionHarness));await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[0]);return s;
}
function next(s:Scene,mode='normal',hold=false){let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});const c={mode,hold,entered,enter,gate,release,started:false};s.controls.push(c);s.next=c;return c;}
const button=(s:Scene,label:string)=>s.page.getByRole('button',{name:label,exact:true});
const panel=(s:Scene)=>s.page.getByRole('region',{name:'Retained inactive variant inspection',exact:true});
const article=(s:Scene)=>s.page.getByRole('article',{name:'Historical retained proposal',exact:true});
const status=(s:Scene)=>s.page.getByRole('status',{name:'Retained inspection status',exact:true});
async function inspect(s:Scene){await button(s,'Inspect retained proposal').click();await expect(article(s)).toBeVisible();}
async function refresh(s:Scene){await button(s,'Refresh retained inspection').click();await expect(status(s)).toContainText('Historical comparison ready.');}
async function unchanged(s:Scene){expect(s.effects).toEqual(s.beforeEffects);expect(s.sideCalls).toEqual([]);expect(await s.page.evaluate(()=>window.__retainedInspectionUnexpected)).toEqual([]);expect(current(s)).toEqual(s.initialMain);const state=await s.page.evaluate(()=>window.__retainedInspectionHarness.get());expect(state.refreshes).toBe(0);}
test('[671 baseline] exposes explicit Inspect in actual inactive dialog',async({page},info)=>{const s=await createScene(page,info);await expect(page.getByLabel('Selected saved variant identity',{exact:true})).toContainText(s.ids[0]);expect(s.calls).toHaveLength(0);await expect(button(s,'Inspect retained proposal')).toHaveCount(1);});
for(const statusValue of ['merged','discarded']as const)test('explicitly inspects '+statusValue+' proposal with literal metadata and no authority effects',async({page},info)=>{
  const s=await createScene(page,info,{status:statusValue});expect(s.calls).toHaveLength(0);await expect(button(s,'Compare variant')).toHaveCount(0);await expect(button(s,'Merge reviewed variant')).toHaveCount(0);await expect(button(s,'Discard variant')).toHaveCount(0);
  await inspect(s);expect(s.calls).toHaveLength(1);const call=s.calls[0],request=RetainedVariantInspectionRequestSchema.parse(call.request),response=RetainedVariantInspectionResponseSchema.parse(call.storedResult);expect(request.expectedMainSha256).toBe(hash(JSON.stringify(s.seed.project)));expect(request.expectedVariant).toEqual(s.seed.project.variants[s.ids[0]]);expect(response.ok).toBe(true);
  await expect(article(s)).toContainText('Proposal <img src=x> &🙂');await expect(article(s)).toContainText(statusValue);await expect(article(s).locator('img')).toHaveCount(0);await expect(article(s)).toContainText('does not reconstruct the original merge outcome');
  await article(s).getByText('Recorded identities and original timestamps',{exact:true}).click();await expect(article(s)).toContainText(s.seed.project.createdAt);await expect(article(s)).toContainText(s.ids[0]);expect(JSON.stringify(call.storedResult)).not.toContain('comparisonCapture');await unchanged(s);
});
for(const layout of ['same','omitted','undefined']as const)test('discloses '+layout+' Variant snapshot reference without fallback confusion',async({page},info)=>{
  const s=await createScene(page,info,{layout});await inspect(s);await expect(article(s)).toContainText(layout==='same'?'Recorded Variant snapshot reference uses the same asset as Base.':'No optional Variant snapshot reference was recorded. Using the retained Base snapshot.');await unchanged(s);
});
test('preserves full literal text, empty values, settings precision, 123 track pages and order',async({page},info)=>{
  const s=await createScene(page,info,{rich:true});await inspect(s);await expect(article(s)).toContainText('Project revision 37');await expect(article(s)).toContainText('Project revision 83');
  await article(s).getByText('Recorded identities and original timestamps',{exact:true}).click();await expect(article(s)).toContainText('2020-01-02T03:04:05.000Z');await expect(article(s)).toContainText(at);
  await article(s).getByText('Lyrics values',{exact:true}).click();await expect(article(s).getByLabel('Lyrics base',{exact:true})).toHaveText('');expect(await article(s).getByLabel('Lyrics main',{exact:true}).textContent()).toBe(' \n');expect(await article(s).getByLabel('Lyrics variant',{exact:true}).textContent()).toBe('\n é <img src=x> &🙂 ');await expect(article(s).getByText('Empty text',{exact:true})).toHaveCount(1);
  await article(s).getByText('Project settings values',{exact:true}).click();await expect(article(s).getByLabel('Master loudness target variant',{exact:true})).toHaveText('-17.123456789 LUFS');
  await article(s).getByText('Supported collection counts',{exact:true}).first().click();await expect(article(s).getByRole('row',{name:/Tracks/})).toContainText('123 added');await expect(article(s).getByRole('row',{name:/Tracks/})).toContainText('1 changed');
  await article(s).getByText('Track changes',{exact:true}).click();const rows=article(s).getByLabel('Captured track changes',{exact:true});await expect(rows.locator(':scope > li')).toHaveCount(50);
  for(let i=0;i<2;i++)await button(s,'Next track changes page').click();await expect(rows.locator(':scope > li')).toHaveCount(24);await expect(rows).toContainText('Literal <img> é🙂 122');await expect(button(s,'Next track changes page')).toBeDisabled();
  await article(s).getByText('Track order values',{exact:true}).click();for(let i=0;i<2;i++)await button(s,'Next track order page').click();await expect(article(s).getByLabel('Track order variant',{exact:true})).toContainText('recorded-track-122');await expect(article(s).getByLabel('Track order base',{exact:true})).toBeEmpty();
  await article(s).getByText('Complete historical inspection data',{exact:true}).click();const literal=article(s).getByLabel('Complete historical inspection data text',{exact:true});await expect(literal).toContainText('-1.123456789');await expect(literal).toContainText('-2.987654321');await expect(literal).toContainText('constructor');await expect(article(s).getByLabel('Inspection coverage',{exact:true})).toContainText('Unrepresented; no unchanged or fully inspected claim');await expect(article(s)).toContainText('current file availability');await unchanged(s);
});
test('marks Main observation changes sticky outdated and atomically replaces all details only on Refresh',async({page},info)=>{
  const s=await createScene(page,info,{rich:true});await inspect(s);await article(s).getByText('Track changes',{exact:true}).click();await button(s,'Next track changes page').click();
  await replaceMain(s,p=>{p.name='New Main capture';});await expect(panel(s).getByLabel('Retained inspection outdated',{exact:true})).toBeVisible();expect(s.calls).toHaveLength(1);
  await replaceMain(s,p=>{p.name=s.initialMain.name;});await expect(panel(s).getByLabel('Retained inspection outdated',{exact:true})).toBeVisible();
  await replaceMain(s,p=>{p.name='Final Main capture';});await refresh(s);expect(s.calls).toHaveLength(2);await expect(panel(s).getByLabel('Retained inspection outdated',{exact:true})).toHaveCount(0);await expect(article(s)).toContainText('Final Main capture');await article(s).getByText('Track changes',{exact:true}).click();await expect(article(s).getByRole('navigation',{name:'Track changes pages',exact:true})).toContainText('Page 1 of 3');expect(s.effects).toEqual(s.beforeEffects);
});
for(const mode of ['conflict','unavailable','invalid','throw','extra','record','main','reference','details'])test('keeps failed '+mode+' Refresh explicitly unrefreshed with bounded feedback',async({page},info)=>{
  const s=await createScene(page,info);await inspect(s);const before=await article(s).textContent();next(s,mode);await button(s,'Refresh retained inspection').click();await expect(status(s)).toContainText(mode==='conflict'?'changed during inspection':mode==='unavailable'?'snapshots are unavailable':mode==='invalid'?'request was not accepted':'not confirmed');
  await expect(panel(s).getByLabel('Retained inspection outdated',{exact:true})).toBeVisible();expect(await article(s).textContent()).toBe(before);await expect(status(s)).not.toContainText('PRIVATE');expect(s.calls).toHaveLength(2);await unchanged(s);
});
test('synchronously gates repeated pointer activation, IME and repeated activation keys without focus steal',async({page},info)=>{
  const s=await createScene(page,info),control=next(s,'normal',true);await button(s,'Inspect retained proposal').evaluate(element=>{element.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));element.dispatchEvent(new KeyboardEvent('keydown',{key:' ',repeat:true,bubbles:true,cancelable:true}));(element as HTMLButtonElement).click();(element as HTMLButtonElement).click();});
  await control.entered;expect(s.calls).toHaveLength(1);await expect(button(s,'Refresh retained inspection')).toHaveAttribute('aria-disabled','true');const focus=page.getByLabel('Find saved variants',{exact:true});await focus.focus();control.release();await expect(article(s)).toBeVisible();await expect(focus).toBeFocused();await unchanged(s);
});
for(const change of ['selection','selection-roundtrip','record','remove','reactivate','project','incarnation','close','close-roundtrip','unmount','open-membership','main']as const)test('retires late inspection after '+change,async({page},info)=>{
  const s=await createScene(page,info),control=next(s,'normal',true);await button(s,'Inspect retained proposal').click();await control.entered;
  if(change==='selection')await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[1]);
  else if(change==='selection-roundtrip')await page.getByLabel('Saved variants',{exact:true}).evaluate((element,ids)=>{const select=element as HTMLSelectElement;for(const id of ids){select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));}},[s.ids[1],s.ids[0]]);
  else if(change==='record')await replaceMain(s,p=>{p.variants[s.ids[0]].name='Replacement retained record';});
  else if(change==='remove')await replaceMain(s,p=>{delete p.variants[s.ids[0]];});
  else if(change==='reactivate')await replaceMain(s,p=>{p.variants[s.ids[0]].status='active';});
  else if(change==='project')await page.evaluate(p=>{window.__retainedInspectionHarness.project(p);window.__retainedInspectionHarness.openProjects([p.id]);},{...clone(s.initialMain),id:'different-project'});
  else if(change==='incarnation')await page.evaluate(p=>window.__retainedInspectionHarness.project(p),{...clone(s.initialMain),createdAt:'2022-02-03T04:05:06.000Z'});
  else if(change==='close')await button(s,'Close variants dialog').click();
  else if(change==='close-roundtrip'){await button(s,'Close variants dialog').click();await page.getByRole('button',{name:'Open variants',exact:true}).click();}
  else if(change==='unmount')await page.evaluate(()=>window.__retainedInspectionHarness.mount(false));
  else if(change==='open-membership')await page.evaluate(()=>window.__retainedInspectionHarness.openProjects([]));
  else await replaceMain(s,p=>{p.name='Changed Main during reply';});
  control.release();await expect.poll(()=>s.calls[0].phase).toBe('returned');await expect.poll(()=>page.evaluate(()=>window.__retainedInspectionReplies)).toBe(1);await expect(article(s)).toHaveCount(0);expect(s.calls).toHaveLength(1);expect(s.effects).toEqual(s.beforeEffects);expect(s.sideCalls).toEqual([]);
});
for(const change of ['selection-roundtrip','close','main']as const)test('retires '+change+' during request digest before API dispatch',async({page},info)=>{
  const s=await createScene(page,info);await page.evaluate(()=>window.__retainedInspectionDigest.hold());await button(s,'Inspect retained proposal').click();await expect.poll(()=>page.evaluate(()=>window.__retainedInspectionDigest.state().pending)).toBe(1);expect(s.calls).toHaveLength(0);
  if(change==='selection-roundtrip')await page.getByLabel('Saved variants',{exact:true}).evaluate((element,ids)=>{const select=element as HTMLSelectElement;for(const id of ids){select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));}},[s.ids[1],s.ids[0]]);
  else if(change==='close')await button(s,'Close variants dialog').click();else await replaceMain(s,p=>{p.lyrics='Main changed before digest returned';});
  await page.evaluate(()=>window.__retainedInspectionDigest.release());await expect.poll(()=>page.evaluate(()=>window.__retainedInspectionDigest.state().pending)).toBe(0);expect(s.calls).toHaveLength(0);await expect(article(s)).toHaveCount(0);expect(s.effects).toEqual(s.beforeEffects);
});
test('old reply cannot replace a newer selection inspection',async({page},info)=>{
  const s=await createScene(page,info),control=next(s,'normal',true);await button(s,'Inspect retained proposal').click();await control.entered;await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[1]);await inspect(s);await expect(article(s)).toContainText('Other retained proposal');control.release();await expect.poll(()=>page.evaluate(()=>window.__retainedInspectionReplies)).toBe(2);await expect(article(s)).toContainText('Other retained proposal');await expect(article(s)).not.toContainText('Proposal <img src=x> &🙂');await unchanged(s);
});
test('filtering preserves selected inspection without automatically reading again',async({page},info)=>{
  const s=await createScene(page,info);await inspect(s);await page.getByLabel('Find saved variants',{exact:true}).fill('no matching proposal');await page.getByLabel('Saved variant status',{exact:true}).selectOption('active');await expect(page.getByLabel('Selected saved variant identity',{exact:true})).toContainText(s.ids[0]);await expect(article(s)).toBeVisible();expect(s.calls).toHaveLength(1);await unchanged(s);
});
test('adjacent active comparison remains separate from inactive inspection',async({page},info)=>{
  const s=await createScene(page,info,{active:true});await inspect(s);await page.getByLabel('Saved variants',{exact:true}).selectOption(s.active!);await expect(panel(s)).toHaveCount(0);await button(s,'Compare variant').click();await expect(page.getByRole('status',{name:'Variant action',exact:true})).toContainText('Comparison ready.');expect(s.calls).toHaveLength(1);expect(s.sideCalls).toHaveLength(1);await page.getByLabel('Saved variants',{exact:true}).selectOption(s.ids[0]);await expect(panel(s)).toBeVisible();await expect(page.getByRole('heading',{name:'Comparison',exact:true})).toHaveCount(0);expect(s.effects).toEqual(s.beforeEffects);
});
test('adjacent independently reviewed Remove preserves snapshots and retires inspection',async({page},info)=>{
  const s=await createScene(page,info);await inspect(s);const files=await Promise.all([...s.known].map(meta)),snapshots=clone(current(s).assets),checkpoints=clone(current(s).checkpoints);
  await page.getByText('Remove an inactive saved variant',{exact:true}).click();await button(s,'Begin inactive variant removal').click();await expect(button(s,'Remove reviewed inactive variant')).toBeFocused();await button(s,'Remove reviewed inactive variant').click();await expect(page.getByRole('status',{name:'Variant action',exact:true})).toContainText('Inactive variant removed.');
  expect(current(s).variants).not.toHaveProperty(s.ids[0]);expect(current(s).assets).toEqual(snapshots);expect(current(s).checkpoints).toEqual(checkpoints);expect(await Promise.all([...s.known].map(meta))).toEqual(files);expect(s.sideCalls).toHaveLength(1);expect(s.calls).toHaveLength(1);await expect(article(s)).toHaveCount(0);expect(s.effects.start).toBe(0);
});
for (const [width, long] of [[1280, false], [640, true]] as const) test('ordinary modal layout '+width+' '+(long?'long':'normal'),async({page},info)=>{
  await page.setViewportSize({width,height:1000});const s=await createScene(page,info,{rich:true,long});await inspect(s);
  const capture=async(name:string)=>{const path=info.outputPath(name+'.png');await page.screenshot({path});await info.attach(name,{path,contentType:'image/png'});};
  await panel(s).getByRole('heading',{name:'Inspect a retained proposal',exact:true}).scrollIntoViewIfNeeded();await capture('inspection-scope');
  await article(s).getByText('Track changes',{exact:true}).click();await button(s,'Next track changes page').click();await button(s,'Next track changes page').scrollIntoViewIfNeeded();await capture('inspection-detail-pages');
  const geometry=await page.evaluate(()=>{const d=document.querySelector('.variants-dialog')!,p=document.querySelector('.retained-variant-inspection')!,r=d.getBoundingClientRect(),q=p.getBoundingClientRect();return{viewport:{width:innerWidth,height:innerHeight},dialog:{x:r.x,y:r.y,width:r.width,height:r.height,clientHeight:d.clientHeight,scrollHeight:d.scrollHeight,scrollTop:d.scrollTop},panel:{width:q.width},documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight};});
  await info.attach('retained-variant-inspection-layout.json',{body:Buffer.from(JSON.stringify({width,long,geometry,qualification:'Actual HTMLDialogElement and production modal CSS, ordinary1000 viewport; two deliberate modal scroll positions, original screenshots. Headless renderer only, not native/AT/scaling acceptance.'},null,2)),contentType:'application/json'});
  expect(geometry.documentWidth).toBeLessThanOrEqual(width);expect(geometry.dialog.width).toBeLessThanOrEqual(width);expect(geometry.panel.width).toBeGreaterThan(0);await unchanged(s);
});
