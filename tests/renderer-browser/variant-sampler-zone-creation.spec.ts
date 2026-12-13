import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { activeVariantFrame, variantProjectFrame } from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import type { VariantZoneCreationEntry, VariantZoneCreationSeed } from './variant-sampler-zone-creation-harness';
type Request = Extract<common.HumanVariantRequest, { action: 'add-automation-lane' | 'add-automation-point' }>;
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_CREATION_ROOT;
if (!output) throw new Error('Explicit owned Variant zone browser root required.');
const root: string = output;
let server: ViteDevServer, url: string;
type Meta = { path: string; bytes: number; sha256: string };
type Control = { mode: 'commit' | 'throw' | 'hidden'; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; seed: VariantZoneCreationSeed; projects: Map<string, AIMuseProject>; variantIds: Map<string, string>; projectId: string; secondId: string; laneId: string; pointId: string; deviceId: string; controls: Control[]; allControls: Control[]; requests: { request: Request; status: string; error?: string }[]; pending: number; originals: Meta[]; changes: unknown[] };
function contextOf(request: Request) { return request.action === 'add-automation-lane' ? request.expectedAutomationLaneCreation : request.expectedAutomationPointCreation; }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
const profilePath = (title: string) => join(root, 'profiles', 'browser-' + hash(title).slice(0, 24) + '.json');
const scenes = new Map<string, Scene>(), declared: string[] = [], files: Meta[] = [];
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
function control(s: Scene, mode: Control['mode'] = 'commit', hold = false) {
  let enter!: () => void, release!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  const c: Control = { mode, hold, aborted: false, released: false, entered, wait, enter, release: () => { c.released = true; release(); } }; s.controls.push(c); s.allControls.push(c); return c;
}
async function until(predicate: () => boolean) { const end = Date.now() + 5000; while (!predicate()) { if (Date.now() > end) throw new Error('Controlled point bridge did not settle.'); await new Promise<void>(resolve => setTimeout(resolve, 5)); } }
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-sampler-zone-creation-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Variant point fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__variantZoneCreationHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__variantZoneCreationHarness?.get(), unexpected: window.__variantZoneCreationUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, seed: s?.seed, requests: s?.requests, controlledCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors,
    qualification: 'Actual creation forms/producers/DeviceOriginals/styles with synthetic valid comparison frames and controlled exposed Node Core creation adapter. Frames are not server opaque proof; Main/branch/snapshot/authority/history are checked separately. No actual App/Workspace/Main/IPC/MCP/native/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('variant-zone-creation-result', { path, contentType: 'application/json' });
  expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 12 || new Set(declared).size !== 12) throw new Error('Variant point declaration inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});
function entry(project: AIMuseProject, variantId: string, scoped = true): VariantZoneCreationEntry {
  const variant = project.variants[variantId], expectedProject = variantProjectFrame(project), expectedVariant = activeVariantFrame(variant)!;
  const comparison = {
    projectId: project.id, variantId,
    comparisonCapture: { version: 1 as const, projectId: project.id, projectRevision: project.revision, variantId, variantRevision: variant.revision, stateSha256: hash(JSON.stringify(project)) },
    variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(project),
    ...(scoped ? common.buildHumanVariantSamplerZonePointEditComparison(project) : {}),
  } as unknown as common.HumanVariantComparison;
  return { project, variantId, expectedProject, expectedVariant, comparison };
}
function fixture(customize?: (project: AIMuseProject, deviceId: string, laneId: string) => void) {
  const entries: VariantZoneCreationEntry[] = []; let deviceId = '', laneId = '', pointId = '';
  for (let slot = 0; slot < 2; slot++) {
    const p = createProject('song', 'Point form fixture ' + (slot + 1)), owner = p.tracks[p.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
    p.assets[asset.id] = asset; device.name = 'Scoped Sampler'; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
    device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, name: 'Low', gainDb: -6, automation: { id: 'zone_first', gain: true } }, { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, name: 'High', gainDb: 3, automation: { id: 'zone_second', gain: true } }] };
    p.devices[device.id] = device; owner.deviceIds.push(device.id);
    const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
    const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    p.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
    const globalPoint = { ...entityBase('point'), tick: 0, value: -123.456789012345, curve: 'hold' as const };
    const globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint }, pointOrder: [globalPoint.id], armed: false, visible: true };
    p.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id);
    const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
    const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: p.revision, snapshotAssetId: snapshot.id, automatic: false };
    const variant = { ...entityBase('variant'), name: 'Zone point proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: p.revision };
    p.assets[snapshot.id] = snapshot; p.checkpoints[checkpoint.id] = checkpoint; p.variants[variant.id] = variant;
    if (slot === 0 && customize) customize(p, device.id, lane.id); validateProjectIntegrity(p); entries.push(entry(p, variant.id));
    if (slot === 0) { deviceId = device.id; laneId = lane.id; pointId = point.id; }
  }
  return { seed: { entries, projectId: entries[0].project.id }, deviceId, laneId, pointId };
}
async function open(page: Page, info: TestInfo, value = fixture()): Promise<Scene> {
  const seed = structuredClone(value.seed), s: Scene = { page, seed, projects: new Map(seed.entries.map(e => [e.project.id, structuredClone(e.project)])), variantIds: new Map(seed.entries.map(e => [e.project.id, e.variantId])), projectId: seed.projectId, secondId: seed.entries[1].project.id, laneId: value.laneId, pointId: value.pointId, deviceId: value.deviceId, controls: [], allControls: [], requests: [], pending: 0, originals: [], changes: [] };
  scenes.set(info.testId, s);
  await page.exposeFunction('__variantZoneCreationBridge', async (raw: Request) => {
    const c = s.controls.shift(), record: Scene['requests'][number] = { request: structuredClone(raw), status: 'pending' }; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait; if (c?.aborted) throw new Error('Controlled teardown released delivery without applying.');
      if (c?.mode === 'throw') throw new Error('Controlled point delivery exception.');
      const request = common.HumanVariantRequestSchema.parse(raw); if (request.action !== 'add-automation-lane' && request.action !== 'add-automation-point') throw new Error('Only fixture lane and point creation allowed.');
      const project = s.projects.get(request.expectedProject.projectId); if (!project) throw new Error('Controlled project absent.');
      const variant = project.variants[s.variantIds.get(project.id)!];
      if (JSON.stringify(request.expectedProject) !== JSON.stringify(variantProjectFrame(project)) || JSON.stringify(request.expectedVariant) !== JSON.stringify(activeVariantFrame(variant))) throw new Error('Controlled observed frame changed.');
      const observed = contextOf(request), context = common.buildHumanVariantAutomationPointEditContext(project, observed.samplerZoneDevices !== undefined);
      if (!context || JSON.stringify(context) !== JSON.stringify(observed)) throw new Error('Controlled captured context changed.');
      let operations: Parameters<typeof transaction>[2];
      if (request.action === 'add-automation-lane') {
        const owner = context.tracks.find(row => row.id === request.expectedTrack.id);
        if (!owner || JSON.stringify(owner) !== JSON.stringify(request.expectedTrack) || !(common.isHumanVariantAutomationLaneCreationEligible(context, owner.id, request.target) || common.isHumanVariantSamplerZoneLaneCreationEligible(context, owner.id, request.target))) throw new Error('Controlled unused target changed.');
        const lane: AutomationLane = { ...entityBase('lane', HUMAN_ACTOR), trackId: owner.id, target: request.target, armed: false, visible: true, points: {}, pointOrder: [] };
        const device = request.target.kind === 'device' ? project.devices[request.target.deviceId] : undefined;
        operations = [{ kind: 'automation.lane.add', lane, ...(device ? { expectedDeviceRevision: device.revision } : {}) }];
      } else {
        const lane = project.automationLanes[request.expectedLane.id], capturedLane = context.lanes.find(value => value.id === request.expectedLane.id);
        if (!lane || !capturedLane || JSON.stringify(capturedLane) !== JSON.stringify(request.expectedLane) || !(common.isHumanVariantAutomationPointEditEligible(context, capturedLane) || common.isHumanVariantSamplerZonePointEditEligible(context, capturedLane))) throw new Error('Controlled captured lane changed.');
        if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined && (request.point.value < 0 || request.point.value > 1)) throw new Error('Controlled zone value out of range.');
        const device = lane.target.kind === 'device' ? project.devices[lane.target.deviceId] : undefined;
        operations = [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...entityBase('point', HUMAN_ACTOR), ...request.point }, expectedRevision: lane.revision, ...(device ? { expectedDeviceRevision: device.revision } : {}) }];
      }
      const result = applyProjectTransaction(project, transaction(project, 'Controlled creation forms Core adapter', operations), { authenticatedActor: HUMAN_ACTOR });
      validateProjectIntegrity(result.project); s.projects.set(project.id, result.project); record.status = 'Controlled Core committed';
      if (c?.mode === 'hidden') throw new Error('Controlled committed point acknowledgment withheld.');
      return { project: result.project };
    } catch (cause) { record.error = String(cause); if (record.status === 'pending') record.status = 'Controlled refusal/throw'; throw cause; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__variantZoneCreationSeed = seed; window.__variantZoneCreationUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__variantZoneCreationUnexpected.push(String(key)); throw new Error('Native/IPC outside point fixture: ' + String(key)); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-zone-point', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-sampler-zone-creation-harness.tsx"></script></body></html>');
  await page.route('**/__variant-zone-point', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-zone-point'); await page.waitForFunction(() => Boolean(window.__variantZoneCreationHarness));
  await page.evaluate(value => window.__variantZoneCreationHarness.hydrate(value), seed);
  return s;
}
const current = (s: Scene, id = s.projectId) => s.projects.get(id)!;
type Kind = 'lane' | 'point';
const form = (s: Scene, kind: Kind) => s.page.getByLabel(kind === 'lane' ? 'Variant automation lane creation proposal draft' : 'Variant automation point creation proposal draft', { exact: true });
const save = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'lane' ? 'Create variant automation lane proposal' : 'Save variant automation point proposal', exact: true });
const begin = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'lane' ? 'Begin variant automation lane creation draft' : 'Begin variant automation point creation draft', exact: true });
const reload = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'lane' ? 'Reload compared variant automation lane creation' : 'Reload compared variant automation point creation', exact: true });
const scope = (s: Scene, kind: Kind) => form(s, kind).getByLabel(kind === 'lane' ? 'Variant automation lane creation draft scope' : 'Variant automation point creation draft scope', { exact: true });
const field = (s: Scene, name: 'tick' | 'value' | 'curve' | 'tension') => form(s, 'point').getByLabel('Variant automation point creation ' + name, { exact: true });
function target(s: Scene): Extract<common.HumanVariantRequest, { action: 'add-automation-lane' }>['target'] { return { kind: 'device', deviceId: s.deviceId, parameterId: 'gain', samplerZoneId: 'zone_second' }; }
async function choose(s: Scene, kind: Kind, laneId = s.laneId) {
  if (await form(s, kind).getAttribute('open') === null) await form(s, kind).locator(':scope > summary').click();
  if (kind === 'lane') {
    const owner = current(s).automationLanes[s.laneId].trackId;
    await form(s, kind).getByRole('combobox', { name: 'Compared variant automation owner', exact: true }).selectOption(owner);
    await form(s, kind).getByRole('combobox', { name: 'Unused variant automation target', exact: true }).selectOption(JSON.stringify(target(s)));
  } else await form(s, kind).getByRole('combobox', { name: 'Compared variant automation lane', exact: true }).selectOption(laneId);
}
async function draft(s: Scene, kind: Kind, laneId = s.laneId) { await choose(s, kind, laneId); await expect(begin(s, kind)).toBeEnabled(); await begin(s, kind).click(); await expect(scope(s, kind)).toBeVisible(); }
async function change(s: Scene) { await field(s, 'tick').fill('180'); await field(s, 'value').fill('-12'); await field(s, 'curve').selectOption('bezier'); await field(s, 'tension').fill('-0.25'); }
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(() => s.page.evaluate(() => window.__variantZoneCreationHarness.get().busy)).toBe(false); }
async function publish(s: Scene, compared: boolean, id = s.projectId, scoped = true) {
  const e = entry(current(s, id), s.variantIds.get(id)!, scoped); await s.page.evaluate(({ value, compared }) => window.__variantZoneCreationHarness.publish(value, compared), { value: e, compared }); s.changes.push({ kind: 'Controlled publication', compared, entry: e });
}
async function original(s: Scene, info: TestInfo, name: string, selector: string) { const path = info.outputPath(name + '.png'); await s.page.locator(selector).screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }

