import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { createProject, type AsyncJob } from '@aimuse/core';
import { ExportReportLibrary, EXPORT_REPORT_LIBRARY_FILENAME } from '../../src/main/export-report-library';
import { emptyRetainedExportReportLibrary, validateRetainedExportReport, type RetainedExportReport, type RetainedExportReportLibraryDocument, type RetainedExportReportRequest, type RetainedExportReportResponse } from '../../src/common/export-reports';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import type { ExportReportsSeed } from './export-reports-harness';
type Call = { request: unknown; storedResult?: RetainedExportReportResponse; deliveredResult?: RetainedExportReportResponse; phase: string; controlled?: string };
type Control = { action: string; hold: boolean; throwAfter?: boolean; unconfirmedAfter?: boolean; malformedAfter?: boolean; started: boolean; entered: Promise<void>; enteredResolve(): void; release(): void; gate: Promise<void>; settled: Promise<void>; settle(): void };
type Scene = { page: Page; info: TestInfo; profile: string; file: string; store: ExportReportLibrary; reports: Map<string,unknown>; report: RetainedExportReport; seed: ExportReportsSeed; calls: Call[]; sideCalls: unknown[]; controls: Control[]; next?: Control };
declare global { interface Window { __exportReportManage(request: RetainedExportReportRequest): Promise<RetainedExportReportResponse>; __exportReportClientReplies: number; __exportReportUnexpected: string[] } }
let server: ViteDevServer, url: string;
const scenes = new Map<string, Scene[]>(), at = '2026-01-03T01:02:03.000Z';
test.beforeAll(async () => { server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } }); await server.listen(); const address=server.httpServer?.address(); if(!address||typeof address==='string')throw new Error('Report fixture server did not bind.'); url='http://127.0.0.1:'+address.port; });
test.afterAll(async()=>{await server.close();});
test.afterEach(async({page},info)=>{
  const all=scenes.get(info.testId)??[];
  if(info.status!==info.expectedStatus)for(const scene of all){
    let retirement='retired';try{await scene.page.evaluate(()=>window.__exportReportsHarness?.mount(false));await scene.page.locator('.right-sidebar').waitFor({state:'detached',timeout:2000});}catch(cause){retirement=String(cause);}
    scene.sideCalls.push({kind:'Failure-only fixture owner retirement before releasing held replies; prevents cleanup continuations from creating new Keep requests after the profile snapshot.',retirement});
  }
  for(const scene of all)for(const control of scene.controls)control.release();
  await Promise.all(all.flatMap(scene=>scene.controls.filter(control=>control.started).map(control=>control.settled)));
  const subjects:{path:string;bytes:number;sha256:string}[]=[], absent:string[]=[], profiles:unknown[]=[];
  for(const scene of all){
    let bytes:Buffer|undefined;try{bytes=await readFile(scene.file);}catch(cause){if((cause as NodeJS.ErrnoException).code!=='ENOENT')throw cause;}
    if(bytes)subjects.push({path:scene.file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});else absent.push(scene.file);
    const state=await scene.page.evaluate(()=>({harness:window.__exportReportsHarness?.get(),unexpected:window.__exportReportUnexpected,clientReplies:window.__exportReportClientReplies})).catch(cause=>({unavailable:String(cause)}));
    profiles.push({profile:scene.profile,seed:scene.seed,report:scene.report,calls:scene.calls,sideCalls:scene.sideCalls,state,finalBytesUtf8:bytes?.toString('utf8'),exists:Boolean(bytes)});
  }
  await info.attach('export-report-profile-subjects.json',{body:Buffer.from(JSON.stringify({subjects,absent},null,2)),contentType:'application/json'});
  await info.attach('export-report-editor-input-and-result.json',{body:Buffer.from(JSON.stringify({profiles,errors:info.errors,qualification:'Actual RightSidebar Jobs integration and useJobActions, real isolated ExportReportLibrary with explicit frozen settled-snapshot Map. Producer settlement/backend54 remains separately668; controlled reply delay/loss/unconfirmed/malformed delivery is labelled after real store settlement. Inactive Inspector/Structure props inert; controlled live command stubs, no real profiles/native/Electron IPC/MCP/authenticated job execution/formal acceptance. Explicit360px document-flow Sidebar/fullPage at ordinary1000 viewport is not native dock/scroll acceptance.'},null,2)),contentType:'application/json'});
  void page;
});
function sample(projectId:string,long=false):RetainedExportReport{
  const sourceName=long?('Captured <img src=x> &🙂 source · '+'Long recorded source '.repeat(12)).slice(0,200):'Captured source project', ownerName=long?('Recorded &🙂 producer · '+'Long recorded owner '.repeat(12)).slice(0,200):'Recorded producer';
  const marker=(id:string,tick:number,name:string,endTick?:number)=>({id,revision:7,createdAt:at,updatedAt:at,createdBy:'recorded-agent',updatedBy:'recorded-agent',tick,name,color:'#123456',kind:'cue' as const,...(endTick===undefined?{}:{endTick})});
  const measurement={method:'ITU-R BS.1770-5 mono/stereo' as const,integratedLufs:-18.123456789,samplePeak:0.23456789,shortBlockPadded:true};
  return validateRetainedExportReport({
    executionId:'export-fixture-one',exportKind:'master',format:'wav',projectId,source:{name:sourceName,revision:17},owner:{id:'recorded-agent',name:ownerName,kind:'agent'},
    status:'cancelled',createdAt:at,updatedAt:'2026-01-03T01:02:07.000Z',message:'The final recorded cancellation left output uncertain.',
    requestedLocation:'/recorded/requested/'+(long?'long-folder/'.repeat(45):'')+'mix <literal> &🙂.wav',destination:'/recorded/output/'+(long?'long-output-folder/'.repeat(36):'')+'historical mix.wav',
    warnings:['Duplicate recorded warning','Duplicate recorded warning','',...Array.from({length:14},(_,i)=>'Complete warning '+(i+4)+(long?' · '+'long literal warning <img src=x> &🙂 '.repeat(8):''))],
    fallbackReport:'Complete first fallback line <img src=x>\nComplete second fallback line &🙂'+(long?'\n'+'Full fallback text '.repeat(80):''),
    partial:{output:'may-be-partial',project:'save-may-have-completed'},error:{code:'recorded-export-error',message:'Original final error summary',retryable:false},
    loudness:{targetLufs:-18,input:{...measurement,integratedLufs:null},normalized:measurement,output:{...measurement,samplePeak:0.123456789},appliedGainDb:-2.123456789,peakLimited:false,samplePeakCeiling:0.98,clippedSamples:3,masterGainDb:-1.25,masterPan:-0.15,masterMuted:false,masterAutomation:['gainDb','pan']},
    cueMetadata:{projectId,revision:17,startTick:0,endTick:960,sampleRate:48000,durationSamples:24000,cuePoints:[{cueId:2,marker:marker('recorded-cue-1',0,'Start é'),frame:0,label:'Start é'},{cueId:3,marker:marker('recorded-cue-2',240,'Literal &🙂 cue'),frame:6000,labelOmission:'Complete label omitted from WAV; original name retained.'}],cueOmissions:[{marker:marker('recorded-cue-range',480,'Original ranged cue',720),reason:'Ranged cue omitted from point cues.'}],warnings:['Whole cue warning','Whole cue warning']},
  });
}
function liveJob(report:RetainedExportReport):AsyncJob{
  return{id:report.executionId,ownerActorId:report.owner.id,projectId:report.projectId,kind:report.exportKind==='pack'?'pack':'render',status:report.status,progress:1,message:'Live export result',createdAt:report.createdAt,updatedAt:report.updatedAt,cancellable:false,result:{destination:report.destination,warnings:report.warnings,fallbackReport:report.fallbackReport,loudness:report.loudness,partial:report.partial}};
}
function succeeded(value:RetainedExportReportResponse){if(!value.ok)throw new Error(value.message);return value;}
async function inspect(scene:Scene){const result=await scene.store.manage({action:'read'});scene.sideCalls.push({kind:'fixture inspection',request:{action:'read'},result});return succeeded(result);}
async function seedKept(scene:Scene,report=scene.report){
  scene.reports.set(report.executionId,structuredClone(report));const before=await inspect(scene),request={action:'keep' as const,expectedCapture:before.capture,jobId:report.executionId},result=await scene.store.manage(request);scene.sideCalls.push({kind:'fixture preparation',request,result});return succeeded(result);
}
function controlNext(scene:Scene,action:string,options:{hold?:boolean;throwAfter?:boolean;unconfirmedAfter?:boolean;malformedAfter?:boolean}={}):Control{
  let enteredResolve!:()=>void,release!:()=>void,settle!:()=>void;const entered=new Promise<void>(resolve=>{enteredResolve=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),settled=new Promise<void>(resolve=>{settle=resolve;});
  const control={action,...options,hold:Boolean(options.hold),started:false,entered,enteredResolve,release,gate,settled,settle};scene.controls.push(control);scene.next=control;return control;
}
async function createScene(page:Page,info:TestInfo,options:{jobs?:AsyncJob[];seedLibrary?:boolean;ready?:boolean;long?:boolean;profile?:string;changeReport?:(report:RetainedExportReport)=>void;rawLibrary?:Buffer}={}):Promise<Scene>{
  const all=scenes.get(info.testId)??[],profile=options.profile??info.outputPath('profile-'+all.length),project=createProject('song','Current open project differs from historical source'),report=sample(project.id,options.long);options.changeReport?.(report);
  const reports=new Map<string,unknown>();if(options.ready!==false)reports.set(report.executionId,structuredClone(report));
  const seed:ExportReportsSeed={project,jobs:options.jobs??[liveJob(report)],sessions:[{actor:{id:report.owner.id,name:'Current session producer name',kind:'agent',color:'#123456'},queueDepth:0,status:'idle',joinedAt:at}]};
  const scene:Scene={page,info,profile,file:join(profile,EXPORT_REPORT_LIBRARY_FILENAME),store:new ExportReportLibrary(profile,id=>reports.get(id)),reports,report,seed,calls:[],sideCalls:[],controls:[]};all.push(scene);scenes.set(info.testId,all);
  if(options.seedLibrary)await seedKept(scene);
  if(options.rawLibrary){await mkdir(profile,{recursive:true});await writeFile(scene.file,options.rawLibrary);scene.sideCalls.push({kind:'direct owned corrupt/library fixture bytes',bytes:options.rawLibrary.length,sha256:createHash('sha256').update(options.rawLibrary).digest('hex')});}
  await page.exposeFunction('__exportReportManage',async(request:unknown)=>{
    const action=request&&typeof request==='object'?(request as{action?:unknown}).action:undefined,control=scene.next?.action===action?scene.next:undefined;if(control){scene.next=undefined;control.started=true;}
    const call:Call={request:structuredClone(request),phase:'received'};scene.calls.push(call);
    try{
      let result=await scene.store.manage(request);call.storedResult=structuredClone(result);call.phase='store-settled';
      if(control?.unconfirmedAfter&&result.ok){result={ok:false,code:'unconfirmed',message:'The record update reached storage, but durable retention was not confirmed. Reload to inspect the library.'};call.controlled='Synthetic unconfirmed delivery after real successful record update; actual atomic sync-fault separately668.';}
      if(control?.malformedAfter&&result.ok){result={...result,capture:'invalid capture'};call.controlled='Synthetic malformed successful response after real store settlement.';}
      call.deliveredResult=structuredClone(result);if(control){control.enteredResolve();if(control.hold)await control.gate;}
      if(control?.throwAfter){call.controlled='Lost synthetic acknowledgement after real store settlement.';throw new Error('PRIVATE synthetic acknowledgement lost');}
      call.phase='returned';return result;
    }catch(cause){call.phase='rejected';throw cause;}finally{control?.settle();}
  });
  await page.addInitScript((seed:ExportReportsSeed)=>{
    window.__exportReportsSeed=seed;window.__exportReportClientReplies=0;window.__exportReportUnexpected=[];
    const partial={manageExportReports:async(request:RetainedExportReportRequest)=>{try{return await window.__exportReportManage(request);}finally{window.__exportReportClientReplies++;}}};
    window.aimuse=new Proxy(partial,{get(target,key){if(key in target)return target[key as keyof typeof target];if(key==='then')return undefined;return()=>{window.__exportReportUnexpected.push(String(key));throw new Error('Unexpected application action '+String(key));};}})as unknown as AIMuseDesktopAPI;
  },seed);
  const path='/__export-reports-fixture',html=await server.transformIndexHtml(path,'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:auto!important;min-height:100%;overflow:visible!important}.export-report-fixture{max-width:960px;margin:20px auto;padding:10px;box-sizing:border-box}.export-report-fixture h1{font-size:24px}.export-report-fixture>p{font-size:13px}.export-report-fixture .right-sidebar{width:min(360px,100%);height:auto;overflow:visible;margin:12px auto}.export-report-fixture .right-content{overflow:visible}</style></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/export-reports-harness.tsx"></script></body></html>');
  await page.route('**'+path,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto(url+path);await page.waitForFunction(()=>Boolean(window.__exportReportsHarness));return scene;
}
const history=(scene:Scene)=>scene.page.getByRole('region',{name:'Profile export report history',exact:true});
const message=(scene:Scene)=>scene.page.getByRole('status',{name:'Export report history status',exact:true});
const button=(scene:Scene,label:string)=>scene.page.getByRole('button',{name:label,exact:true});
const keepButton=(scene:Scene,id=scene.report.executionId)=>button(scene,'Keep export report '+id);
const details=(scene:Scene)=>scene.page.getByRole('article',{name:'Historical export report',exact:true});
async function open(scene:Scene){await button(scene,'Open retained export history').click();await expect(message(scene)).toContainText('Profile history loaded.');}
async function choose(scene:Scene,id?:string){const value=id??(await inspect(scene)).library.entries[0].id;await history(scene).getByLabel('Retained export report',{exact:true}).selectOption(value);return value;}
async function untouched(scene:Scene){const state=await scene.page.evaluate(()=>window.__exportReportsHarness.get());expect(state.project).toEqual(scene.seed.project);expect(state.actions).toEqual({cancel:[],resolve:[],apply:0,refresh:0,notify:[]});expect(await scene.page.evaluate(()=>window.__exportReportUnexpected)).toEqual([]);}

async function writeLibrary(scene:Scene,value:RetainedExportReportLibraryDocument|Buffer){
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value,null,2)+'\n');await mkdir(scene.profile,{recursive:true});await writeFile(scene.file,bytes);scene.sideCalls.push({kind:'direct owned library fixture bytes',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
}
test('[669 baseline] exposes retained history in actual Jobs even without live jobs',async({page},info)=>{const scene=await createScene(page,info,{jobs:[],ready:false});await expect(button(scene,'Open retained export history')).toHaveCount(1);});
test('[669] starts collapsed with no library IO retention selection or application actions',async({page},info)=>{
  const scene=await createScene(page,info);expect(scene.calls).toEqual([]);await expect(button(scene,'Open retained export history')).toHaveAttribute('aria-expanded','false');await expect(details(scene)).toHaveCount(0);await expect(readFile(scene.file)).rejects.toMatchObject({code:'ENOENT'});await untouched(scene);
});
test('[669] explicit Keep reads then retains one complete settled report without opening or choosing it',async({page},info)=>{
  const scene=await createScene(page,info);await keepButton(scene).click();await expect(message(scene)).toContainText('was kept');expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read','keep']);await expect(button(scene,'Open retained export history')).toHaveAttribute('aria-expanded','false');
  const kept=await inspect(scene);expect(kept.library.entries).toHaveLength(1);expect(kept.library.entries[0].report).toEqual(scene.report);await open(scene);await expect(history(scene).getByLabel('Retained export report',{exact:true})).toHaveValue('');await expect(details(scene)).toHaveCount(0);await untouched(scene);
});
test('[669] reads retained history through a fresh browser and store with no restored live jobs or producer map',async({page,context},info)=>{
  const first=await createScene(page,info);await keepButton(first).click();await expect(message(first)).toContainText('was kept');const retained=(await inspect(first)).library.entries[0];
  const next=await createScene(await context.newPage(),info,{profile:first.profile,jobs:[],ready:false});expect(next.calls).toEqual([]);await open(next);await choose(next,retained.id);await expect(details(next)).toContainText(retained.report.source!.name);await expect(next.page.getByText('No live jobs',{exact:true})).toBeVisible();expect((await next.page.evaluate(()=>window.__exportReportsHarness.get())).jobs).toEqual([]);await untouched(next);
});
test('[669] preserves duplicate and empty warnings across all pages with no silent filtering',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);await choose(scene);const view=details(scene);await expect(view).toContainText('Recorded warnings (17)');const warnings=view.locator('.retained-report-warning-text li');await expect(warnings).toHaveCount(8);expect(await warnings.allTextContents()).toEqual(scene.report.warnings!.slice(0,8).map(value=>value||'(Empty recorded warning)'));
  await view.getByRole('button',{name:'Next recorded warnings',exact:true}).click();expect(await warnings.allTextContents()).toEqual(scene.report.warnings!.slice(8,16));await view.getByRole('button',{name:'Next recorded warnings',exact:true}).click();expect(await warnings.allTextContents()).toEqual(scene.report.warnings!.slice(16));await expect(view.getByRole('status',{name:'Recorded warning page',exact:true})).toHaveText('17–17 of 17');await untouched(scene);
});
test('[669] exposes complete fallback cue metadata and retained JSON as inert escaped keyboard-scrollable text',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);const id=await choose(scene),retained=(await inspect(scene)).library.entries.find(entry=>entry.id===id)!;
  for(const label of ['Complete recorded fallback report','Complete recorded cue metadata','Complete retained record'])await details(scene).getByText(label,{exact:true}).click();
  await expect(details(scene).locator('pre[aria-label="Complete recorded fallback report text"]')).toHaveText(scene.report.fallbackReport!);expect(JSON.parse((await details(scene).locator('pre[aria-label="Complete recorded cue metadata text"]').textContent())!)).toEqual(scene.report.cueMetadata);expect(JSON.parse((await details(scene).locator('pre[aria-label="Complete retained record text"]').textContent())!)).toEqual(retained);
  await expect(details(scene).locator('pre')).toHaveCount(3);for(const pre of await details(scene).locator('pre').all())await expect(pre).toHaveAttribute('tabindex','0');await expect(details(scene).locator('a')).toHaveCount(0);await expect(page.locator('img[src="x"]')).toHaveCount(0);await untouched(scene);
});
test('[669] shows all recorded measurements raw precision null and distinct original versus retention times',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);await choose(scene);const retained=(await inspect(scene)).library.entries[0],view=details(scene);
  for(const label of ['Input measurement','Normalized measurement','File output measurement','Recorded identities'])await view.getByText(label,{exact:true}).click();
  for(const text of ['-2.123456789','0.123456789','-18.123456789','Unmeasurable (recorded null)','gainDb, pan',retained.keptAt,scene.report.createdAt,scene.report.updatedAt,scene.report.executionId,scene.report.owner.id])await expect(view).toContainText(text);
  await expect(view).toContainText('Recorded producer');await expect(view).not.toContainText('Current session producer name');expect(retained.keptAt).not.toBe(scene.report.updatedAt);await untouched(scene);
});
test('[669] marks missing captured source fields unavailable instead of filling them from the current project',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true,changeReport:report=>{delete report.source;delete report.destination;delete report.warnings;delete report.loudness;delete report.cueMetadata;}});await open(scene);await choose(scene);
  await expect(details(scene)).toContainText('Source name and revision were not recorded.');await expect(details(scene)).toContainText('Output location was not recorded.');await expect(details(scene)).toContainText('Warning entries were not recorded.');await expect(details(scene)).not.toContainText(scene.seed.project.name);await untouched(scene);
});
test('[669] labels cancelled uncertain output and error summaries as historical without retry or path actions',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);await choose(scene);await expect(details(scene)).toContainText('original report left output incomplete or uncertain');await expect(details(scene)).toContainText('could not confirm whether the project save completed');await expect(details(scene)).toContainText('Original final error summary');await expect(details(scene)).toContainText('not retryable');await expect(details(scene).getByRole('button',{name:/retry|open file|reveal/i})).toHaveCount(0);await untouched(scene);
});
test('[669] requires explicit reviewed record deletion and Keep record preserves every stored byte',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);const id=await choose(scene),bytes=await readFile(scene.file),count=scene.calls.length;await button(scene,'Delete retained export record').click();const confirm=history(scene).getByRole('group',{name:'Confirm retained record deletion',exact:true});await expect(confirm).toContainText(id);await expect(confirm).toContainText('Output files, live jobs, project history and audit evidence stay intact.');
  expect(scene.calls).toHaveLength(count);await button(scene,'Keep retained export record').click();await expect(confirm).toHaveCount(0);expect(await readFile(scene.file)).toEqual(bytes);expect(scene.calls).toHaveLength(count);await expect(button(scene,'Delete retained export record')).toBeFocused();await untouched(scene);
});
test('[669] deletes only one confirmed record and clears selection without substituting a surviving record or changing live jobs',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true}),other={...structuredClone(scene.report),executionId:'export-second-report'};await seedKept(scene,other);await open(scene);const id=await choose(scene);await button(scene,'Delete retained export record').click();await button(scene,'Confirm delete retained export record').click();await expect(message(scene)).toContainText('record was deleted');const records=(await inspect(scene)).library.entries;expect(records).toHaveLength(1);expect(records[0].id).not.toBe(id);await expect(history(scene).getByLabel('Retained export report',{exact:true})).toHaveValue('');await expect(details(scene)).toHaveCount(0);await untouched(scene);
});
test('[669] changing a record invalidates an old deletion confirmation even in the same turn',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true}),two=await seedKept(scene,{...structuredClone(scene.report),executionId:'export-second-report'});await open(scene);await choose(scene,two.library.entries[0].id);await button(scene,'Delete retained export record').click();const count=scene.calls.length;
  await page.evaluate(id=>{const old=[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.getAttribute('aria-label')==='Confirm delete retained export record')!,select=document.querySelector<HTMLSelectElement>('select[aria-label="Retained export report"]')!;select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));old.click();},two.library.entries[1].id);
  expect(scene.calls).toHaveLength(count);expect((await inspect(scene)).library.entries).toHaveLength(2);await expect(history(scene).getByRole('group',{name:'Confirm retained record deletion',exact:true})).toHaveCount(0);await untouched(scene);
});
test('[669] stale deletion requires Reload before a newly reviewed record can be removed',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await open(scene);const id=await choose(scene);await button(scene,'Delete retained export record').click();await seedKept(scene,{...structuredClone(scene.report),executionId:'export-external-report'});
  await button(scene,'Confirm delete retained export record').click();await expect(message(scene)).toContainText('library changed');const count=scene.calls.length;await button(scene,'Delete retained export record').evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);expect((await inspect(scene)).library.entries).toHaveLength(2);
  await button(scene,'Reload retained export history').click();await expect(message(scene)).toContainText('Profile history loaded');await choose(scene,id);await button(scene,'Delete retained export record').click();await button(scene,'Confirm delete retained export record').click();await expect(message(scene)).toContainText('record was deleted');expect((await inspect(scene)).library.entries).toHaveLength(1);await untouched(scene);
});
test('[669] not-ready Keep waits for a deliberate later retry without automatic retention or reload loops',async({page},info)=>{
  const scene=await createScene(page,info,{ready:false});await keepButton(scene).click();await expect(message(scene)).toContainText('no fully settled report');const count=scene.calls.length;scene.reports.set(scene.report.executionId,structuredClone(scene.report));await expect(keepButton(scene)).toHaveAttribute('aria-disabled','false');expect(scene.calls).toHaveLength(count);await expect(readFile(scene.file)).rejects.toMatchObject({code:'ENOENT'});
  await keepButton(scene).click();await expect(message(scene)).toContainText('was kept');expect((await inspect(scene)).library.entries).toHaveLength(1);expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read','keep','keep']);await untouched(scene);
});
test('[669] sends only job identity and capture rather than copying mutable frontend result controls into history',async({page},info)=>{
  const scene=await createScene(page,info),job={...scene.seed.jobs[0],result:{warnings:['PRIVATE FRONTEND DATA'],approvalDecision:'PRIVATE CONTROL',destination:'/not-the-recorded-output'}};
  await page.evaluate(job=>window.__exportReportsHarness.jobs([job]),job);await keepButton(scene).click();await expect(message(scene)).toContainText('was kept');const request=scene.calls.find(call=>(call.request as{action:string}).action==='keep')!.request;
  expect(Object.keys(request as object).sort()).toEqual(['action','expectedCapture','jobId']);expect((await inspect(scene)).library.entries[0].report).toEqual(scene.report);expect(JSON.stringify((await inspect(scene)).library)).not.toContain('PRIVATE');expect(await page.evaluate(()=>window.__exportReportUnexpected)).toEqual([]);
});

