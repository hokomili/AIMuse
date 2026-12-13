import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, validateProjectIntegrity, validateTransaction, type AIMuseProject, type AutomationLane, type MediaAsset, type ProjectOperation, type ProjectTransaction, type ReducerResult } from '@aimuse/core';
import { entity, makeBuiltinDevice, transaction, type UiEditOptions } from '../../src/renderer/editor-helpers';
import type { ZoneGainSeed, ZoneGainState } from './sampler-zone-gain-harness';

const run = process.env.AIMUSE_SAMPLER_ZONE_GAIN_EDITOR_ROOT;
if (!run) throw new Error('Explicit owned zone-gain editor run root required.');
const root: string = run;
let server: ViteDevServer, editorUrl: string;
type Meta = { path: string; bytes: number; sha256: string };
type Mode = 'commit' | 'false' | 'throw' | 'hidden-false';
type Control = { mode: Mode; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; initial: ZoneGainSeed; projects: Map<string, AIMuseProject>; sourceId: string; peerId: string; secondId: string; secondSourceId: string; controls: Control[]; allControls: Control[]; requests: { edit: ProjectTransaction; options?: UiEditOptions; mode: Mode; status: string; error?: string }[]; pending: number; changes: unknown[]; originals: Meta[]; last?: ReducerResult };
const scenes = new Map<string, Scene>(), files: Meta[] = [], declared: string[] = [];
const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
const profilePath = (title: string) => join(root, 'profiles', hash(title).slice(0, 24) + '.json');
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
function control(s: Scene, mode: Mode = 'commit', hold = false): Control {
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  const c: Control = { mode, hold, aborted: false, released: false, enter, entered, wait, release: () => { c.released = true; release(); } };
  s.controls.push(c); s.allControls.push(c); return c;
}
async function until(predicate: () => boolean) {
  const end = Date.now() + 5000;
  while (!predicate()) { if (Date.now() > end) throw new Error('Controlled zone delivery did not settle.'); await new Promise<void>(resolve => setTimeout(resolve, 5)); }
}
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/sampler-zone-gain-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Zone-gain fixture did not bind.');
  editorUrl = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__zoneGainHarness?.get()).catch(error => ({ unavailable: String(error) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__zoneGainHarness?.get(), transportKeys: window.__zoneGainKeys, unexpected: window.__zoneGainUnexpected, waveformRequests: window.__zoneGainWaveforms, generatedIds: window.__zoneGainIds })).catch(error => ({ unavailable: String(error) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, initial: s?.initial, requests: s?.requests, actualCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors, qualification: 'Actual DeviceCard/SamplerKeyZones/AutomationEditor/shared hooks/styles plus controlled exposed Node Core validation/reduction/history; base waveform returns a controlled unavailable Promise without opening a source. No actual Main/Workspace/IPC/MCP/native/device/audio/formal acceptance. Held deliveries not explicitly released by the case are released false only for fixture teardown; this is not product cancellation.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('zone-gain-input-and-result', { path, contentType: 'application/json' }); expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 21 || new Set(declared).size !== declared.length) throw new Error('Zone-gain declaration inventory mismatch.');
  const manifestName = info.workerIndex === 0 ? 'zone-gain-case-subjects.json' : 'zone-gain-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, manifestName), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files, qualification: '21 bounded browser declarations (18 prior +3 new label subjects); per-run selection is explicit; exact explicit observer paths, no old suite or evidence-root scan.' }, null, 2) + '\n', { flag: 'wx' });
});
function fixture(opted = false): ZoneGainSeed & { peerId: string; secondSourceId: string } {
  const projects: AIMuseProject[] = []; const ids: string[] = [], peers: string[] = [];
  for (let slot = 0; slot < 2; slot++) {
    const p = createProject('song', 'Zone authoring ' + (slot + 1)), track = p.tracks[p.trackOrder[0]], device = makeBuiltinDevice(track.id, 'sampler'), peer = makeBuiltinDevice(track.id, 'utility');
    const asset: MediaAsset = { ...entity('asset'), kind: 'audio', name: 'Metadata only.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 300, storage: 'linked', externalPath: '/controlled/never-opened.wav', durationSamples: 128, sampleRate: 8000, channels: 1 };
    device.name = 'Zone Sampler'; device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
      { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, name: 'Low', reverse: true, sourceStartSample: 4, sourceDurationSamples: 64, envelope: { attackSeconds: 0.01, releaseSeconds: 0.1 }, ...(opted ? { automation: { id: 'zone_first', gain: true as const } } : {}) },
      { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, name: 'High', gainDb: 3, ...(opted ? { automation: { id: 'zone_second', gain: true as const } } : {}) },
    ] };
    p.assets[asset.id] = asset; p.devices[device.id] = device; p.devices[peer.id] = peer; track.deviceIds.push(device.id, peer.id);
    validateProjectIntegrity(p); projects.push(p); ids.push(device.id); peers.push(peer.id);
  }
  return { projects, projectId: projects[0].id, deviceId: ids[0], peerId: peers[0], secondSourceId: ids[1] };
}
async function open(page: Page, info: TestInfo, input = fixture()): Promise<Scene> {
  const initial: ZoneGainSeed = { projects: structuredClone(input.projects), projectId: input.projectId, deviceId: input.deviceId };
  const s: Scene = { page, initial, projects: new Map(input.projects.map(p => [p.id, structuredClone(p)])), sourceId: input.deviceId, peerId: input.peerId, secondId: input.projects[1].id, secondSourceId: input.secondSourceId, controls: [], allControls: [], requests: [], pending: 0, changes: [], originals: [] };
  scenes.set(info.testId, s);
  await page.exposeFunction('__zoneGainBridge', async ({ edit, options }: { edit: ProjectTransaction; options?: UiEditOptions }) => {
    const c = s.controls.shift(), mode = c?.mode ?? 'commit';
    const record = { edit: structuredClone(edit), options: structuredClone(options), mode, status: 'pending' } as Scene['requests'][number]; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait;
      if (c?.aborted) { record.status = 'Fixture teardown false'; return { accepted: false }; }
      if (options?.preserveRevisions !== true) throw new Error('Actual editor wrapper lost preserved revisions.');
      if (mode === 'throw') throw new Error('Controlled zone delivery exception.');
      const current = s.projects.get(edit.projectId); if (!current) throw new Error('Controlled project is closed.');
      if (mode === 'false') { record.status = 'Not confirmed without Core execution'; return { accepted: false, project: current }; }
      try {
        const result = applyProjectTransaction(current, validateTransaction(edit), { authenticatedActor: HUMAN_ACTOR }); validateProjectIntegrity(result.project); s.projects.set(edit.projectId, result.project); s.last = result;
        record.status = mode === 'hidden-false' ? 'Core committed; acknowledgment/snapshot withheld' : 'Core committed';
        return mode === 'hidden-false' ? { accepted: false } : { accepted: true, project: result.project };
      } catch (error) {
        record.status = 'Core refused'; record.error = error instanceof Error ? error.message : String(error); return { accepted: false, project: s.projects.get(edit.projectId) };
      }
    } catch (error) { record.status = 'Delivery threw'; record.error = String(error); throw error; }
    finally { s.pending--; }
  });
  await page.addInitScript(value => {
    window.__zoneGainSeed = value; window.__zoneGainKeys = 0; window.__zoneGainUnexpected = []; window.__zoneGainWaveforms = []; window.__zoneGainIds = 0;
    const uuid = crypto.randomUUID.bind(crypto); crypto.randomUUID = () => { window.__zoneGainIds++; return uuid(); };
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_target, key) => key === 'audioWaveform' ? (projectId: string, assetId: string) => { window.__zoneGainWaveforms.push({ projectId, assetId }); return Promise.reject(new Error('Controlled metadata fixture: waveform unavailable; no WAV was opened.')); } : () => { window.__zoneGainUnexpected.push(String(key)); throw new Error('Native/IPC outside this headless fixture: ' + String(key)); } }) });
  }, initial);
  const html = await server.transformIndexHtml('/__zone-gain-fixture', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/sampler-zone-gain-harness.tsx"></script></body></html>');
  await page.route('**/__zone-gain-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(editorUrl + '/__zone-gain-fixture'); await page.waitForFunction(() => Boolean(window.__zoneGainHarness));
  const shapes = () => page.evaluate(() => window.__zoneGainHarness.get().projects.map(p => ({ id: p.id, devices: JSON.stringify(p.devices, (_key, value) => value === undefined ? { unset: true } : value) })));
  const before = await shapes(), expected = initial.projects.map(p => ({ id: p.id, devices: JSON.stringify(p.devices, (_key, value) => value === undefined ? { unset: true } : value) }));
  // addInitScript arguments use a JSON initializer; hydrate the exact structured
  // Node fixture before any review so later evaluate/bridge publications do not
  // introduce own-undefined fields as an unrelated source change.
  await page.evaluate(values => { for (const p of values) window.__zoneGainHarness.publish(p); }, initial.projects);
  await expect.poll(shapes).toEqual(expected);
  const after = await shapes();
  s.changes.push({ kind: 'Fixture initial structured-clone alignment before any review, not a product edit or read.', before: before.map(p => ({ id: p.id, sha256: hash(p.devices) })), expected: expected.map(p => ({ id: p.id, sha256: hash(p.devices) })), after: after.map(p => ({ id: p.id, sha256: hash(p.devices) })), exactDeviceShapeAfterHydration: true });
  await expect(page.locator('.device-card')).toHaveCount(1); await expect(page.locator('.automation-editor')).toHaveCount(1); await expect.poll(() => page.evaluate(() => window.__zoneGainUnexpected)).toEqual([]);
  return s;
}

const view = (s: Scene): Promise<ZoneGainState> => s.page.evaluate(() => window.__zoneGainHarness.get());
const current = (s: Scene, id = s.initial.projectId) => { const p = s.projects.get(id); if (!p) throw new Error('Missing controlled project.'); return p; };
const source = (s: Scene) => current(s).devices[s.sourceId];
const zones = (s: Scene) => source(s).sampler!.keyZones!;
const toggle = (s: Scene, enabled = false, index = 1) => s.page.getByRole('button', { name: (enabled ? 'Disable ' : 'Enable ') + source(s).name + ' zone ' + index + ' level automation', exact: true });
const nativeValue = (s: Scene) => s.page.getByRole('spinbutton', { name: 'Automation point value', exact: true });
const picker = (s: Scene) => s.page.getByRole('combobox', { name: 'Add device automation', exact: true });
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(async () => (await view(s)).applyCalls).toBe(count); }
async function push(s: Scene, value = current(s)) { await s.page.evaluate(p => window.__zoneGainHarness.publish(p), value); await expect.poll(async () => (await view(s)).projects.find(p => p.id === value.id)?.revision).toBe(value.revision); }
function commit(s: Scene, operations: ProjectOperation[], id = s.initial.projectId) { const p = current(s, id), next = applyProjectTransaction(p, transaction(p, 'Controlled independent edit', operations)).project; s.projects.set(id, next); s.changes.push({ kind: 'Actual Node Core peer edit', operations, project: next }); return next; }
function lane(s: Scene, scope?: string, empty = false, bypassed = false): AutomationLane {
  const point = { ...entity('point'), tick: 0, value: 0.7, curve: 'linear' as const };
  return { ...entity('lane'), trackId: source(s).trackId, target: { kind: 'device', deviceId: s.sourceId, parameterId: 'gain', ...(scope === undefined ? {} : { samplerZoneId: scope }) }, points: empty ? {} : { [point.id]: point }, pointOrder: empty ? [] : [point.id], armed: false, visible: true, ...(bypassed ? { bypassed: true } : {}) };
}
async function addZoneLane(s: Scene, index = 1) {
  const options = await picker(s).locator('option').evaluateAll(nodes => nodes.map(node => ({ value: (node as HTMLOptionElement).value, label: node.textContent ?? '' })));
  const option = options.find(o => o.label.includes('· Zone ' + index + ' ·')); if (!option) throw new Error('Expected available zone option.');
  const before = s.requests.length, existing = Object.values(current(s).automationLanes).some(l => l.target.kind === 'device' && l.target.samplerZoneId === zones(s)[index - 1].automation!.id);
  await picker(s).selectOption(option.value); if (!existing) { await settled(s, before + 1); await expect(nativeValue(s)).toBeVisible(); }
  return Object.values(current(s).automationLanes).find(l => l.target.kind === 'device' && l.target.samplerZoneId === zones(s)[index - 1].automation!.id)!;
}
async function original(s: Scene, info: TestInfo, name: string, selector: string) {
  const path = info.outputPath(name + '.png'); await s.page.locator(selector).screenshot({ path, animations: 'disabled' });
  const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' });
}
async function history(s: Scene, result: ReducerResult) {
  const accepted = current(s), undone = applyHistoryPatches(accepted, result.inversePatches, HUMAN_ACTOR, 'Undo accepted authoring', 'undo', result.patches);
  s.projects.set(undone.id, undone); await push(s);
  const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo accepted authoring', 'redo', result.inversePatches);
  s.projects.set(redone.id, redone); await push(s); s.changes.push({ kind: 'Actual ordinary inverse/forward history', accepted, undone, redone }); return { undone, redone };
}