check('unused zone picker excludes used scope and shared gain and reviews complete saved originals', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'lane');
  const picker = form(s, 'lane').getByRole('combobox', { name: 'Unused variant automation target', exact: true });
  const values = await picker.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(values).toContain(JSON.stringify(target(s)));
  expect(values).not.toContain(JSON.stringify(before.automationLanes[s.laneId].target));
  expect(values).not.toContain(JSON.stringify({ kind: 'device', deviceId: s.deviceId, parameterId: 'gain' }));
  await expect(scope(s, 'lane')).toContainText('zone_second'); await expect(scope(s, 'lane')).toContainText('-48 to 12 dB'); await expect(scope(s, 'lane')).toContainText('3 dB');
  await form(s, 'lane').getByText('Captured Sampler zone devices · 1', { exact: true }).click();
  await form(s, 'lane').getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click();
  await expect(form(s, 'lane').getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible();
  await expect(form(s, 'lane')).toContainText('Add points separately'); await expect(form(s, 'lane')).toContainText('empty zone lane keeps the static zone level');
  await original(s, info, 'unused-zone-creation-picker', '[aria-label="Variant automation lane creation proposal draft"] label:has(select[aria-label="Unused variant automation target"])');
  await save(s, 'lane').click(); await settled(s, 1);
  const request = s.requests[0].request; expect(request.action).toBe('add-automation-lane'); expect(contextOf(request).samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  const ids = Object.keys(current(s).automationLanes).filter(id => !before.automationLanes[id]); expect(ids).toHaveLength(1);
  expect(current(s).automationLanes[ids[0]]).toMatchObject({ target: target(s), points: {}, pointOrder: [], armed: false, visible: true, revision: 0, createdBy: HUMAN_ACTOR.id });
  expect(current(s).devices).toEqual(before.devices); expect(current(s).assets).toEqual(before.assets);
});
check('new point uses native static seed and writes normalized value with explicit curve and tension', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'point'); await expect(field(s, 'tick')).toBeFocused(); await expect(field(s, 'value')).toHaveValue('-6');
  await expect(scope(s, 'point')).toContainText('-48 to 12 dB'); await expect(scope(s, 'point')).toContainText('zone_first'); await expect(form(s, 'point')).toContainText('Before the first point');
  await change(s); await original(s, info, 'new-zone-point-native-level', '[aria-label="Variant automation point creation proposal draft"] label:has(input[aria-label="Variant automation point creation value"])');
  await save(s, 'point').click(); await settled(s, 1); const request = s.requests[0].request;
  expect(request.action).toBe('add-automation-point'); if (request.action !== 'add-automation-point') throw new Error('Point request expected.');
  expect(request.point).toEqual({ tick: 180, value: 0.6, curve: 'bezier', tension: -0.25 }); expect(Object.keys(request.point).sort()).toEqual(['curve', 'tension', 'tick', 'value']);
  expect(request.expectedAutomationPointCreation.samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  const lane = current(s).automationLanes[s.laneId], ids = lane.pointOrder.filter(id => !before.automationLanes[s.laneId].points[id]); expect(ids).toHaveLength(1);
  expect(lane.points[ids[0]]).toMatchObject({ ...request.point, revision: 0, createdBy: HUMAN_ACTOR.id }); expect(lane.points[s.pointId]).toEqual(before.automationLanes[s.laneId].points[s.pointId]);
  expect(current(s).devices).toEqual(before.devices);
});
check('new empty lane needs explicit fresh comparison before its first point can be drafted', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'lane'); await save(s, 'lane').click(); await settled(s, 1);
  const id = Object.keys(current(s).automationLanes).find(key => !before.automationLanes[key])!; expect(current(s).automationLanes[id].pointOrder).toEqual([]);
  await form(s, 'point').locator(':scope > summary').click();
  await expect(form(s, 'point').getByRole('combobox').locator('option[value="' + id + '"]')).toHaveCount(0); await expect(begin(s, 'point')).toBeDisabled(); expect(s.requests).toHaveLength(1);
  await publish(s, true); await draft(s, 'point', id); await expect(field(s, 'value')).toHaveValue('3');
  await save(s, 'point').click(); await settled(s, 2); const lane = current(s).automationLanes[id]; expect(lane.pointOrder).toHaveLength(1); expect(lane.points[lane.pointOrder[0]]).toMatchObject({ tick: 0, value: 0.85, curve: 'linear' });
  expect(current(s).devices).toEqual(before.devices); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
});
check('invalid native text remains visible and survives Reload without a proposal or silent clamping', async ({ page }, info) => {
  const s = await open(page, info); await draft(s, 'point');
  for (const value of ['-49', '13', 'NaN', '1e2', ' ']) {
    await field(s, 'value').fill(value); await expect(field(s, 'value')).toHaveValue(value); await expect(save(s, 'point')).toBeDisabled(); await expect(form(s, 'point').getByLabel('Automation point creation field validation', { exact: true })).toBeVisible();
  }
  await field(s, 'value').fill('-49.000'); const next = structuredClone(current(s)); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Refreshed original'; s.projects.set(s.projectId, next); await publish(s, true);
  await reload(s, 'point').click(); await expect(field(s, 'value')).toHaveValue('-49.000'); await expect(scope(s, 'point')).toContainText('Refreshed original'); await expect(save(s, 'point')).toBeDisabled(); expect(s.requests).toHaveLength(0);
});
check('missing full capture and unavailable Sampler targets cannot start scoped creation', async ({ page }, info) => {
  const s = await open(page, info); await publish(s, true, s.projectId, false);
  await form(s, 'lane').locator(':scope > summary').click(); await form(s, 'lane').getByRole('combobox', { name: 'Compared variant automation owner', exact: true }).selectOption(current(s).automationLanes[s.laneId].trackId);
  const legacyChoices = await form(s, 'lane').getByRole('combobox', { name: 'Unused variant automation target', exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)); expect(legacyChoices).not.toContain(JSON.stringify(target(s)));
  await choose(s, 'point'); await expect(begin(s, 'point')).toBeDisabled();
  const next = structuredClone(current(s)); next.devices[s.deviceId].degraded = true; s.projects.set(s.projectId, next); await publish(s, true);
  await expect(begin(s, 'point')).toBeDisabled();
  const choices = await form(s, 'lane').getByRole('combobox', { name: 'Unused variant automation target', exact: true }).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(choices).not.toContain(JSON.stringify(target(s))); expect(s.requests).toHaveLength(0);
});
check('reordered stable zones require Reload and keep entered point choices bound to the same identity', async ({ page }, info) => {
  const s = await open(page, info); await draft(s, 'lane'); await draft(s, 'point'); await change(s);
  const next = structuredClone(current(s)); next.devices[s.deviceId].sampler!.keyZones!.reverse(); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Moved High'; s.projects.set(s.projectId, next); await publish(s, true);
  await save(s, 'point').click(); await expect(form(s, 'point').getByLabel('Automation point creation draft feedback', { exact: true })).toContainText('Reload'); expect(s.requests).toHaveLength(0);
  await save(s, 'lane').click(); await expect(form(s, 'lane').getByLabel('Automation lane creation draft feedback', { exact: true })).toContainText('Reload'); expect(s.requests).toHaveLength(0);
  await reload(s, 'point').click(); await expect(field(s, 'value')).toHaveValue('-12'); await expect(field(s, 'curve')).toHaveValue('bezier'); await expect(field(s, 'tension')).toHaveValue('-0.25'); await expect(scope(s, 'point')).toContainText('zone_first');
  await reload(s, 'lane').click(); await expect(scope(s, 'lane')).toContainText('Moved High'); await expect(scope(s, 'lane')).toContainText('zone_second');
  await save(s, 'lane').click(); await settled(s, 1); expect(s.requests[0].request.action).toBe('add-automation-lane');
});