test('[669] retires a pending preliminary read when the same job id acquires a different owner frame',async({page},info)=>{
  const scene=await createScene(page,info),hold=controlNext(scene,'read',{hold:true});await keepButton(scene).click();await hold.entered;
  const replacement={...scene.seed.jobs[0],createdAt:'2026-02-03T01:02:03.000Z',message:'New job owner frame'};await page.evaluate(job=>window.__exportReportsHarness.jobs([job]),replacement);await expect(page.getByText('New job owner frame',{exact:true})).toBeVisible();hold.release();await expect(message(scene)).toContainText('no longer current');
  expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read']);await expect(readFile(scene.file)).rejects.toMatchObject({code:'ENOENT'});expect((await page.evaluate(()=>window.__exportReportsHarness.get())).jobs).toEqual([replacement]);
});
test('[669] an unmounted preliminary read never dispatches Keep or changes a newly mounted history owner',async({page},info)=>{
  const scene=await createScene(page,info),hold=controlNext(scene,'read',{hold:true});await keepButton(scene).click();await hold.entered;await page.evaluate(()=>window.__exportReportsHarness.mount(false));await expect(history(scene)).toHaveCount(0);await page.evaluate(()=>window.__exportReportsHarness.mount(true));await expect(button(scene,'Open retained export history')).toBeVisible();await button(scene,'Open retained export history').focus();
  hold.release();await hold.settled;await page.waitForFunction(count=>window.__exportReportClientReplies===count,scene.calls.length);await page.evaluate(()=>Promise.resolve());expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read']);await expect(message(scene)).toHaveCount(0);await expect(button(scene,'Open retained export history')).toBeFocused();await expect(readFile(scene.file)).rejects.toMatchObject({code:'ENOENT'});
});
test('[669] a dispatched Keep may commit but its late reply cannot affect a replacement sidebar owner or focus',async({page},info)=>{
  const scene=await createScene(page,info),hold=controlNext(scene,'keep',{hold:true});await keepButton(scene).click();await hold.entered;expect((await inspect(scene)).library.entries).toHaveLength(1);await page.evaluate(()=>window.__exportReportsHarness.mount(false));await expect(history(scene)).toHaveCount(0);await page.evaluate(()=>window.__exportReportsHarness.mount(true));await expect(button(scene,'Open retained export history')).toBeVisible();await button(scene,'Open retained export history').focus();
  hold.release();await hold.settled;await page.waitForFunction(count=>window.__exportReportClientReplies===count,scene.calls.length);await page.evaluate(()=>Promise.resolve());await expect(message(scene)).toHaveCount(0);await expect(button(scene,'Open retained export history')).toBeFocused();await expect(details(scene)).toHaveCount(0);expect((await inspect(scene)).library.entries).toHaveLength(1);await untouched(scene);
});
test('[669] leaving Jobs for another sidebar tab retires the old read before any Keep',async({page},info)=>{
  const scene=await createScene(page,info),hold=controlNext(scene,'read',{hold:true});await keepButton(scene).click();await hold.entered;await page.getByRole('navigation',{name:'Inspector views',exact:true}).getByRole('button',{name:/^Agents(?:\s*\d+)?$/}).click();await expect(history(scene)).toHaveCount(0);hold.release();await hold.settled;await page.waitForFunction(count=>window.__exportReportClientReplies===count,scene.calls.length);await page.getByRole('button',{name:'Jobs',exact:true}).click();await expect(message(scene)).toHaveCount(0);expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read']);await expect(readFile(scene.file)).rejects.toMatchObject({code:'ENOENT'});
});
test('[669] synchronous duplicate Keep activation has one preliminary read and one captured request',async({page},info)=>{
  const scene=await createScene(page,info),hold=controlNext(scene,'keep',{hold:true});await keepButton(scene).evaluate((button:HTMLButtonElement)=>{button.click();button.click();});await hold.entered;
  expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read','keep']);await keepButton(scene).evaluate((button:HTMLButtonElement)=>button.click());await button(scene,'Reload retained export history').evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(2);
  hold.release();await expect(message(scene)).toContainText('was kept');expect((await inspect(scene)).library.entries).toHaveLength(1);await untouched(scene);
});
test('[669] library IO leaves the existing live Cancel action independently usable',async({page},info)=>{
  const scene=await createScene(page,info),running:AsyncJob={...scene.seed.jobs[0],id:'export-running-adjacent',status:'running',cancellable:true,progress:0.2,message:'Independent running job'};
  await page.evaluate(jobs=>window.__exportReportsHarness.jobs(jobs),[...scene.seed.jobs,running]);const hold=controlNext(scene,'read',{hold:true});await keepButton(scene).click();await hold.entered;await page.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByText('Controlled live job cancellation',{exact:true})).toBeVisible();expect((await page.evaluate(()=>window.__exportReportsHarness.get())).actions.cancel).toEqual([running.id]);expect(scene.calls).toHaveLength(1);
  hold.release();await expect(message(scene)).toContainText('was kept');expect((await inspect(scene)).library.entries).toHaveLength(1);expect(await page.evaluate(()=>window.__exportReportUnexpected)).toEqual([]);
});
test('[669] library IO leaves the existing live approval action independently usable',async({page},info)=>{
  const scene=await createScene(page,info),waiting:AsyncJob={...scene.seed.jobs[0],id:'export-waiting-adjacent',status:'waiting-for-user',cancellable:true,progress:0,message:'Independent approval job',approval:{kind:'file-write',summary:'Controlled pending approval',request:{destination:'/recorded/not-accessed'},expiresAt:'2099-01-01T00:00:00.000Z'}};
  await page.evaluate(jobs=>window.__exportReportsHarness.jobs(jobs),[...scene.seed.jobs,waiting]);const hold=controlNext(scene,'read',{hold:true});await keepButton(scene).click();await hold.entered;await page.getByRole('button',{name:'Allow once',exact:true}).click();await expect(page.getByText('Controlled live approval action',{exact:true})).toBeVisible();expect((await page.evaluate(()=>window.__exportReportsHarness.get())).actions.resolve).toEqual([{id:waiting.id,decision:'allow-once'}]);
  hold.release();await expect(message(scene)).toContainText('was kept');expect(await page.evaluate(()=>window.__exportReportUnexpected)).toEqual([]);
});
for(const fault of ['lost acknowledgement','unconfirmed delivery','malformed delivery']as const)test('[669] '+fault+' after real Keep requires deliberate Reload and never multiplies the kept record',async({page},info)=>{
  const scene=await createScene(page,info);controlNext(scene,'keep',fault==='lost acknowledgement'?{throwAfter:true}:fault==='unconfirmed delivery'?{unconfirmedAfter:true}:{malformedAfter:true});await keepButton(scene).click();await expect(message(scene)).toContainText(/not confirmed|not confirm|unconfirmed/);await expect(message(scene)).toContainText('Reload');const current=await inspect(scene),record=current.library.entries[0],bytes=await readFile(scene.file),count=scene.calls.length;expect(current.library.entries).toHaveLength(1);await expect(keepButton(scene)).toHaveAttribute('aria-disabled','true');await keepButton(scene).evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);await expect(message(scene)).not.toContainText('PRIVATE');
  await button(scene,'Reload retained export history').click();await expect(message(scene)).toContainText('Profile history loaded');await keepButton(scene).click();await expect(message(scene)).toContainText('already kept');expect((await inspect(scene)).library.entries).toEqual([record]);expect(await readFile(scene.file)).toEqual(bytes);await untouched(scene);
});
test('[669] failed or unconfirmed library loading preserves stored bytes and ordinary live commands',async({page},info)=>{
  const bytes=Buffer.from('PRIVATE MALFORMED RETAINED HISTORY'),scene=await createScene(page,info,{rawLibrary:bytes}),running:AsyncJob={...scene.seed.jobs[0],id:'export-running-with-bad-history',status:'running',cancellable:true,message:'Running despite bad history'};
  await page.evaluate(jobs=>window.__exportReportsHarness.jobs(jobs),[...scene.seed.jobs,running]);await button(scene,'Open retained export history').click();await expect(message(scene)).toContainText('not been reset');await expect(message(scene)).not.toContainText('PRIVATE');const count=scene.calls.length;await keepButton(scene).evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);expect(await readFile(scene.file)).toEqual(bytes);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByText('Controlled live job cancellation',{exact:true})).toBeVisible();expect(await readFile(scene.file)).toEqual(bytes);expect(await page.evaluate(()=>window.__exportReportUnexpected)).toEqual([]);
});
test('[669] a new Keep conflict retains history and requires Reload before a deliberate retry',async({page},info)=>{
  const scene=await createScene(page,info);await open(scene);await seedKept(scene,{...structuredClone(scene.report),executionId:'export-external-record'});await keepButton(scene).click();await expect(message(scene)).toContainText('library changed');const count=scene.calls.length;await keepButton(scene).evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);expect((await inspect(scene)).library.entries).toHaveLength(1);
  await button(scene,'Reload retained export history').click();await expect(message(scene)).toContainText('Profile history loaded');await keepButton(scene).click();await expect(message(scene)).toContainText('was kept');expect((await inspect(scene)).library.entries).toHaveLength(2);await untouched(scene);
});
test('[669] pending deletion gives synchronous stable focus and its reply never steals a newer focus or chooses another record',async({page},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true});await seedKept(scene,{...structuredClone(scene.report),executionId:'export-second-record'});await open(scene);await choose(scene);await button(scene,'Delete retained export record').click();const hold=controlNext(scene,'delete',{hold:true});await button(scene,'Confirm delete retained export record').click();await hold.entered;await expect(button(scene,'Reload retained export history')).toBeFocused();
  await page.getByRole('button',{name:'Jobs',exact:true}).focus();hold.release();await expect(message(scene)).toContainText('record was deleted');await expect(page.getByRole('button',{name:'Jobs',exact:true})).toBeFocused();await expect(history(scene).getByLabel('Retained export report',{exact:true})).toHaveValue('');await expect(details(scene)).toHaveCount(0);expect((await inspect(scene)).library.entries).toHaveLength(1);await untouched(scene);
});
test('[669] an unrelated Keep reply preserves the selected historical record and its newer warning page',async({page},info)=>{
  const scene=await createScene(page,info);await seedKept(scene,{...structuredClone(scene.report),executionId:'export-older-view'});await open(scene);const selected=await choose(scene),hold=controlNext(scene,'keep',{hold:true});await keepButton(scene).click();await hold.entered;await details(scene).getByRole('button',{name:'Next recorded warnings',exact:true}).click();await expect(details(scene).getByRole('status',{name:'Recorded warning page',exact:true})).toHaveText('9–16 of 17');await details(scene).getByRole('button',{name:'Next recorded warnings',exact:true}).focus();
  hold.release();await expect(message(scene)).toContainText('was kept');await expect(history(scene).getByLabel('Retained export report',{exact:true})).toHaveValue(selected);await expect(details(scene).getByRole('status',{name:'Recorded warning page',exact:true})).toHaveText('9–16 of 17');await expect(details(scene).getByRole('button',{name:'Next recorded warnings',exact:true})).toBeFocused();await untouched(scene);
});