check('mount focus and ordinary inspection allocate no identity or edit', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 1000 }); const s = await open(page, info);
  await toggle(s).focus(); await page.keyboard.press('Tab'); expect(s.requests).toHaveLength(0);
  expect(await page.evaluate(() => window.__zoneGainIds)).toBe(0); expect(zones(s).every(z => z.automation === undefined)).toBe(true);
  expect(await picker(s).locator('option').allTextContents()).not.toEqual(expect.arrayContaining([expect.stringContaining('· Zone ')]));
  await original(s, info, 'zone-opt-in-desktop', '.sampler-key-zone:first-of-type [aria-label="Zone Sampler zone 1 level automation"]');
  expect(await page.evaluate(() => window.__zoneGainWaveforms.length)).toBe(1);
});
check('enable changes only explicit metadata and accepted history restores the same ID', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await toggle(s).click(); await settled(s, 1); await expect(toggle(s, true)).toBeEnabled();
  const id = zones(s)[0].automation!.id; expect(id).toMatch(/^sampler-zone_/); expect(zones(s)[0].automation).toEqual({ id, gain: true });
  const expected = structuredClone(before.devices[s.sourceId].sampler!); expected.keyZones![0].automation = { id, gain: true };
  expect(source(s).sampler).toEqual(expected); expect(current(s).automationLanes).toEqual(before.automationLanes);
  const op = s.requests[0].edit.operations[0]; expect(op).toMatchObject({ kind: 'device.update', expectedRevision: before.devices[s.sourceId].revision, expectedDeviceCreatedAt: before.devices[s.sourceId].createdAt });
  expect(s.requests[0].options).toEqual({ preserveRevisions: true }); expect(await page.evaluate(() => window.__zoneGainIds)).toBe(3);
  const h = await history(s, s.last!); expect(h.undone.devices[s.sourceId].sampler).toEqual(before.devices[s.sourceId].sampler); expect(h.redone.devices[s.sourceId].sampler!.keyZones![0].automation!.id).toBe(id); expect(s.requests).toHaveLength(1);
});
check('disable without lanes preserves all static values and deliberate reenable gets a fresh ID', async ({ page }, info) => {
  const s = await open(page, info, fixture(true)), before = structuredClone(source(s).sampler!); await toggle(s, true).click(); await settled(s, 1);
  const expected = structuredClone(before); delete expected.keyZones![0].automation; expect(source(s).sampler).toEqual(expected);
  await toggle(s).click(); await settled(s, 2); expect(zones(s)[0].automation!.id).not.toBe(before.keyZones![0].automation!.id);
  expect(zones(s)[1]).toEqual(before.keyZones![1]);
});
check('empty and bypassed scoped lanes block disabling until all references are removed', async ({ page }, info) => {
  const s = await open(page, info, fixture(true)), empty = lane(s, 'zone_first', true), bypassed = lane(s, 'zone_first', false, true), global = lane(s);
  await push(s, commit(s, [empty, bypassed, global].map(l => ({ kind: 'automation.lane.add', lane: l }))));
  await expect(toggle(s, true)).toBeDisabled(); await expect(page.getByText(/including empty or bypassed lanes/)).toBeVisible();
  await push(s, commit(s, [{ kind: 'automation.lane.delete', laneId: empty.id, expectedRevision: current(s).automationLanes[empty.id].revision }]));
  await expect(toggle(s, true)).toBeDisabled();
  await push(s, commit(s, [{ kind: 'automation.lane.delete', laneId: bypassed.id, expectedRevision: current(s).automationLanes[bypassed.id].revision }]));
  await expect(toggle(s, true)).toBeEnabled(); await toggle(s, true).click(); await settled(s, 1);
  expect(current(s).automationLanes[global.id]).toBeDefined(); expect(zones(s)[0].automation).toBeUndefined();
});
check('keyboard repeats composition and pointer double activation cannot duplicate an enable', async ({ page }, info) => {
  const s = await open(page, info); await toggle(s).focus();
  for (const init of [{ key: 'Enter', repeat: true }, { key: ' ', isComposing: true }]) await toggle(s).dispatchEvent('keydown', { ...init, bubbles: true, cancelable: true });
  expect(s.requests).toHaveLength(0); expect(await page.evaluate(() => window.__zoneGainIds)).toBe(0);
  const c = control(s, 'commit', true); await page.keyboard.press(' '); await c.entered; expect(s.requests).toHaveLength(1);
  await page.evaluate(() => { const button = document.querySelector('[aria-label="Enable Zone Sampler zone 1 level automation"]'); button?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); });
  c.release(); await settled(s, 1); await expect(toggle(s, true)).toBeEnabled();
  await toggle(s, true).dispatchEvent('click', { detail: 2 }); expect(s.requests).toHaveLength(1); expect(await page.evaluate(() => window.__zoneGainKeys)).toBe(0);
});
check('captured pointer source revision is refused without resnapshotting the zone', async ({ page }, info) => {
  const s = await open(page, info); await toggle(s).dispatchEvent('pointerdown', { button: 0 });
  await push(s, commit(s, [{ kind: 'device.parameter.set', deviceId: s.sourceId, parameterId: 'gain', value: -2 }]));
  await toggle(s).dispatchEvent('click', { detail: 1 }); await settled(s, 1);
  expect(s.requests[0].status).toBe('Core refused'); expect(zones(s)[0].automation).toBeUndefined(); expect(source(s).parameters.gain.value).toBe(-2);
  await expect(page.getByText(/Sampler key zone edit was not confirmed/)).toBeVisible();
});
check('a hidden new empty lane defeats a queued disable atomically', async ({ page }, info) => {
  const s = await open(page, info, fixture(true)), c = control(s, 'commit', true), before = structuredClone(source(s).sampler!);
  await toggle(s, true).click(); await c.entered; const retained = lane(s, 'zone_first', true);
  commit(s, [{ kind: 'automation.lane.add', lane: retained }]); c.release(); await settled(s, 1);
  expect(s.requests[0].status).toBe('Core refused'); expect(source(s).sampler).toEqual(before); expect(current(s).automationLanes[retained.id]).toBeDefined(); await expect(toggle(s, true)).toBeDisabled();
});
check('queued enable refuses a replacement device creation identity', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await toggle(s).click(); await c.entered;
  const p = structuredClone(current(s)); p.devices[s.sourceId].createdAt = '2000-01-01T00:00:00.000Z'; validateProjectIntegrity(p); s.projects.set(p.id, p); s.changes.push({ kind: 'Controlled replacement device birth', project: p });
  c.release(); await settled(s, 1); expect(s.requests[0].status).toBe('Core refused'); expect(zones(s)[0].automation).toBeUndefined();
});
check('shared pending exclusion survives an editor remount and releases normally', async ({ page }, info) => {
  const s = await open(page, info); await page.evaluate(() => window.__zoneGainHarness.holdExternal()); await expect(toggle(s)).toBeDisabled();
  await page.evaluate(() => window.__zoneGainHarness.mount(false)); await expect(page.locator('.device-card')).toHaveCount(0); await page.evaluate(() => window.__zoneGainHarness.mount(true)); await expect(toggle(s)).toBeDisabled(); expect(s.requests).toHaveLength(0);
  await page.evaluate(() => window.__zoneGainHarness.releaseExternal()); await expect(toggle(s)).toBeEnabled(); await toggle(s).click(); await settled(s, 1);
});
check('one queued enable remains owned across remount without replay', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await toggle(s).click(); await c.entered;
  await page.evaluate(() => window.__zoneGainHarness.mount(false)); await expect(page.locator('.device-card')).toHaveCount(0); await page.evaluate(() => window.__zoneGainHarness.mount(true)); await expect(toggle(s)).toBeDisabled();
  c.release(); await settled(s, 1); await expect(toggle(s, true)).toBeEnabled(); expect(s.requests).toHaveLength(1);
});
check('late original acknowledgment does not edit a newly selected project', async ({ page }, info) => {
  const s = await open(page, info), other = structuredClone(current(s, s.secondId)), c = control(s, 'commit', true); await toggle(s).click(); await c.entered;
  await page.evaluate(({ id, sourceId }) => window.__zoneGainHarness.select(id, sourceId), { id: s.secondId, sourceId: s.secondSourceId }); c.release(); await settled(s, 1);
  expect(current(s, s.secondId)).toEqual(other); const state = await view(s); expect(state.projectId).toBe(s.secondId); expect(state.projects.find(p => p.id === s.secondId)).toEqual(other);
  expect(state.projects.find(p => p.id === s.initial.projectId)!.devices[s.sourceId].sampler!.keyZones![0].automation).toBeDefined();
});
check('false delivery stays unconfirmed and never retries itself', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); control(s, 'false'); await toggle(s).click(); await settled(s, 1);
  expect(current(s)).toEqual(before); await expect(page.getByText(/Sampler key zone edit was not confirmed/)).toBeVisible(); expect(s.requests).toHaveLength(1);
});
check('throwing delivery stays unconfirmed with no automatic second request', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); control(s, 'throw'); await toggle(s).click(); await settled(s, 1);
  expect(current(s)).toEqual(before); await expect(page.getByText(/Sampler key zone edit was not confirmed/)).toBeVisible(); expect(s.requests).toHaveLength(1);
});
check('committed unknown delivery preserves first identity and stale retry cannot overwrite it', async ({ page }, info) => {
  const s = await open(page, info); control(s, 'hidden-false'); await toggle(s).click(); await settled(s, 1);
  const acceptedId = zones(s)[0].automation!.id; await expect(page.getByText(/Sampler key zone edit was not confirmed/)).toBeVisible();
  await toggle(s).click(); await settled(s, 2); expect(s.requests[1].status).toBe('Core refused'); expect(zones(s)[0].automation!.id).toBe(acceptedId); await expect(toggle(s, true)).toBeEnabled();
});
check('dock creates distinct global and zone lanes and selecting an existing zone adds no edit', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 1000 }); const s = await open(page, info, fixture(true));
  const first = await addZoneLane(s); await settled(s, 1); expect(first.target).toMatchObject({ samplerZoneId: 'zone_first' }); expect(first.points[first.pointOrder[0]].value).toBe(0.7);
  await addZoneLane(s); expect(s.requests).toHaveLength(1);
  const options = await picker(s).locator('option').evaluateAll(nodes => nodes.map(n => ({ value: (n as HTMLOptionElement).value, text: n.textContent ?? '' })));
  const global = options.find(o => o.text.startsWith('Zone Sampler 1 ·') && !o.text.includes('· Zone ') && o.text.endsWith('Gain'))!; expect(global).toBeDefined();
  await picker(s).selectOption(global.value); await settled(s, 2); await addZoneLane(s, 2); await settled(s, 3);
  const actual = Object.values(current(s).automationLanes); expect(actual).toHaveLength(3); expect(actual.filter(l => l.target.kind === 'device' && l.target.samplerZoneId === undefined)).toHaveLength(1);
  expect(new Set(options.filter(o => o.value).map(o => o.value)).size).toBe(options.filter(o => o.value).length);
  await original(s, info, 'zone-dock-desktop', '.zone-gain-dock');
});
check('dock edits exact native dB and curves with ordinary point history at narrow width', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 }); const s = await open(page, info, fixture(true)), created = await addZoneLane(s); await settled(s, 1);
  await expect(nativeValue(s)).toHaveAttribute('min', '-48'); await expect(nativeValue(s)).toHaveAttribute('max', '12'); await expect(nativeValue(s)).toHaveValue('-6');
  await nativeValue(s).fill('-12.3'); await nativeValue(s).press('Enter'); await settled(s, 2);
  const updated = current(s).automationLanes[created.id]; expect(updated.points[created.pointOrder[0]].value).toBeCloseTo(0.595, 14);
  const result = s.last!; await page.getByRole('combobox', { name: 'Automation point curve', exact: true }).selectOption('hold'); await settled(s, 3);
  expect(current(s).automationLanes[created.id].points[created.pointOrder[0]].curve).toBe('hold');
  const curve = s.last!; const h = await history(s, curve); expect(h.redone.automationLanes[created.id].points[created.pointOrder[0]].curve).toBe('hold'); expect(result.project.devices).toEqual(current(s).devices);
  await original(s, info, 'zone-dock-narrow', '.zone-gain-dock');
});
check('dock labels follow a reordered named zone and removing its lane permits disable', async ({ page }, info) => {
  const s = await open(page, info, fixture(true)), created = await addZoneLane(s); await settled(s, 1);
  const sampler = structuredClone(source(s).sampler!); sampler.keyZones!.reverse(); sampler.keyZones![1].name = '<img src=x> moved zone';
  await push(s, commit(s, [{ kind: 'device.update', deviceId: s.sourceId, expectedRevision: source(s).revision, changes: { sampler } }]));
  await expect(page.getByRole('combobox', { name: 'Automation lane', exact: true })).toContainText('Zone 2 · <img src=x> moved zone · Level'); expect(await page.locator('img').count()).toBe(0); expect(current(s).automationLanes[created.id].target).toMatchObject({ samplerZoneId: 'zone_first' });
  await expect(toggle(s, true, 2)).toBeDisabled(); await page.getByRole('button', { name: 'Delete lane', exact: true }).click(); await settled(s, 2); await expect(toggle(s, true, 2)).toBeEnabled();
  await toggle(s, true, 2).click(); await settled(s, 3); expect(zones(s)[1].automation).toBeUndefined(); expect(zones(s)[0].automation!.id).toBe('zone_second');
});
check('queued native point edit refuses intervening device revision and preserves its lane', async ({ page }, info) => {
  const s = await open(page, info, fixture(true)), created = await addZoneLane(s); await settled(s, 1); const before = structuredClone(current(s).automationLanes[created.id]), c = control(s, 'commit', true);
  await nativeValue(s).fill('-18'); await nativeValue(s).press('Enter'); await c.entered;
  commit(s, [{ kind: 'device.parameter.set', deviceId: s.sourceId, parameterId: 'gain', value: -3 }]); c.release(); await settled(s, 2);
  expect(s.requests[1].status).toBe('Core refused'); expect(current(s).automationLanes[created.id]).toEqual(before); expect(source(s).parameters.gain.value).toBe(-3); await expect(nativeValue(s)).toHaveValue('-6');
});