check('a fresh duplicate-target publication invalidates the old lane draft without automatic creation', async ({ page }, info) => {
  const s = await open(page, info); await draft(s, 'lane'); const before = structuredClone(current(s)), owner = before.automationLanes[s.laneId].trackId;
  const lane: AutomationLane = { ...entityBase('lane', HUMAN_ACTOR), trackId: owner, target: target(s), points: {}, pointOrder: [], armed: false, visible: true };
  const changed = applyProjectTransaction(before, transaction(before, 'Controlled external duplicate target', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: before.devices[s.deviceId].revision }]), { authenticatedActor: HUMAN_ACTOR }).project;
  s.projects.set(s.projectId, changed); await publish(s, true); await expect(save(s, 'lane')).toBeDisabled(); await expect(reload(s, 'lane')).toBeDisabled();
  await expect(form(s, 'lane').getByLabel('Captured automation lane creation availability', { exact: true })).toBeVisible(); expect(s.requests).toHaveLength(0);
  await form(s, 'lane').getByRole('button', { name: 'Cancel variant automation lane creation draft', exact: true }).click(); expect(Object.values(current(s).automationLanes).filter(value => value.target.kind === 'device' && value.target.samplerZoneId === 'zone_second')).toHaveLength(1);
});
check('held lane creation blocks both forms and observed remount without allocating a duplicate identity', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'lane'); await draft(s, 'point'); const c = control(s, 'commit', true);
  await save(s, 'lane').click(); await c.entered; await expect(save(s, 'point')).toBeDisabled(); await expect(field(s, 'value')).toBeDisabled(); await expect(reload(s, 'point')).toBeDisabled();
  await save(s, 'lane').evaluate(button => (button as HTMLButtonElement).click()); expect(s.requests).toHaveLength(1);
  await page.evaluate(() => window.__variantZoneCreationHarness.mount(false)); await expect(form(s, 'lane')).toHaveCount(0); await expect(form(s, 'point')).toHaveCount(0);
  await page.evaluate(() => window.__variantZoneCreationHarness.mount(true)); await expect(form(s, 'lane')).toHaveCount(1); await expect(form(s, 'point')).toHaveCount(1);
  await form(s, 'lane').locator(':scope > summary').click(); await form(s, 'point').locator(':scope > summary').click(); await expect(begin(s, 'lane')).toBeDisabled(); await expect(begin(s, 'point')).toBeDisabled();
  c.release(); await settled(s, 1); expect(Object.keys(current(s).automationLanes).filter(id => !before.automationLanes[id])).toHaveLength(1); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
});
check('held point creation blocks lane creation and duplicate point submission across the shared parent', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'lane'); await draft(s, 'point'); await change(s); const c = control(s, 'commit', true);
  await save(s, 'point').click(); await c.entered; await expect(save(s, 'lane')).toBeDisabled(); await expect(reload(s, 'lane')).toBeDisabled();
  await form(s, 'lane').getByRole('button', { name: 'Cancel variant automation lane creation draft', exact: true }).evaluate(button => (button as HTMLButtonElement).click());
  await save(s, 'point').evaluate(button => (button as HTMLButtonElement).click()); expect(s.requests).toHaveLength(1);
  c.release(); await settled(s, 1); expect(current(s).automationLanes[s.laneId].pointOrder).toHaveLength(before.automationLanes[s.laneId].pointOrder.length + 1);
  expect(Object.keys(current(s).automationLanes)).toEqual(Object.keys(before.automationLanes)); expect(current(s).devices).toEqual(before.devices);
});
check('throws and hidden acknowledgments retire submissions and old-view retries cannot duplicate committed identities', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'lane'); control(s, 'throw'); await save(s, 'lane').click(); await settled(s, 1);
  await expect(scope(s, 'lane')).toHaveCount(0); await expect(form(s, 'lane').getByLabel('Automation lane creation draft feedback', { exact: true })).toContainText('not confirmed'); expect(current(s)).toEqual(before);
  await draft(s, 'lane'); control(s, 'hidden'); await save(s, 'lane').click(); await settled(s, 2); expect(Object.keys(current(s).automationLanes).filter(id => !before.automationLanes[id])).toHaveLength(1);
  await expect(scope(s, 'lane')).toHaveCount(0); expect(s.requests).toHaveLength(2); await draft(s, 'lane'); await save(s, 'lane').click(); await settled(s, 3);
  expect(s.requests[2].status).toBe('Controlled refusal/throw'); expect(Object.keys(current(s).automationLanes).filter(id => !before.automationLanes[id])).toHaveLength(1);
  await publish(s, true); await draft(s, 'point'); await change(s); control(s, 'hidden'); await save(s, 'point').click(); await settled(s, 4);
  const afterPoint = structuredClone(current(s).automationLanes[s.laneId]); await draft(s, 'point'); await save(s, 'point').click(); await settled(s, 5);
  expect(s.requests[4].status).toBe('Controlled refusal/throw'); expect(current(s).automationLanes[s.laneId]).toEqual(afterPoint); expect(afterPoint.pointOrder).toHaveLength(2);
});
check('project switch keeps a late created identity confined to the original project entry', async ({ page }, info) => {
  const s = await open(page, info), original = structuredClone(current(s)), second = structuredClone(current(s, s.secondId)); await draft(s, 'lane'); const c = control(s, 'commit', true);
  await save(s, 'lane').click(); await c.entered; await page.evaluate(id => window.__variantZoneCreationHarness.select(id), s.secondId);
  await expect.poll(() => page.evaluate(() => window.__variantZoneCreationHarness.get().projectId)).toBe(s.secondId); c.release(); await settled(s, 1);
  expect(current(s, s.secondId)).toEqual(second); expect(Object.keys(current(s).automationLanes).filter(id => !original.automationLanes[id])).toHaveLength(1);
  const ui = await page.evaluate(() => window.__variantZoneCreationHarness.get()); expect(ui.projectId).toBe(s.secondId); expect(ui.entries.find(value => value.project.id === s.secondId)!.project).toEqual(second);
  expect(Object.keys(ui.entries.find(value => value.project.id === s.projectId)!.project.automationLanes).filter(id => !original.automationLanes[id])).toHaveLength(1);
});
check('compact native creation binding and long saved names remain readable and inert', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 });
  const s = await open(page, info, fixture((project, deviceId) => { project.devices[deviceId].sampler!.keyZones![0].name = '<img src=x onerror=alert(1)> ' + 'Long zone '.repeat(5); }));
  await draft(s, 'point'); await expect(field(s, 'value')).toHaveValue('-6'); await expect(scope(s, 'point')).toContainText('<img src=x onerror=alert(1)>');
  const binding = scope(s, 'point').locator('div').filter({ has: page.locator('dt').filter({ hasText: /^Zone binding$/ }) });
  await expect(binding).toContainText('zone_first'); await expect(binding.locator('img,script')).toHaveCount(0);
  await original(s, info, 'compact-new-zone-point-binding', '[aria-label="Variant automation point creation draft scope"] > div:has(dt:text-is("Zone binding"))');
  await form(s, 'point').getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await form(s, 'point').getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click();
  await expect(form(s, 'point').getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); expect(s.requests).toHaveLength(0);
});