test('[669] a full library locally refuses forced new Keep while existing records stay inspectable',async({page},info)=>{
  const scene=await createScene(page,info),doc=emptyRetainedExportReportLibrary();doc.entries=Array.from({length:128},(_,index)=>({id:'full-record-'+index,keptAt:at,report:{...structuredClone(scene.report),executionId:'export-full-'+index}}));await writeLibrary(scene,doc);await open(scene);await expect(history(scene)).toContainText('History is full.');await expect(keepButton(scene)).toHaveAttribute('aria-disabled','true');const count=scene.calls.length;await keepButton(scene).evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);await choose(scene,doc.entries[127].id);await expect(details(scene)).toContainText('Historical export report');expect((await inspect(scene)).library.entries).toHaveLength(128);await untouched(scene);
});
test('[669] exhausted revision keeps read-only and identical Keep available while blocking forced new Keep and deletion',async({page},info)=>{
  const scene=await createScene(page,info),doc=emptyRetainedExportReportLibrary();doc.revision=Number.MAX_SAFE_INTEGER;doc.entries=[{id:'read-only-record',keptAt:at,report:structuredClone(scene.report)}];await writeLibrary(scene,doc);const bytes=await readFile(scene.file);await open(scene);await choose(scene);await expect(history(scene)).toContainText('edit limit');const count=scene.calls.length;await button(scene,'Delete retained export record').evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(count);await expect(history(scene).getByRole('group',{name:'Confirm retained record deletion',exact:true})).toHaveCount(0);
  await keepButton(scene).click();await expect(message(scene)).toContainText('already kept');expect(await readFile(scene.file)).toEqual(bytes);const other={...scene.seed.jobs[0],id:'export-cannot-add'};await page.evaluate(job=>window.__exportReportsHarness.jobs([job]),other);scene.reports.set(other.id,{...structuredClone(scene.report),executionId:other.id});const current=scene.calls.length;await expect(keepButton(scene,other.id)).toHaveAttribute('aria-disabled','true');await keepButton(scene,other.id).evaluate((button:HTMLButtonElement)=>button.click());expect(scene.calls).toHaveLength(current);expect(await readFile(scene.file)).toEqual(bytes);
});
test('[669] same-profile history keeps recorded attribution across project changes while another profile starts empty',async({page,context},info)=>{
  const scene=await createScene(page,info,{seedLibrary:true}),later=createProject('song','Later unrelated current project');await page.evaluate(project=>window.__exportReportsHarness.project(project),later);expect(scene.calls).toEqual([]);await open(scene);await choose(scene);await expect(details(scene)).toContainText(scene.report.source!.name);await expect(details(scene)).not.toContainText(later.name);expect((await page.evaluate(()=>window.__exportReportsHarness.get())).project).toEqual(later);
  const other=await createScene(await context.newPage(),info,{jobs:[],ready:false});await open(other);await expect(history(other)).toContainText('No retained export reports');expect((await inspect(other)).library.entries).toEqual([]);await expect(readFile(other.file)).rejects.toMatchObject({code:'ENOENT'});await untouched(other);
});
test('[669] pending or unsupported live job kinds offer no Keep command and opening history never changes them',async({page},info)=>{
  const scene=await createScene(page,info),jobs:AsyncJob[]=[scene.seed.jobs[0],{...scene.seed.jobs[0],id:'save-not-an-export',kind:'save'},{...scene.seed.jobs[0],id:'render-not-export-owned',kind:'render'},{...scene.seed.jobs[0],id:'export-still-running',status:'running',cancellable:true},{...scene.seed.jobs[0],id:'export-still-queued',status:'queued',cancellable:true}];
  await page.evaluate(jobs=>window.__exportReportsHarness.jobs(jobs),jobs);await expect(page.getByRole('button',{name:/^Keep export report /})).toHaveCount(1);await open(scene);expect((await page.evaluate(()=>window.__exportReportsHarness.get())).jobs).toEqual(jobs);await untouched(scene);
});
test('[669] keyboard composition and repeated keydowns stay separate from one explicit Keep activation',async({page},info)=>{
  const scene=await createScene(page,info);await keepButton(scene).focus();const prevented=await keepButton(scene).evaluate((button:HTMLButtonElement)=>{
    const composition=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,isComposing:true,keyCode:229}),repeat=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,repeat:true});button.dispatchEvent(composition);button.dispatchEvent(repeat);return[composition.defaultPrevented,repeat.defaultPrevented];
  });expect(prevented).toEqual([true,true]);expect(scene.calls).toEqual([]);await page.keyboard.press('Enter');await expect(message(scene)).toContainText('was kept');expect(scene.calls.map(call=>(call.request as{action:string}).action)).toEqual(['read','keep']);await open(scene);await choose(scene);const count=scene.calls.length;await history(scene).getByLabel('Retained export report',{exact:true}).press('Enter');expect(scene.calls).toHaveLength(count);await untouched(scene);
});
test('[669] options disambiguate otherwise identical historical labels by immutable execution identity',async({page},info)=>{
  const scene=await createScene(page,info),doc=emptyRetainedExportReportLibrary();doc.entries=['export-same-label-one','export-same-label-two'].map((executionId,index)=>({id:'same-label-record-'+index,keptAt:at,report:{...structuredClone(scene.report),executionId}}));await writeLibrary(scene,doc);await open(scene);
  const labels=await history(scene).getByLabel('Retained export report',{exact:true}).locator('option').allTextContents();expect(new Set(labels).size).toBe(3);expect(labels.join('\n')).toContain('export-same-label-one');expect(labels.join('\n')).toContain('export-same-label-two');await choose(scene,doc.entries[1].id);await button(scene,'Delete retained export record').click();const confirmation=history(scene).getByRole('group',{name:'Confirm retained record deletion',exact:true});await expect(confirmation).toContainText('export-same-label-two');await expect(confirmation).not.toContainText('export-same-label-one');await untouched(scene);
});
for (const [width, long] of [[1280, false], [640, true]] as const) test('[669] layout '+width+' '+(long?'long recorded values':'normal recorded values'),async({page},info)=>{
  await page.setViewportSize({width,height:1000});const scene=await createScene(page,info,{seedLibrary:true,long,jobs:[]});await open(scene);await choose(scene);for(const label of['Complete recorded fallback report','Complete recorded cue metadata'])await details(scene).getByText(label,{exact:true}).click();await expect(details(scene)).toContainText(scene.report.source!.name);await expect(details(scene)).toContainText(scene.report.requestedLocation);await expect(page.locator('img[src="x"]')).toHaveCount(0);
  for(const locator of[history(scene),details(scene),history(scene).getByLabel('Retained export report',{exact:true}),button(scene,'Delete retained export record'),details(scene).locator('.retained-report-location').first()]){const box=(await locator.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);}
  const geometry=await page.locator('.right-sidebar').evaluate(element=>({width:element.getBoundingClientRect().width,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth}));expect(geometry.width).toBeLessThanOrEqual(360);expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);await info.attach('export-history-layout-'+width+'-'+(long?'long':'normal')+'-01.png',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});await untouched(scene);
});