check('maximum legal device name preserves zone metadata edits with bounded history labels', async ({ page }, info) => {
  const input = fixture(), device = input.projects[0].devices[input.deviceId]; device.name = 'D'.repeat(500);
  const s = await open(page, info, input), before = structuredClone(source(s)), beforeSampler = structuredClone(source(s).sampler!);
  await toggle(s).click(); await settled(s, 1); expect(s.requests[0].status).toBe('Core committed');
  expect(s.requests[0].edit.label).toBe('Set Sampler key zones'); expect(source(s).name).toBe(before.name);
  const acceptedId = zones(s)[0].automation!.id, restored = await history(s, s.last!);
  expect(restored.undone.devices[s.sourceId].sampler).toEqual(beforeSampler); expect(zones(s)[0].automation!.id).toBe(acceptedId);
  const level = page.getByRole('spinbutton', { name: source(s).name + ' zone 1 level dB', exact: true });
  await level.fill('-9'); await level.press('Enter'); await settled(s, 2); expect(zones(s)[0].gainDb).toBe(-9);
  await toggle(s, true).click(); await settled(s, 3);
  const expected = structuredClone(beforeSampler); expected.keyZones![0].gainDb = -9;
  expect(source(s).sampler).toEqual(expected); expect(source(s).name).toBe(before.name);
  expect(s.requests.every(r => r.edit.label === 'Set Sampler key zones' && r.edit.operations.length === 1)).toBe(true);
});
check('maximum device and zone names preserve dock scope values and bounded addition labels', async ({ page }, info) => {
  const input = fixture(true), device = input.projects[0].devices[input.deviceId]; device.name = 'N'.repeat(500); device.sampler!.keyZones![0].name = '<img src=x> ' + 'Z'.repeat(68);
  const s = await open(page, info, input), before = structuredClone(source(s));
  const options = await picker(s).locator('option').evaluateAll(nodes => nodes.map(n => ({ value: (n as HTMLOptionElement).value, text: n.textContent ?? '' })));
  const selected = options.find(o => o.text.includes('· Zone 1 ·'))!; await picker(s).selectOption(selected.value); await settled(s, 1);
  expect(s.requests[0].status).toBe('Core committed'); expect(s.requests[0].edit.label).toBe('Add device automation');
  const created = Object.values(current(s).automationLanes)[0]; expect(created.target).toMatchObject({ samplerZoneId: 'zone_first' }); expect(source(s)).toEqual(before);
  await expect(nativeValue(s)).toHaveValue('-6'); await nativeValue(s).fill('-10.5'); await nativeValue(s).press('Enter'); await settled(s, 2);
  expect(current(s).automationLanes[created.id].points[created.pointOrder[0]].value).toBe(0.625); await history(s, s.last!);
  const global = options.find(o => o.text.startsWith(before.name + ' 1 ·') && !o.text.includes('· Zone ') && o.text.endsWith('Gain'))!;
  await picker(s).selectOption(global.value); await settled(s, 3); expect(s.requests[2].edit.label).toBe('Add device automation');
  expect(Object.values(current(s).automationLanes).filter(l => l.target.kind === 'device' && l.target.samplerZoneId === undefined)).toHaveLength(1);
  expect(source(s)).toEqual(before); expect(await page.locator('img').count()).toBe(0);
});
check('exact500 history labels retain existing named metadata and global addition text', async ({ page }, info) => {
  const input = fixture(), device = input.projects[0].devices[input.deviceId]; device.name = 'E'.repeat(486);
  const s = await open(page, info, input), metadataLabel = 'Set ' + device.name + ' key zones'; expect(metadataLabel.length).toBe(500);
  await toggle(s).click(); await settled(s, 1); expect(s.requests[0].status).toBe('Core committed'); expect(s.requests[0].edit.label).toBe(metadataLabel);
  const globalName = 'G'.repeat(476); await push(s, commit(s, [{ kind: 'device.update', deviceId: s.sourceId, expectedRevision: source(s).revision, changes: { name: globalName } }]));
  const options = await picker(s).locator('option').evaluateAll(nodes => nodes.map(n => ({ value: (n as HTMLOptionElement).value, text: n.textContent ?? '' }))), global = options.find(o => o.text === globalName + ' 1 · Gain')!;
  const additionLabel = 'Add ' + global.text + ' automation'; expect(additionLabel.length).toBe(500);
  await picker(s).selectOption(global.value); await settled(s, 2); expect(s.requests[1].status).toBe('Core committed'); expect(s.requests[1].edit.label).toBe(additionLabel);
  expect(source(s).name).toBe(globalName); expect(s.requests.every(r => r.edit.label.length === 500)).toBe(true);
});
