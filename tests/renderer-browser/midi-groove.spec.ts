import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { applyProjectTransaction, HUMAN_ACTOR, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { createServer, type ViteDevServer } from 'vite';
import { resolve } from 'node:path';
import { seed, invalidGrooveFields } from '../fixtures/groove';
import type { GrooveHarnessState, GrooveSeed } from './midi-groove-harness';

let server: ViteDevServer, editorUrl: string;
const seeds = new Map<string, GrooveSeed>();
test.beforeAll(async () => {
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen(); const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Groove fixture server did not bind a port.');
  editorUrl = 'http://127.0.0.1:' + address.port;
});
test.afterAll(async () => { await server.close(); });
test.afterEach(async ({ page }, info) => {
  const final = await page.evaluate(() => window.__grooveHarness?.get()).catch(error => ({ unavailable: String(error) }));
  await info.attach('groove-input-and-result', { body: Buffer.from(JSON.stringify({ initial: seeds.get(info.testId), final, errors: info.errors, qualification: 'Focused actual renderer component and Node Core adapter; no native, real transport, MCP network or formal acceptance.' }, null, 2)), contentType: 'application/json' });
});
async function open(page: Page, info: TestInfo, input = seed()) {
  seeds.set(info.testId, structuredClone(input));
  await page.exposeFunction('__grooveApply', ({ project, edit }: { project: AIMuseProject; edit: Parameters<typeof applyProjectTransaction>[1] }) => applyProjectTransaction(project, edit, { authenticatedActor: HUMAN_ACTOR }).project);
  await page.addInitScript(value => { window.__grooveSeed = value; }, input);
  const html = await server.transformIndexHtml('/__groove-fixture', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/midi-groove-harness.tsx"></script></body></html>');
  await page.route('**/__groove-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(editorUrl + '/__groove-fixture');
  await expect(page.getByLabel('MIDI transform action', { exact: true })).toBeVisible();
  await page.waitForFunction(() => Boolean(window.__grooveHarness));
}
const state = (page: Page): Promise<GrooveHarnessState> => page.evaluate(() => window.__grooveHarness.get());
async function groove(page: Page) { await page.getByLabel('MIDI transform action', { exact: true }).selectOption('groove'); }
async function author(page: Page, scope: 'selected' | 'all' = 'selected', grid = '240', offsets = '0,40', strength = '1') {
  await page.getByLabel('Groove scope', { exact: true }).selectOption(scope);
  await page.getByLabel('Groove grid ticks', { exact: true }).fill(grid);
  await page.getByLabel('Groove offsets ticks', { exact: true }).fill(offsets);
  await page.getByLabel('Groove strength', { exact: true }).fill(strength);
  await page.getByRole('button', { name: 'Capture Groove source', exact: true }).click();
}
const apply = (page: Page) => page.getByRole('button', { name: 'Apply Groove', exact: true });
const rows = (page: Page) => page.getByRole('list', { name: 'Groove linked note preview', exact: true }).locator(':scope > li');
async function mutate(page: Page, kind: string) {
  await page.evaluate(value => {
    const h = window.__grooveHarness, s = h.get(), p = s.project, c = p.clips[s.clipId] as MidiClip;
    if (value === 'selection') { h.select([c.noteOrder[1]]); return; }
    if (value === 'selection-order') { h.select([...s.selection].reverse()); return; }
    if (value === 'unselected') c.notes[c.noteOrder[4]].velocity = 0.4;
    if (value === 'peer-project') p.name = 'Unrelated peer rename';
    h.observe(p);
  }, kind);
}
test('[661 baseline] exposes explicitly authored Groove controls', async ({ page }, info) => {
  await open(page, info); await groove(page);
  await expect(page.getByRole('region', { name: 'Groove timing pattern', exact: true })).toBeVisible();
  for (const field of ['Groove scope', 'Groove grid ticks', 'Groove offsets ticks', 'Groove strength']) await expect(page.getByLabel(field, { exact: true })).toHaveValue('');
  await expect(apply(page)).toBeDisabled(); expect((await state(page)).calls).toEqual([]);
});
test('[661] previews literal manager examples and applies only selected starts with exact captured revision', async ({ page }, info) => {
  await open(page, info); await groove(page); const before = await state(page); await author(page);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).nth(0)).toContainText('250 → 290'); await expect(rows(page).nth(1)).toContainText('240 → 280'); await expect(rows(page).nth(2)).toContainText('0 → 0');
  expect((await state(page)).project).toEqual(before.project); expect((await state(page)).calls).toEqual([]);
  await apply(page).click(); await expect.poll(async () => (await state(page)).calls.length).toBe(1);
  await expect(page.getByText('Groove applied. Undo restores the previous notes. Capture again to author another application.', { exact: true })).toBeVisible();
  const after = await state(page), call = after.calls[0], source = before.project.clips[before.clipId] as MidiClip, result = after.project.clips[after.clipId] as MidiClip;
  expect(call.options).toEqual({ preserveRevisions: true }); expect(call.edit.operations).toEqual([{ kind: 'midi.semantic', action: 'groove', clipId: before.clipId, expectedRevision: source.revision, scope: 'selected', noteIds: before.selection, gridTicks: 240, grooveOffsetsTicks: [0,40], strength: 1 }]);
  expect(result.notes['note-3'].startTick).toBe(290); expect(result.notes['note-1'].startTick).toBe(280); expect(result.notes['note-0']).toEqual(source.notes['note-0']); expect(result.notes['note-4']).toEqual(source.notes['note-4']);
  expect(result.controlOrder).toEqual(source.controlOrder); expect(result.controls).toEqual(source.controls); expect(result.pitchBends).toEqual(source.pitchBends); expect(result.noteOrder).toEqual(source.noteOrder); expect(result.loopLengthTicks).toBe(720);
  for (const field of ['Groove scope', 'Groove grid ticks', 'Groove offsets ticks', 'Groove strength']) await expect(page.getByLabel(field, { exact: true })).toHaveValue('');
  await expect(apply(page)).toBeDisabled();
});
test('[661] refuses invalid Groove fields without dispatch and recovers after correction', async ({ page }, info) => {
  await open(page, info); await groove(page); await author(page);
  // Exercise each input's wiring. The editor parser suite owns the boundaries.
  const [grid, , offsets, , , , strength] = invalidGrooveFields;
  for (const [field, value, message] of [grid, offsets, strength]) {
    const input = page.getByLabel(field, { exact: true }), before = await input.inputValue();
    await input.fill(value);
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(apply(page)).toBeDisabled();
    await input.fill(before);
    await expect(apply(page)).toBeEnabled();
  }
  expect((await state(page)).calls).toEqual([]);
});
for (const kind of ['selection-order', 'unselected']) test('[661] withholds stale captured ' + kind, async ({ page }, info) => {
  await open(page, info); await groove(page); await author(page); await expect(apply(page)).toBeEnabled(); await mutate(page, kind);
  await expect(page.getByRole('alert')).toContainText('captured clip or selected scope changed'); await expect(apply(page)).toBeDisabled();
  await expect(rows(page).nth(0)).toContainText('250 → 290'); expect((await state(page)).calls).toEqual([]);
  await page.getByRole('button', { name: 'Capture Groove source', exact: true }).click(); await expect(apply(page)).toBeEnabled();
});
test('[661] all scope captures the full513 order without512 truncation and selection drift is irrelevant', async ({ page }, info) => {
  await open(page, info, seed(513)); await groove(page); await author(page,'all'); await expect(rows(page)).toHaveCount(128);
  await expect(page.getByText('Notes 1–128 of 513 · page 1/5', { exact: true })).toBeVisible();
  for (let i=0;i<4;i++) await page.getByRole('button',{name:'Next Groove preview page',exact:true}).click();
  await expect(rows(page)).toHaveCount(1); await expect(rows(page).first()).toContainText('note-512');
  await mutate(page,'selection'); await expect(apply(page)).toBeEnabled(); await apply(page).click();
  await expect.poll(async () => (await state(page)).calls.length).toBe(1);
  const op = (await state(page)).calls[0].edit.operations[0]; expect(op).toMatchObject({scope:'all', action:'groove'}); expect(Object.hasOwn(op,'noteIds')).toBe(false);
});
for (const offsets of ['0,0','0,40']) test('[661] withholds whole no-op pattern=' + offsets, async ({ page },info) => {
  await open(page, info); await groove(page); await author(page,'selected','240',offsets,offsets==='0,40'?'0':'1');
  await expect(page.getByText('No note starts change. Apply is unavailable and no history entry will be created.',{exact:true})).toBeVisible(); await expect(apply(page)).toBeDisabled(); expect((await state(page)).calls).toEqual([]);
});
test('[661] selected unavailable is explicit and empty all remains a no-op', async ({page},info) => {
  await open(page,info,seed(0)); await groove(page); await author(page);
  await expect(page.getByRole('status')).toContainText('available, nonempty'); await expect(apply(page)).toBeDisabled();
  await author(page,'all'); await expect(rows(page)).toHaveCount(0); await expect(apply(page)).toBeDisabled();
});
test('[661] refuses full result bounds and safe derived cycle without clamping', async ({page},info) => {
  await open(page,info); await groove(page); await author(page,'selected','240','-1,40','1');
  await expect(page.getByRole('alert')).toContainText('negative or unsafe full note timing'); await expect(apply(page)).toBeDisabled();
  await page.getByLabel('Groove grid ticks',{exact:true}).fill('9007199254740991');
  await expect(page.getByRole('alert')).toContainText('complete Groove cycle'); expect((await state(page)).calls).toEqual([]);
});
test('[661] allows an unrelated project edit and records the captured clip revision', async ({page},info) => {
  await open(page,info); await groove(page); await author(page); await mutate(page,'peer-project');
  await expect(apply(page)).toBeEnabled(); await apply(page).click(); await expect.poll(async()=> (await state(page)).calls.length).toBe(1);
  expect((await state(page)).project.name).toBe('Unrelated peer rename');
});
test('[661] field Enter and composition are read-only; clearing removes all authored settings', async ({page},info) => {
  await open(page,info); await groove(page); await author(page);
  await page.getByLabel('Groove grid ticks',{exact:true}).press('Enter');
  await page.getByLabel('Groove strength',{exact:true}).evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})));
  expect((await state(page)).calls).toEqual([]); await page.getByRole('button',{name:'Cancel Groove draft',exact:true}).click(); await expect(apply(page)).toBeDisabled();
  for(const field of ['Groove scope','Groove grid ticks','Groove offsets ticks','Groove strength']) await expect(page.getByLabel(field,{exact:true})).toHaveValue('');
});
for (const outcome of ['success','false','throw'] as const) test('[661] retires draft before await and prevents duplicate pending ' + outcome, async ({page},info) => {
  await open(page,info); await groove(page); await author(page); await page.evaluate(value=>window.__grooveHarness.delay(value),outcome);
  await apply(page).dblclick({force:true}); await expect.poll(async()=> (await state(page)).calls.length).toBe(1);
  await expect(apply(page)).toBeDisabled(); await expect(page.getByLabel('MIDI transform action',{exact:true})).toBeDisabled();
  for(const field of ['Groove scope','Groove grid ticks','Groove offsets ticks','Groove strength']) await expect(page.getByLabel(field,{exact:true})).toHaveValue('');
  await page.evaluate(()=>window.__grooveHarness.release()); await expect(page.getByLabel('MIDI transform action',{exact:true})).toBeEnabled();
  await expect(page.getByRole('status')).toContainText(outcome==='success'?'Groove applied':outcome==='false'?'not confirmed':'transport rejected');
  await expect(apply(page)).toBeDisabled();
});
test('[661] late completion cannot clear a different project draft', async ({page},info) => {
  await open(page,info); await groove(page); await author(page); await page.evaluate(()=>window.__grooveHarness.delay('success')); await apply(page).click();
  await page.evaluate(()=>{const h=window.__grooveHarness,s=h.get();s.project.id='replacement-project';s.project.createdAt='2026-10-20T23:59:00.000Z';h.observe(s.project);});
  await expect(page.getByLabel('Groove grid ticks',{exact:true})).toHaveValue(''); await author(page,'all','120','17,0','0.5');
  await expect(apply(page)).toBeEnabled(); await page.evaluate(()=>window.__grooveHarness.release());
  await expect.poll(async()=> (await state(page)).settled).toBe(1);
  await expect(page.getByLabel('Groove grid ticks',{exact:true})).toHaveValue('120'); await expect(page.getByLabel('Groove offsets ticks',{exact:true})).toHaveValue('17,0'); await expect(apply(page)).toBeEnabled();
  expect((await state(page)).project.id).toBe('replacement-project');
});
test('[661] unmounted late failure cannot replace a newly mounted editor draft', async ({page},info) => {
  await open(page,info); await groove(page); await author(page); await page.evaluate(()=>window.__grooveHarness.delay('throw')); await apply(page).click();
  await page.evaluate(()=>window.__grooveHarness.mount(false)); await expect(page.getByLabel('MIDI transform action',{exact:true})).toBeHidden();
  await page.evaluate(()=>window.__grooveHarness.mount(true)); await groove(page); await author(page,'all','120','19,0','1');
  await page.evaluate(()=>window.__grooveHarness.release()); await expect.poll(async()=> (await state(page)).settled).toBe(1);
  await expect(page.getByLabel('Groove offsets ticks',{exact:true})).toHaveValue('19,0'); await expect(apply(page)).toBeEnabled();
  await expect(page.getByText('Fixture Groove transport rejected.',{exact:true})).toBeHidden();
});
for (const [width, long] of [[1280, false], [640, true]] as const) test('[661] layout ' + width + (long?' long identities':' normal'), async ({page},info) => {
  await page.setViewportSize({width,height:1000}); await open(page,info,seed(5,long)); await groove(page); await author(page,'all');
  await expect(rows(page)).toHaveCount(5); await expect(apply(page)).toBeEnabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const bounds=await page.getByRole('region',{name:'Groove timing pattern',exact:true}).boundingBox(); expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
  await info.attach('groove-layout-'+width+(long?'-long':'-normal'),{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
});
