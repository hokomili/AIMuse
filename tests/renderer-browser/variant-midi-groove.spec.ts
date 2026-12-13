import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { AIMuseProjectSchema, createProject, createTrack, entityBase, type MidiClip } from '@aimuse/core';
import { buildHumanVariantMidiGrooveContext, HumanVariantComparisonSummarySchema, HumanVariantRequestSchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import type { VariantGrooveHarnessState, VariantGrooveSeed } from './variant-midi-groove-harness';

let server: ViteDevServer, url: string;
const seeds = new Map<string, VariantGrooveSeed>();
test.beforeAll(async () => {
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Groove proposal fixture server did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterAll(async () => { await server.close(); });
test.afterEach(async ({ page }, info) => {
  const final = await page.evaluate(() => window.__variantGrooveHarness?.get()).catch(error => ({ unavailable: String(error) }));
  await info.attach('variant-groove-input-and-result', { body: Buffer.from(JSON.stringify({ initial: seeds.get(info.testId), final, errors: info.errors, qualification: 'Actual card/model/canonical preview and strict request validation. Comparison hash is an explicit scoped fixture observation, not an authenticated server acceptance or native result.' }, null, 2)), contentType: 'application/json' });
});
function seed(count = 5, long = false, owners = 2): VariantGrooveSeed {
  const project = createProject('song', long ? ('Main <img src=x> &🙂 · '.repeat(15)).slice(0,200) : 'Main originals <img src=x> &🙂'), track = project.tracks[project.trackOrder[0]], oldId = track.id;
  if (long) { track.id = ('groove-track-' + 'long-owner-'.repeat(30)).slice(0,240); track.name = ('Recorded literal track &🙂 · '.repeat(15)).slice(0,200); delete project.tracks[oldId]; project.tracks[track.id] = track; project.trackOrder = project.trackOrder.map(id => id === oldId ? track.id : id); }
  const clip = makeMidiClip(track.id, 7321, long ? ('Recorded clip <img src=x> &🙂 · '.repeat(15)).slice(0,200) : 'Off-grid recorded clip');
  clip.id = long ? ('groove-clip-' + 'long-identity-'.repeat(24)).slice(0,240) : 'groove-clip'; clip.durationTicks = count > 5 ? 200000 : 1920; clip.loopEnabled = true; clip.loopLengthTicks = 720;
  for (let i=0;i<count;i++) {
    const note = makeNote(i<5 ? [0,240,480,250,901][i] : i*240,60+i%12,120,0.7123456789);
    note.id = long ? (String(i)+'-'+'long-note-'.repeat(30)).slice(0,240) : 'groove-note-'+i; note.channel=i%8;note.releaseVelocity=0.23456789;note.probability=0.8125;clip.notes[note.id]=note;clip.noteOrder.push(note.id);
  }
  const cc={...entityBase('cc'),tick:300,controller:64,value:0.4,channel:3},bend={...entityBase('bend'),tick:400,value:-0.25,channel:3};clip.controls[cc.id]=cc;clip.controlOrder.push(cc.id);clip.pitchBends[bend.id]=bend;clip.pitchBendOrder.push(bend.id);
  const lane={...entityBase('take'),trackId:track.id,name:'Complete active take',clipIds:[clip.id],active:true};clip.takeLaneId=lane.id;project.takeLanes[lane.id]=lane;track.clipIds.push(clip.id);project.clips[clip.id]=clip;
  while(Object.keys(project.tracks).length<owners){const peer=createTrack('aux','Recorded full peer '+Object.keys(project.tracks).length,'#123456');project.tracks[peer.id]=peer;project.trackOrder.push(peer.id);}
  const asset={...entityBase('asset'),id:'groove-base-asset',kind:'checkpoint' as const,name:'Synthetic retained snapshot',mimeType:'application/json',sha256:'a'.repeat(64),byteLength:1,storage:'managed-cache' as const};
  project.assets[asset.id]=asset;const checkpoint={...entityBase('checkpoint'),id:'groove-checkpoint',name:'Recorded base',projectRevision:0,snapshotAssetId:asset.id,automatic:false,reason:'Scoped fixture base'};project.checkpoints[checkpoint.id]=checkpoint;
  const variant={...entityBase('variant'),name:long?('Active variant &🙂 · '.repeat(15)).slice(0,200):'Authored Groove variant',baseCheckpointId:checkpoint.id,snapshotAssetId:asset.id,status:'active' as const,projectRevision:17};project.variants[variant.id]=variant;project.revision=7;
  const branch=structuredClone(project);branch.revision=17;const context=buildHumanVariantMidiGrooveContext(branch);if(!context)throw new Error('Valid complete Groove context expected.');
  const root={branchChanged:false,mainChanged:false,conflict:false};
  const comparison:HumanVariantComparison={...HumanVariantComparisonSummarySchema.parse({variantId:variant.id,changes:{clips:{added:0,removed:0,changed:0}},rootChanges:{name:root,settings:root,lyrics:root,tempoOrder:root,timeSignatureOrder:root,markerOrder:root,sectionOrder:root,trackOrder:root},comparisonCapture:{version:1,projectId:project.id,projectRevision:project.revision,variantId:variant.id,variantRevision:variant.revision,stateSha256:createHash('sha256').update(JSON.stringify({project,context})).digest('hex')},conflicts:[]}),variantMidiGrooveContext:context};
  AIMuseProjectSchema.parse(project);return{project,variantId:variant.id,comparison};
}
async function open(page:Page,info:TestInfo,input=seed()){
  seeds.set(info.testId,structuredClone(input));await page.exposeFunction('__variantGrooveValidate',(request:unknown)=>HumanVariantRequestSchema.parse(request));
  await page.addInitScript(value=>{window.__variantGrooveSeed=value;},input);
  const html=await server.transformIndexHtml('/__variant-groove-fixture','<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:auto!important;min-height:100%;overflow:visible!important}</style></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-midi-groove-harness.tsx"></script></body></html>');
  await page.route('**/__variant-groove-fixture',route=>route.fulfill({contentType:'text/html',body:html}));await page.goto(url+'/__variant-groove-fixture');await page.waitForFunction(()=>Boolean(window.__variantGrooveHarness));
}
const state=(page:Page):Promise<VariantGrooveHarnessState>=>page.evaluate(()=>window.__variantGrooveHarness.get());
const card=(page:Page)=>page.locator('details[aria-label="Variant MIDI Groove proposal draft"]');
const save=(page:Page)=>page.getByRole('button',{name:'Save variant Groove proposal',exact:true});
const rows=(page:Page)=>page.getByRole('list',{name:'Variant Groove linked note preview',exact:true}).locator(':scope > li');
async function show(page:Page){await expect(card(page)).toHaveCount(1);await card(page).locator(':scope > summary').click();}
async function choose(page:Page,scope:'selected'|'all'='selected',noteIds?:string[]){
  const s=await state(page),ctx=s.seed.comparison.variantMidiGrooveContext!,track=Object.values(ctx.tracks).find(t=>t.kind==='instrument')!,clip=Object.values(ctx.clips).find(c=>c.kind==='midi')as MidiClip;
  await page.getByLabel('Compared variant track for Groove',{exact:true}).selectOption(track.id);await page.getByLabel('Compared variant MIDI clip for Groove',{exact:true}).selectOption(clip.id);await page.getByLabel('Variant Groove scope',{exact:true}).selectOption(scope);
  if(scope==='selected')for(const id of noteIds??[clip.noteOrder[3],clip.noteOrder[1],clip.noteOrder[0]])await page.getByLabel('Choose Groove source note '+id,{exact:true}).check();
  await page.getByRole('button',{name:'Capture variant Groove originals',exact:true}).click();
}
async function author(page:Page,grid='240',offsets='0,40',strength='1'){
  await page.getByLabel('Variant Groove grid ticks',{exact:true}).fill(grid);await page.getByLabel('Variant Groove offsets ticks',{exact:true}).fill(offsets);await page.getByLabel('Variant Groove strength',{exact:true}).fill(strength);
}
async function ready(page:Page,info:TestInfo,input=seed(),scope:'selected'|'all'='selected'){await open(page,info,input);await show(page);await choose(page,scope);await author(page);}
async function observe(page:Page,mode:string){
  await page.evaluate(value=>{
    const h=window.__variantGrooveHarness,s=h.get().seed,ctx=s.comparison.variantMidiGrooveContext!,c=Object.values(ctx.clips).find(c=>c.kind==='midi')as MidiClip;
    if(value==='source')c.notes[c.noteOrder[1]].startTick++;
    if(value==='unselected')c.notes[c.noteOrder[4]].velocity=0.3;
    if(value==='context')ctx.tracks[c.trackId].name+=' changed';
    if(value==='Main-frame'){s.project.revision++;s.comparison.comparisonCapture.projectRevision=s.project.revision;}
    if(value==='variant-frame'){s.project.variants[s.variantId].revision++;s.comparison.comparisonCapture.variantRevision=s.project.variants[s.variantId].revision;}
    if(value==='comparison')s.comparison.comparisonCapture.stateSha256='b'.repeat(64);
    if(value==='missing-context')s.comparison.variantMidiGrooveContext=undefined;
    if(value==='missing-clip')delete ctx.clips[c.id];
    if(value==='missing-track')delete ctx.tracks[c.trackId];
    if(value==='missing-note'){delete c.notes[c.noteOrder[1]];c.noteOrder=c.noteOrder.filter(id=>id!=='groove-note-1');}
    h.observe(s);
  },mode);
}
test('[663 baseline] offers explicit blank captured Groove choices and separately blank authored settings',async({page},info)=>{
  await open(page,info);await show(page);for(const name of['Compared variant track for Groove','Compared variant MIDI clip for Groove','Variant Groove scope'])await expect(page.getByLabel(name,{exact:true})).toHaveValue('');
  await expect(page.getByRole('button',{name:'Capture variant Groove originals',exact:true})).toBeDisabled();await choose(page);for(const name of['Variant Groove grid ticks','Variant Groove offsets ticks','Variant Groove strength'])await expect(page.getByLabel(name,{exact:true})).toHaveValue('');await expect(save(page)).toBeDisabled();expect((await state(page)).requests).toEqual([]);
});
test('[663] submits strict selected12 captured originals by explicit Save Enter and leaves Main unchanged',async({page},info)=>{
  await ready(page,info);await expect(rows(page)).toHaveCount(3);await expect(rows(page).nth(0)).toContainText('250 → 290');await expect(rows(page).nth(1)).toContainText('240 → 280');await expect(rows(page).nth(2)).toContainText('0 → 0');
  const before=await state(page);await save(page).press('Enter');await expect.poll(async()=>(await state(page)).requests.length).toBe(1);const after=await state(page),request=after.requests[0],ctx=before.seed.comparison.variantMidiGrooveContext!,c=Object.values(ctx.clips).find(c=>c.kind==='midi')as MidiClip;
  expect(Object.keys(request).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedMidiGroove','expectedTrack','expectedClip','scope','noteIds','gridTicks','grooveOffsetsTicks','strength'].sort());expect(request).toMatchObject({action:'groove-midi-notes',scope:'selected',noteIds:[c.noteOrder[3],c.noteOrder[1],c.noteOrder[0]],gridTicks:240,grooveOffsetsTicks:[0,40],strength:1});
  expect(request.expectedClip).toEqual(c);expect(request.expectedMidiGroove).toEqual(ctx);expect(request.expectedComparison).toEqual(before.seed.comparison.comparisonCapture);expect(after.seed.project).toEqual(before.seed.project);
  for(const name of['Compared variant track for Groove','Compared variant MIDI clip for Groove','Variant Groove scope'])await expect(page.getByLabel(name,{exact:true})).toHaveValue('');await expect(page.getByLabel('Variant Groove grid ticks',{exact:true})).toHaveCount(0);
});
test('[663] all scope keeps513 linked notes on128-row pages and submits strict11 without IDs',async({page},info)=>{
  await ready(page,info,seed(513),'all');await expect(rows(page)).toHaveCount(128);await expect(page.getByText('Notes 1–128 of 513 · page 1/5',{exact:true})).toBeVisible();for(let i=0;i<4;i++)await page.getByRole('button',{name:'Next variant Groove preview page',exact:true}).click();await expect(rows(page)).toHaveCount(1);await expect(rows(page).first()).toContainText('groove-note-512');
  await save(page).click();await expect.poll(async()=>(await state(page)).requests.length).toBe(1);const request=(await state(page)).requests[0];expect(request.scope).toBe('all');expect(Object.hasOwn(request,'noteIds')).toBe(false);expect(Object.keys(request)).toHaveLength(11);expect(request.expectedClip.noteOrder).toHaveLength(513);
});
test('[663] selected source paging retains explicit caller IDs without a512 limit',async({page},info)=>{
  await open(page,info,seed(513));await show(page);const s=await state(page),ctx=s.seed.comparison.variantMidiGrooveContext!,c=Object.values(ctx.clips).find(c=>c.kind==='midi')as MidiClip;
  await page.getByLabel('Compared variant track for Groove',{exact:true}).selectOption(c.trackId);await page.getByLabel('Compared variant MIDI clip for Groove',{exact:true}).selectOption(c.id);await page.getByLabel('Variant Groove scope',{exact:true}).selectOption('selected');
  await page.getByLabel('Choose Groove source note groove-note-1',{exact:true}).check();for(let i=0;i<4;i++)await page.getByRole('button',{name:'Next variant Groove source page',exact:true}).click();await page.getByLabel('Choose Groove source note groove-note-512',{exact:true}).check();await page.getByRole('button',{name:'Capture variant Groove originals',exact:true}).click();await author(page);await expect(rows(page)).toHaveCount(2);await expect(rows(page).nth(1)).toContainText('groove-note-512');await save(page).click();await expect.poll(async()=>(await state(page)).requests.length).toBe(1);expect((await state(page)).requests[0].noteIds).toEqual(['groove-note-1','groove-note-512']);
});
for (const mode of ['source', 'unselected', 'context', 'Main-frame', 'variant-frame', 'comparison', 'equal-generation']) test('[663] withholds stale '+mode+' then reloads same IDs scope and settings',async({page},info)=>{
  await ready(page,info);await observe(page,mode);await expect(save(page)).toBeDisabled();await expect(page.getByRole('alert')).toContainText('originals or comparison changed');await expect(page.getByLabel('Variant Groove offsets ticks',{exact:true})).toHaveValue('0,40');await expect(rows(page).nth(0)).toContainText('250 → 290');
  await page.getByRole('button',{name:'Capture variant Groove originals',exact:true}).click();await expect(save(page)).toBeEnabled();await expect(page.getByLabel('Variant Groove scope',{exact:true})).toHaveValue('selected');await expect(page.getByLabel('Variant Groove offsets ticks',{exact:true})).toHaveValue('0,40');expect((await state(page)).requests).toEqual([]);
});
for(const mode of['missing-context','missing-track','missing-clip','missing-note'])test('[663] keeps captured unavailable '+mode+' with no replacement',async({page},info)=>{
  await ready(page,info);const before=await state(page);await observe(page,mode);await expect(save(page)).toBeDisabled();await expect(page.getByRole('alert')).toContainText('unavailable');await expect(page.getByRole('button',{name:'Capture variant Groove originals',exact:true})).toBeDisabled();
  await expect(page.getByLabel('Compared variant MIDI clip for Groove',{exact:true})).toHaveValue((Object.values(before.seed.comparison.variantMidiGrooveContext!.clips).find(c=>c.kind==='midi')as MidiClip).id);await expect(rows(page).nth(0)).toContainText('250 → 290');expect((await state(page)).requests).toEqual([]);
});
for (const [field, value] of [['Variant Groove grid ticks', '240.5'], ['Variant Groove offsets ticks', '0,1.5'], ['Variant Groove strength', 'NaN']] as const) test('[663] refuses authored '+field+' '+JSON.stringify(value),async({page},info)=>{
  await ready(page,info);await page.getByLabel(field,{exact:true}).fill(value);await expect(save(page)).toBeDisabled();await expect(page.getByRole('alert')).toBeVisible();expect((await state(page)).requests).toEqual([]);
});
test('[663] withholds a no-op Groove with zero strength', async ({page},info)=>{
  await ready(page,info);await page.getByLabel('Variant Groove strength',{exact:true}).fill('0');await expect(save(page)).toBeDisabled();await expect(page.getByText('No starts change. Save is unavailable and no proposal history will be created.',{exact:true})).toBeVisible();expect((await state(page)).requests).toEqual([]);
});
for(const mode of['Main','variant','branch'])test('[663] shows exhausted full '+mode+' revision capacity before Save',async({page},info)=>{
  const input=seed();if(mode==='Main'){input.project.revision=Number.MAX_SAFE_INTEGER;input.comparison.comparisonCapture.projectRevision=input.project.revision;}if(mode==='variant'){input.project.variants[input.variantId].revision=Number.MAX_SAFE_INTEGER;input.comparison.comparisonCapture.variantRevision=Number.MAX_SAFE_INTEGER;}if(mode==='branch')input.comparison.variantMidiGrooveContext!.revision=Number.MAX_SAFE_INTEGER;
  await ready(page,info,input);await expect(save(page)).toBeDisabled();await expect(page.getByRole('alert')).toContainText('revision budget');expect((await state(page)).requests).toEqual([]);
});
test('[663] permits unchanged selected MAX metadata and shows changed-only costs',async({page},info)=>{
  const input=seed(),c=Object.values(input.comparison.variantMidiGrooveContext!.clips).find(c=>c.kind==='midi')as MidiClip;c.notes['groove-note-0'].revision=Number.MAX_SAFE_INTEGER;await ready(page,info,input);await expect(save(page)).toBeEnabled();await expect(page.getByRole('status')).toContainText('Changed-note cost 2; clip cost 1');
  await page.getByText('Groove selected original note records',{exact:true}).click();await expect(page.getByLabel('Groove selected original note records full original',{exact:true})).toContainText('9007199254740991');expect((await state(page)).requests).toEqual([]);
});
test('[663] empty all scope is readable without a savable proposal',async({page},info)=>{
  await ready(page,info,seed(0),'all');await expect(rows(page)).toHaveCount(0);await expect(save(page)).toBeDisabled();await expect(page.getByText('No starts change. Save is unavailable and no proposal history will be created.',{exact:true})).toBeVisible();
});
test('[663] field Enter and composition do not save and Cancel clears every draft choice',async({page},info)=>{
  await ready(page,info);await page.getByLabel('Variant Groove grid ticks',{exact:true}).press('Enter');await save(page).evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})));expect((await state(page)).requests).toEqual([]);
  await page.getByRole('button',{name:'Cancel variant Groove draft',exact:true}).click();for(const name of['Compared variant track for Groove','Compared variant MIDI clip for Groove','Variant Groove scope'])await expect(page.getByLabel(name,{exact:true})).toHaveValue('');await expect(page.getByLabel('Variant Groove grid ticks',{exact:true})).toHaveCount(0);
});
for(const outcome of['resolve','reject']as const)test('[663] retires all fields before pending '+outcome+' and blocks duplicate activation',async({page},info)=>{
  await ready(page,info);await page.evaluate(value=>window.__variantGrooveHarness.hold(value),outcome);await save(page).dblclick({force:true});await expect.poll(async()=>(await state(page)).requests.length).toBe(1);
  for(const name of['Compared variant track for Groove','Compared variant MIDI clip for Groove','Variant Groove scope']){await expect(page.getByLabel(name,{exact:true})).toHaveValue('');await expect(page.getByLabel(name,{exact:true})).toBeDisabled();}
  await expect(save(page)).toHaveCount(0);await page.evaluate(()=>window.__variantGrooveHarness.release());await expect(page.getByLabel('Compared variant track for Groove',{exact:true})).toBeEnabled();if(outcome==='reject')await expect(page.getByRole('status')).toContainText('not confirmed');expect((await state(page)).requests).toHaveLength(1);
});
test('[663] late rejected old owner cannot overwrite a replacement draft',async({page},info)=>{
  await ready(page,info);await page.evaluate(()=>window.__variantGrooveHarness.hold('reject'));await save(page).click();
  await page.evaluate(()=>{const h=window.__variantGrooveHarness,s=h.get().seed;s.project.id='replacement-project';s.project.createdAt='2026-10-20T23:00:00.000Z';s.comparison.comparisonCapture.projectId=s.project.id;s.comparison.variantMidiGrooveContext!.id=s.project.id;s.comparison.variantMidiGrooveContext!.createdAt=s.project.createdAt;h.observe(s);});
  await show(page);await choose(page,'all');await author(page,'120','17,0','0.5');await expect(save(page)).toBeEnabled();await page.evaluate(()=>window.__variantGrooveHarness.release());await expect.poll(async()=>(await state(page)).settled).toBe(1);await expect(page.getByLabel('Variant Groove offsets ticks',{exact:true})).toHaveValue('17,0');await expect(save(page)).toBeEnabled();await expect(page.getByText('The Groove proposal was not confirmed. Compare again before drafting another proposal.',{exact:true})).toHaveCount(0);
});
test('[663] full context and three frames are lazy and retain all123 owners',async({page},info)=>{
  await ready(page,info,seed(5,false,123),'all');await expect(card(page).locator('pre')).toHaveCount(0);await page.getByText('Groove complete source context',{exact:true}).click();await expect(page.getByLabel('Groove complete source context full original',{exact:true})).toContainText('Recorded full peer 122');
  await page.getByText('Groove three comparison frames',{exact:true}).click();await expect(page.getByLabel('Groove three comparison frames full original',{exact:true})).toContainText('stateSha256');await expect(page.getByLabel('Groove three comparison frames full original',{exact:true})).toContainText('snapshotAssetId');await expect(card(page).locator('pre')).toHaveCount(2);await expect(page.locator('img')).toHaveCount(0);
});
for (const [width, long] of [[1280, false], [640, true]] as const) test('[663] layout '+width+(long?' long identities':' normal'),async({page},info)=>{
  await page.setViewportSize({width,height:1000});await ready(page,info,seed(5,long),'all');await expect(save(page)).toBeEnabled();expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);const bounds=await card(page).boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
  await info.attach('variant-groove-layout-'+width+(long?'-long':'-normal'),{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
});
