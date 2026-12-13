import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { AIMuseProjectSchema, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { buildHumanVariantMidiGrooveContext, HumanVariantComparisonSummarySchema, HumanVariantRequestSchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { emptyGrooveTemplateLibrary, type GrooveTemplateRequest, type GrooveTemplateResponse, type GrooveTemplateSettings } from '../../src/common/groove-templates';
import { GrooveTemplateLibrary, GROOVE_TEMPLATE_LIBRARY_FILENAME } from '../../src/main/groove-template-library';
import { makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import type { AIMuseDesktopAPI } from '../../src/common/contracts';
import type { GrooveHarnessState, GrooveSeed } from './midi-groove-harness';
import type { VariantGrooveHarnessState, VariantGrooveSeed } from './variant-midi-groove-harness';

type Mode = 'main' | 'variant';
type Call = { request: unknown; response?: GrooveTemplateResponse; phase: string; controlled?: string };
type Control = { action: string; throwAfter?: boolean; warning?: boolean; hold: boolean; entered: Promise<void>; release(): void; enteredResolve(): void; settled: Promise<void>; settle(): void; started: boolean };
type Scene = { page: Page; info: TestInfo; mode: Mode; profile: string; file: string; store: GrooveTemplateLibrary; main: GrooveSeed; variant: VariantGrooveSeed; calls: Call[]; controls: Control[]; next?: Control };
declare global { interface Window { __grooveTemplatesManage(request: GrooveTemplateRequest): Promise<GrooveTemplateResponse>; __grooveTemplateClientReplies: number } }
let server: ViteDevServer, url: string;
const scenes = new Map<string, Scene[]>();
const timing = (offset = 17): GrooveTemplateSettings => ({ gridTicks: 240, grooveOffsetsTicks: [0, offset], strength: 1 });
test.beforeAll(async () => {
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } }); await server.listen(); const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Template editor fixture server did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterAll(async () => { await server.close(); });
test.afterEach(async ({ page }, info) => {
  const all = scenes.get(info.testId) ?? [];
  for (const scene of all) for (const control of scene.controls) control.release();
  await Promise.all(all.flatMap(scene => scene.controls.filter(control => control.started).map(control => control.settled)));
  const current = await page.evaluate(() => ({ main: window.__grooveHarness?.get(), variant: window.__variantGrooveHarness?.get() })).catch(error => ({ unavailable: String(error) }));
  const subjects: { path: string; bytes: number; sha256: string }[] = [], profiles: unknown[] = [];
  for (const scene of all) {
    let bytes: Buffer | undefined;
    try { bytes = await readFile(scene.file); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; }
    if (bytes) subjects.push({ path: scene.file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    profiles.push({ profile: scene.profile, initialMain: scene.main, initialVariant: scene.variant, calls: scene.calls, finalBytesUtf8: bytes?.toString('utf8'), exists: Boolean(bytes) });
  }
  await info.attach('groove-template-profile-subjects.json', { body: Buffer.from(JSON.stringify({ subjects }, null, 2)), contentType: 'application/json' });
  await info.attach('groove-template-editor-input-and-result.json', { body: Buffer.from(JSON.stringify({ current, profiles, errors: info.errors, qualification: 'Actual Main/card/shared library components; real Node profile store and Core adapter/strict proposal validation through an explicit synthetic binding. All profiles are fresh test-owned paths; no actual user profile, Electron IPC, native/audio/MCP start, authenticated branch commit or formal acceptance. Any controlled transport/durability response is labelled per call. Fixed document auto-overflow/fullPage is distinct from native dock/modal sizing.' }, null, 2)), contentType: 'application/json' });
});

function mainSeed(count = 5, long = false): GrooveSeed {
  const project = createProject('song', 'Groove source fixture'), track = project.tracks[project.trackOrder[0]];
  const clip = makeMidiClip(track.id, 7321, long ? ('Authored arrangement clip · '.repeat(12)).slice(0,200) : 'Off-grid phrase');
  clip.id = long ? ('groove-clip-' + 'long-identity-'.repeat(17)).slice(0,240) : 'groove-clip';
  clip.durationTicks = count > 5 ? 2_000_000 : 960; clip.loopEnabled = true; clip.loopLengthTicks = 720;
  for (let i = 0; i < count; i++) {
    const note = makeNote(i < 5 ? [0, 240, 480, 250, 901][i] : i * 240, 60 + i % 12, 120, 0.7);
    note.id = long ? String(i) + '-' + 'long-note-identity-'.repeat(12) : 'note-' + i;
    note.channel = i % 3; note.releaseVelocity = 0.37; note.probability = 0.83;
    clip.notes[note.id] = note; clip.noteOrder.push(note.id);
  }
  clip.controls.cc = { id: 'cc', revision: 0, createdAt: project.createdAt, updatedAt: project.updatedAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, tick: 300, controller: 64, value: 0.4, channel: 0 }; clip.controlOrder.push('cc');
  clip.pitchBends.bend = { id: 'bend', revision: 0, createdAt: project.createdAt, updatedAt: project.updatedAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, tick: 400, value: -0.25, channel: 0 }; clip.pitchBendOrder.push('bend');
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  AIMuseProjectSchema.parse(project);
  return { project, clipId: clip.id, selection: count ? [clip.noteOrder[Math.min(3, count - 1)], ...(count > 1 ? [clip.noteOrder[1], clip.noteOrder[0]] : [])] : [] };
}
function variantSeed(count = 5, long = false, owners = 2): VariantGrooveSeed {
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

function succeeded(value: GrooveTemplateResponse) { if (!value.ok) throw new Error(value.message); return value; }
async function seedSaved(scene: Scene, name = 'Library 17', value = timing()) {
  const before = succeeded(await scene.store.manage({ action: 'read' })); return succeeded(await scene.store.manage({ action: 'save-as', expectedCapture: before.capture, name, settings: value }));
}
function controlNext(scene: Scene, action: string, options: { hold?: boolean; throwAfter?: boolean; warning?: boolean } = {}): Control {
  let enteredResolve!: () => void, release!: () => void, settle!: () => void; const entered = new Promise<void>(resolve => { enteredResolve = resolve; }), gate = new Promise<void>(resolve => { release = resolve; }), settled = new Promise<void>(resolve => { settle = resolve; });
  const control = { action, ...options, hold: Boolean(options.hold), entered, release, enteredResolve, settled, settle, started: false, gate }; scene.controls.push(control); scene.next = control; return control;
}
async function createScene(page: Page, info: TestInfo, mode: Mode, seed = true): Promise<Scene> {
  const prior = scenes.get(info.testId) ?? [], profile = info.outputPath('profile-' + prior.length);
  const scene: Scene = { page, info, mode, profile, file: join(profile, GROOVE_TEMPLATE_LIBRARY_FILENAME), store: new GrooveTemplateLibrary(profile), main: mainSeed(), variant: variantSeed(), calls: [], controls: [] }; prior.push(scene); scenes.set(info.testId, prior);
  if (seed) await seedSaved(scene);
  await page.exposeFunction('__grooveTemplatesManage', async (request: unknown) => {
    const action = request && typeof request === 'object' ? (request as { action?: unknown }).action : undefined;
    const control = scene.next?.action === action ? scene.next : undefined; if (control) { scene.next = undefined; control.started = true; }
    const call: Call = { request: structuredClone(request), phase: 'received' }; scene.calls.push(call);
    try {
      let result = await scene.store.manage(request); call.phase = 'store-settled';
      if (control?.warning && result.ok) { result = { ...result, warning: 'The library change reached storage, but storage durability could not be confirmed. Reload the library before making another change.' }; call.controlled = 'warning after real confirmed store change; actual directory-sync failure separately bound in666'; }
      call.response = structuredClone(result);
      if (control) { control.enteredResolve(); if (control.hold) await (control as Control & { gate: Promise<void> }).gate; }
      if (control?.throwAfter) { call.controlled = 'lost synthetic acknowledgement after real store settlement'; throw new Error('Fixture template acknowledgement was lost.'); }
      call.phase = 'returned'; return result;
    } catch (cause) { call.phase = 'rejected'; throw cause; }
    finally { control?.settle(); }
  });
  await page.exposeFunction('__grooveApply', ({ project, edit }: { project: AIMuseProject; edit: Parameters<typeof applyProjectTransaction>[1] }) => applyProjectTransaction(project, edit, { authenticatedActor: HUMAN_ACTOR }).project);
  await page.exposeFunction('__variantGrooveValidate', (request: unknown) => HumanVariantRequestSchema.parse(request));
  await page.addInitScript(() => { window.__grooveTemplateClientReplies = 0; window.aimuse = { manageGrooveTemplates: async (request: GrooveTemplateRequest) => { try { return await window.__grooveTemplatesManage(request); } finally { window.__grooveTemplateClientReplies++; } } } as unknown as AIMuseDesktopAPI; });
  await navigate(scene, mode); return scene;
}
async function navigate(scene: Scene, mode: Mode) {
  scene.mode = mode;
  const data = JSON.stringify({ main: scene.main, variant: scene.variant }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/[\u0080-\uffff]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  const entry = mode === 'main' ? 'midi-groove-harness.tsx' : 'variant-midi-groove-harness.tsx', path = '/__groove-template-' + mode;
  const html = await server.transformIndexHtml(path, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:auto!important;min-height:100%;overflow:visible!important}</style></head><body style="margin:0;background:#0e1015"><div id="root"></div><script id="groove-seed" type="application/json">' + data + '</script><script>const seeds=JSON.parse(document.getElementById("groove-seed").textContent);window.__grooveSeed=seeds.main;window.__variantGrooveSeed=seeds.variant;</script><script type="module" src="/tests/renderer-browser/' + entry + '"></script></body></html>');
  await scene.page.route('**' + path, route => route.fulfill({ contentType: 'text/html', body: html })); await scene.page.goto(url + path);
  if (mode === 'main') { await scene.page.waitForFunction(() => Boolean(window.__grooveHarness)); await scene.page.getByLabel('MIDI transform action', { exact: true }).selectOption('groove'); }
  else { await scene.page.waitForFunction(() => Boolean(window.__variantGrooveHarness)); await scene.page.locator('details[aria-label="Variant MIDI Groove proposal draft"] > summary').click(); }
}
function fields(scene: Scene) {
  const prefix = scene.mode === 'main' ? 'Groove ' : 'Variant Groove ';
  return { grid: scene.page.getByLabel(prefix + 'grid ticks', { exact: true }), offsets: scene.page.getByLabel(prefix + 'offsets ticks', { exact: true }), strength: scene.page.getByLabel(prefix + 'strength', { exact: true }) };
}
async function captureSource(scene: Scene) {
  const { page } = scene;
  if (scene.mode === 'main') { await page.getByLabel('Groove scope', { exact: true }).selectOption('selected'); await page.getByRole('button', { name: 'Capture Groove source', exact: true }).click(); }
  else {
    const context = scene.variant.comparison.variantMidiGrooveContext!, track = Object.values(context.tracks).find(value => value.kind === 'instrument')!, clip = Object.values(context.clips).find(value => value.kind === 'midi') as MidiClip;
    await page.getByLabel('Compared variant track for Groove', { exact: true }).selectOption(track.id); await page.getByLabel('Compared variant MIDI clip for Groove', { exact: true }).selectOption(clip.id); await page.getByLabel('Variant Groove scope', { exact: true }).selectOption('selected');
    for (const id of [clip.noteOrder[3], clip.noteOrder[1], clip.noteOrder[0]]) await page.getByLabel('Choose Groove source note ' + id, { exact: true }).check();
    await page.getByRole('button', { name: 'Capture variant Groove originals', exact: true }).click();
  }
}
async function author(scene: Scene, value = timing(40)) { const f = fields(scene); await f.grid.fill(String(value.gridTicks)); await f.offsets.fill(value.grooveOffsetsTicks.join(',')); await f.strength.fill(String(value.strength)); }
const panel = (scene: Scene) => scene.page.getByRole('region', { name: 'Profile Groove templates', exact: true });
const status = (scene: Scene) => scene.page.getByRole('status', { name: 'Groove template library status', exact: true });
const action = (scene: Scene) => scene.page.getByRole('button', { name: scene.mode === 'main' ? 'Apply Groove' : 'Save variant Groove proposal', exact: true });
const button = (scene: Scene, name: string) => panel(scene).getByRole('button', { name, exact: true });
async function openLibrary(scene: Scene) { await scene.page.getByRole('button', { name: 'Open Groove template library', exact: true }).click(); await expect(status(scene)).toContainText('Profile templates loaded.'); }
async function chooseSaved(scene: Scene, label = 'Library 17') { await panel(scene).getByLabel('Saved Groove template', { exact: true }).selectOption({ label }); }
async function ready(scene: Scene, value = timing(40)) { await captureSource(scene); await author(scene, value); await openLibrary(scene); await chooseSaved(scene); }
async function musicalState(scene: Scene): Promise<GrooveHarnessState | VariantGrooveHarnessState> { return scene.mode === 'main' ? scene.page.evaluate(() => window.__grooveHarness.get()) : scene.page.evaluate(() => window.__variantGrooveHarness.get()); }
async function packets(scene: Scene) { return scene.mode === 'main' ? (await scene.page.evaluate(() => window.__grooveHarness.get())).calls.map(call => call.edit) : (await scene.page.evaluate(() => window.__variantGrooveHarness.get())).requests; }
async function assertFields(scene: Scene, value: GrooveTemplateSettings) { const f = fields(scene); await expect(f.grid).toHaveValue(String(value.gridTicks)); await expect(f.offsets).toHaveValue(value.grooveOffsetsTicks.join(', ')); await expect(f.strength).toHaveValue(String(value.strength)); }
async function loadSaved(scene: Scene) { await button(scene, 'Load Groove template settings').click(); }
async function assertLiteralPacket(scene: Scene, value = timing()) {
  await expect.poll(async () => (await packets(scene)).length).toBe(1); const all = await packets(scene), first = all[0];
  const input = scene.mode === 'main' ? ('operations' in first ? first.operations[0] : undefined) : first;
  expect(input).toMatchObject({ gridTicks: value.gridTicks, grooveOffsetsTicks: value.grooveOffsetsTicks, strength: value.strength, scope: 'selected' });
  expect(input).not.toHaveProperty('templateId'); expect(input).not.toHaveProperty('templateName'); expect(input).not.toHaveProperty('library');
  if (scene.mode === 'main') { const state = await scene.page.evaluate(() => window.__grooveHarness.get()), clip = state.project.clips[state.clipId] as MidiClip; expect(clip.notes[clip.noteOrder[3]].startTick).toBe(250 + value.grooveOffsetsTicks[1] * value.strength); expect(state.calls[0].options).toEqual({ preserveRevisions: true }); }
  else { expect(HumanVariantRequestSchema.safeParse(first).success).toBe(true); expect((await scene.page.evaluate(() => window.__variantGrooveHarness.get())).seed.project).toEqual(scene.variant.project); }
}
for (const mode of ['main', 'variant'] as const) {
  test('[667] ' + mode + ' starts collapsed with no implicit library read selection scope or music', async ({ page }, info) => {
    const scene = await createScene(page, info, mode, false); expect(scene.calls).toEqual([]); expect(await packets(scene)).toEqual([]); await expect(page.getByRole('button', { name: 'Open Groove template library', exact: true })).toHaveCount(1); await openLibrary(scene);
    await expect(panel(scene)).toContainText('No saved templates in this profile'); await expect(panel(scene).getByLabel('Saved Groove template', { exact: true })).toHaveValue('');
    if (mode === 'main') await expect(page.getByLabel('Groove scope', { exact: true })).toHaveValue(''); else await expect(page.getByLabel('Variant Groove scope', { exact: true })).toHaveValue('');
    await expect(readFile(scene.file)).rejects.toMatchObject({ code: 'ENOENT' }); expect(await packets(scene)).toEqual([]);
  });
  test('[667] ' + mode + ' saves complete current timing to the real profile library without editing music or auto-selecting it', async ({ page }, info) => {
    const scene = await createScene(page, info, mode, false); await captureSource(scene); await author(scene); const before = await musicalState(scene); await openLibrary(scene);
    await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('Saved current 40'); await button(scene, 'Save Groove template as').click(); await expect(status(scene)).toContainText('library saved');
    const stored = succeeded(await scene.store.manage({ action: 'read' })); expect(stored.library.entries).toHaveLength(1); expect(stored.library.entries[0].settings).toEqual(timing(40)); expect(Object.keys(stored.library.entries[0]).sort()).toEqual(['id', 'name', 'revision', 'settings']);
    await expect(panel(scene).getByLabel('Saved Groove template', { exact: true })).toHaveValue(''); expect(await musicalState(scene)).toEqual(before); expect(await packets(scene)).toEqual([]);
  });
  test('[667] ' + mode + ' deliberately loads detached settings after explicit source choice then sends one self-contained musical packet', async ({ page }, info) => {
    const scene = await createScene(page, info, mode); await openLibrary(scene); await chooseSaved(scene); await expect(button(scene, 'Load Groove template settings')).toHaveAttribute('aria-disabled', 'true');
    const count = scene.calls.length; await button(scene, 'Load Groove template settings').evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count); expect(await packets(scene)).toEqual([]);
    await captureSource(scene); await loadSaved(scene); await assertFields(scene, timing()); expect(await packets(scene)).toEqual([]);
    await action(scene).click(); await assertLiteralPacket(scene);
  });
  test('[667] ' + mode + ' protects an existing timing draft with explicit Keep or Replace before recomputing the preview', async ({ page }, info) => {
    const scene = await createScene(page, info, mode); await ready(scene); await loadSaved(scene); const confirmation = panel(scene).getByRole('group', { name: 'Replace Groove timing draft', exact: true }); await expect(confirmation).toBeVisible(); await expect(fields(scene).offsets).toHaveValue('0,40');
    await button(scene, 'Keep current Groove draft settings').click(); await expect(confirmation).toHaveCount(0); await expect(fields(scene).offsets).toHaveValue('0,40');
    await loadSaved(scene); await button(scene, 'Replace current Groove draft settings').click(); await assertFields(scene, timing()); expect(await packets(scene)).toEqual([]);
  });
  test('[667] ' + mode + ' blocks same-turn submission of the old preview after confirmed template replacement', async ({ page }, info) => {
    const scene = await createScene(page, info, mode); await ready(scene); await expect(action(scene)).toBeEnabled(); await loadSaved(scene);
    await page.evaluate(label => { const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')]; buttons.find(value => value.getAttribute('aria-label') === 'Replace current Groove draft settings')!.click(); buttons.find(value => value.getAttribute('aria-label') === label)!.click(); }, mode === 'main' ? 'Apply Groove' : 'Save variant Groove proposal');
    const submitted = await packets(scene); expect(submitted.length).toBeLessThanOrEqual(1); for (const packet of submitted) { const input = 'operations' in packet ? packet.operations[0] : packet; expect(input).toMatchObject({ grooveOffsetsTicks: [0, 17] }); }
    if (!submitted.length) { await assertFields(scene, timing()); await action(scene).click(); } await assertLiteralPacket(scene);
  });
  test('[667] ' + mode + ' refuses an obsolete overwrite confirmation after newer authored fields', async ({ page }, info) => {
    const scene = await createScene(page, info, mode); await ready(scene); await loadSaved(scene); await fields(scene).grid.fill('120'); await button(scene, 'Replace current Groove draft settings').click();
    await expect(fields(scene).grid).toHaveValue('120'); await expect(fields(scene).offsets).toHaveValue('0,40'); await expect(status(scene)).toContainText('draft changed'); expect(await packets(scene)).toEqual([]);
  });
  test('[667] ' + mode + ' isolates a late library reply from a remounted editor and its newer draft', async ({ page }, info) => {
    const scene = await createScene(page, info, mode, false); await captureSource(scene); await author(scene); await openLibrary(scene); await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('Retained profile effect'); const hold = controlNext(scene, 'save-as', { hold: true }); await button(scene, 'Save Groove template as').click(); await hold.entered;
    await page.evaluate(mode => { if (mode === 'main') window.__grooveHarness.mount(false); else window.__variantGrooveHarness.mount(false); }, mode); await expect(panel(scene)).toHaveCount(0);
    await page.evaluate(mode => { if (mode === 'main') window.__grooveHarness.mount(true); else window.__variantGrooveHarness.mount(true); }, mode);
    if (mode === 'main') await page.getByLabel('MIDI transform action', { exact: true }).selectOption('groove'); else await page.locator('details[aria-label="Variant MIDI Groove proposal draft"] > summary').click();
    await captureSource(scene); await author(scene, timing(19)); await openLibrary(scene); await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('New local name'); await fields(scene).strength.focus(); hold.release(); await hold.settled;
    await page.waitForFunction(count => window.__grooveTemplateClientReplies === count, scene.calls.length); await expect(fields(scene).strength).toBeFocused(); await expect(fields(scene).offsets).toHaveValue('0,19'); await expect(panel(scene).getByLabel('New Groove template name', { exact: true })).toHaveValue('New local name'); expect(await packets(scene)).toEqual([]); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries.map(value => value.name)).toEqual(['Retained profile effect']);
  });
  test('[667] ' + mode + ' excludes library mutations while the deliberate musical command is pending', async ({ page }, info) => {
    const scene = await createScene(page, info, mode); await ready(scene); const count = scene.calls.length;
    await page.evaluate(mode => { if (mode === 'main') window.__grooveHarness.delay('success'); else window.__variantGrooveHarness.hold('resolve'); }, mode); await action(scene).click();
    for (const label of ['Reload Groove template library', 'Replace saved Groove template', 'Delete saved Groove template']) { await expect(button(scene, label)).toHaveAttribute('aria-disabled', 'true'); await button(scene, label).evaluate((element: HTMLButtonElement) => element.click()); }
    expect(scene.calls).toHaveLength(count); await page.evaluate(mode => { if (mode === 'main') window.__grooveHarness.release(); else window.__variantGrooveHarness.release(); }, mode); await expect.poll(async () => (await packets(scene)).length).toBe(1);
  });
  test('[667] ' + mode + ' keeps field Enter and composition separate from explicit library button activation', async ({ page }, info) => {
    const scene = await createScene(page, info, mode, false); await captureSource(scene); await author(scene); await openLibrary(scene); const name = panel(scene).getByLabel('New Groove template name', { exact: true }); await name.fill('Keyboard explicit'); const count = scene.calls.length;
    await name.press('Enter'); await name.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 }); expect(scene.calls).toHaveLength(count); expect(await packets(scene)).toEqual([]);
    await button(scene, 'Save Groove template as').focus(); await page.keyboard.press('Enter'); await expect(status(scene)).toContainText('library saved'); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries.map(value => value.name)).toEqual(['Keyboard explicit']); expect(await packets(scene)).toEqual([]);
  });
}

// The profile library is shared between Main and Variants.
test('[667] main manages stored settings name and deletion independently of the active musical draft', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main'); await ready(scene); const before = await musicalState(scene);
  await button(scene, 'Replace saved Groove template').click(); await expect(status(scene)).toContainText('library saved'); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries[0].settings).toEqual(timing(40));
  await panel(scene).getByLabel('Rename Groove template', { exact: true }).fill('Renamed literal pattern'); await button(scene, 'Rename saved Groove template').click(); await expect(panel(scene)).toContainText('Saved template: Renamed literal pattern');
  await button(scene, 'Delete saved Groove template').click(); await expect(panel(scene)).toContainText('No saved templates in this profile'); await expect(fields(scene).offsets).toHaveValue('0,40'); expect(await musicalState(scene)).toEqual(before); expect(await packets(scene)).toEqual([]);
});
test('[667] main never silently overwrites a duplicate label even through forced activation', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main'); await ready(scene); await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('Library 17'); const count = scene.calls.length;
  await expect(button(scene, 'Save Groove template as')).toHaveAttribute('aria-disabled', 'true'); await button(scene, 'Save Groove template as').evaluate((element: HTMLButtonElement) => element.click());
  expect(scene.calls).toHaveLength(count); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries[0].settings).toEqual(timing()); expect(await packets(scene)).toEqual([]);
});
test('[667] main keeps the draft after a concurrent library change and requires Reload before deliberate replacement', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main'); await ready(scene); const snapshot = succeeded(await scene.store.manage({ action: 'read' })), entry = snapshot.library.entries[0];
  succeeded(await scene.store.manage({ action: 'replace', expectedCapture: snapshot.capture, id: entry.id, expectedRevision: entry.revision, settings: timing(19) }));
  await button(scene, 'Replace saved Groove template').click(); await expect(status(scene)).toContainText('changed'); await expect(fields(scene).offsets).toHaveValue('0,40'); const count = scene.calls.length; await button(scene, 'Replace saved Groove template').evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count);
  await button(scene, 'Reload Groove template library').click(); await expect(status(scene)).toContainText('Profile templates loaded.'); await button(scene, 'Replace saved Groove template').click(); await expect(status(scene)).toContainText('library saved'); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries[0].settings).toEqual(timing(40)); expect(await packets(scene)).toEqual([]);
});
test('[667] main handles a lost acknowledgement without a duplicate save or musical change', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main', false); await captureSource(scene); await author(scene); await openLibrary(scene); await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('One committed save');
  controlNext(scene, 'save-as', { throwAfter: true }); await button(scene, 'Save Groove template as').click(); await expect(status(scene)).toContainText('not confirmed'); const count = scene.calls.length; await button(scene, 'Save Groove template as').evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count);
  await expect(fields(scene).offsets).toHaveValue('0,40'); await button(scene, 'Reload Groove template library').click(); await expect(status(scene)).toContainText('Profile templates loaded.'); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries.map(value => value.name)).toEqual(['One committed save']); expect(await packets(scene)).toEqual([]);
});
test('[667] main displays a committed durability warning and excludes further library actions until Reload', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main'); await ready(scene); controlNext(scene, 'replace', { warning: true }); await button(scene, 'Replace saved Groove template').click(); await expect(status(scene)).toContainText('change reached storage'); await expect(status(scene)).toContainText('Reload');
  const count = scene.calls.length; for (const label of ['Replace saved Groove template', 'Delete saved Groove template', 'Load Groove template settings']) await button(scene, label).evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count); await expect(fields(scene).offsets).toHaveValue('0,40');
  await button(scene, 'Reload Groove template library').click(); await expect(status(scene)).toContainText('Profile templates loaded.'); await expect(button(scene, 'Delete saved Groove template')).toHaveAttribute('aria-disabled', 'false'); expect(await packets(scene)).toEqual([]);
});
test('[667] main captures pending library values once while newer musical fields and focus remain independent', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main', false); await captureSource(scene); await author(scene); await openLibrary(scene); await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('Frozen pending values'); const hold = controlNext(scene, 'save-as', { hold: true });
  await button(scene, 'Save Groove template as').evaluate((element: HTMLButtonElement) => { element.click(); element.click(); }); await hold.entered; expect(scene.calls.filter(call => (call.request as { action: string }).action === 'save-as')).toHaveLength(1);
  await fields(scene).offsets.fill('0,19'); await fields(scene).strength.focus(); hold.release(); await expect(status(scene)).toContainText('library saved'); await expect(fields(scene).strength).toBeFocused(); await expect(fields(scene).offsets).toHaveValue('0,19'); expect(succeeded(await scene.store.manage({ action: 'read' })).library.entries[0].settings).toEqual(timing(40)); expect(await packets(scene)).toEqual([]);
});

test('[667] same-profile projects reuse templates but another isolated profile has no named entries', async ({ page, context }, info) => {
  const scene = await createScene(page, info, 'main'); await captureSource(scene); await openLibrary(scene); await chooseSaved(scene); await loadSaved(scene); await assertFields(scene, timing());
  await navigate(scene, 'variant'); await openLibrary(scene); await chooseSaved(scene); await captureSource(scene); await loadSaved(scene); await assertFields(scene, timing()); expect(await packets(scene)).toEqual([]);
  const other = await createScene(await context.newPage(), info, 'main', false); await openLibrary(other); await expect(panel(other)).toContainText('No saved templates in this profile'); expect(other.calls.filter(call => (call.request as { action: string }).action !== 'read')).toEqual([]);
});
test('[667] malformed stored bytes cannot reset the library or block an independently authored musical edit', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main', false), bytes = Buffer.from('PRIVATE UNSUPPORTED TEMPLATE DATA'); await mkdir(scene.profile, { recursive: true }); await writeFile(scene.file, bytes); await captureSource(scene); await author(scene); await page.getByRole('button', { name: 'Open Groove template library', exact: true }).click(); await expect(status(scene)).toContainText('not been reset');
  const count = scene.calls.length; await button(scene, 'Save Groove template as').evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count); expect(await readFile(scene.file)).toEqual(bytes); await action(scene).click(); await assertLiteralPacket(scene, timing(40)); expect(await readFile(scene.file)).toEqual(bytes);
});
test('[667] exhausted library metadata remains read-only without adding rejected mutation calls or a musical dependency', async ({ page }, info) => {
  const scene = await createScene(page, info, 'main', false), library = emptyGrooveTemplateLibrary(); library.revision = Number.MAX_SAFE_INTEGER; library.entries = [{ id: 'read-only-entry', revision: 0, name: 'Library 17', settings: timing() }]; await mkdir(scene.profile, { recursive: true }); await writeFile(scene.file, JSON.stringify(library)); await captureSource(scene); await author(scene); await openLibrary(scene); await chooseSaved(scene);
  const count = scene.calls.length; await panel(scene).getByLabel('New Groove template name', { exact: true }).fill('Cannot add'); await panel(scene).getByLabel('Rename Groove template', { exact: true }).fill('Cannot rename'); for (const label of ['Save Groove template as', 'Rename saved Groove template', 'Delete saved Groove template', 'Replace saved Groove template']) await button(scene, label).evaluate((element: HTMLButtonElement) => element.click()); expect(scene.calls).toHaveLength(count);
  await loadSaved(scene); await button(scene, 'Replace current Groove draft settings').click(); await assertFields(scene, timing()); await action(scene).click(); await assertLiteralPacket(scene);
});
for (const [mode, width] of [['main', 1280], ['variant', 640]] as const) test('[667] ' + mode + ' shows complete profile labels timing and controls at ' + width + ' pixels', async ({ page }, info) => {
  await page.setViewportSize({ width, height: 1000 }); const scene = await createScene(page, info, mode, false), name = ('Complete <img src=x> &🙂 Groove name · '.repeat(8)).slice(0, 200), value = { gridTicks: 240, grooveOffsetsTicks: Array.from({ length: 64 }, (_, index) => index % 2 ? 40 : 0), strength: 1 }; await seedSaved(scene, name, value);
  await captureSource(scene); await openLibrary(scene); await chooseSaved(scene, name); await loadSaved(scene); await assertFields(scene, value); await expect(panel(scene)).toContainText(name); await expect(panel(scene)).toContainText('Named templates are not included when sharing a project'); await expect(page.locator('img[src="x"]')).toHaveCount(0);
  for (const element of [panel(scene), panel(scene).getByLabel('Saved Groove template', { exact: true }), panel(scene).getByLabel('New Groove template name', { exact: true }), button(scene, 'Load Groove template settings'), button(scene, 'Replace saved Groove template'), button(scene, 'Delete saved Groove template')]) { const box = (await element.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width); }
  await info.attach('groove-template-' + mode + '-' + width + '-01.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
});
