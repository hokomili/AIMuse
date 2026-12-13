import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, createTrack, entityBase, type AIMuseProject, type ProjectTransaction } from '@aimuse/core';
import { captureClipClipboard } from '../../src/renderer/clip-clipboard-edits';
import type { ClipClipboard } from '../../src/common/clip-clipboard';
import { makeBuiltinDevice, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import type { CrossMidiSeed } from './cross-project-midi-clip-paste-harness';

const output = process.env.AIMUSE_CROSS_PROJECT_MIDI_CLIP_PASTE_ROOT;
if (!output) throw new Error('Explicit owned cross-project browser root required.');
const root: string = output, observations: unknown[] = [];
let server: ViteDevServer, url: string;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string) => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
type Scene = { page: Page; h: ReturnType<typeof fixture>; project: AIMuseProject; seed: CrossMidiSeed; phrase: ClipClipboard; calls: { name: string; args: unknown[] }[]; edits: ProjectTransaction[]; originals: { path: string; bytes: number; sha256: string }[]; mode: 'commit' | 'uncertain'; holdRead?: Promise<void>; releaseRead?: () => void; holdApply?: Promise<void>; releaseApply?: () => void; pending: number };
const scenes = new Map<string, Scene>(), declared: string[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
const profilePath = (title: string) => join(root, 'profiles', 'browser-' + hash(title).slice(0, 24) + '.json');
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/cross-project-midi-clip-paste-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Cross-project fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId); const beforeCleanup = await page.evaluate(() => window.__crossMidiHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { s.releaseRead?.(); s.releaseApply?.(); await expect.poll(() => s.pending).toBe(0); }
  const final = await page.evaluate(() => window.__crossMidiHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), data = JSON.stringify({ title: info.title, seed: s?.seed, phrase: s?.phrase, calls: s?.calls, edits: s?.edits, project: s?.project, originals: s?.originals, beforeCleanup, final, errors: info.errors, qualification: 'Actual shared Timeline Paste form/hook/HumanEditLease/styles, injected clipboard and lease DTOs, exposed Node actual Core transaction bridge. Separate actual Main tests; no full Timeline/App/IPC/native/system clipboard/acoustic/CU/AT/formal.' }, null, 2) + '\n';
  await writeFile(path, data, { flag: 'wx' }); files.push(await meta(path)); await info.attach('cross-project-midi-result', { path, contentType: 'application/json' });
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close(); if (declared.length !== 10 || new Set(declared).size !== 10) throw new Error('Cross-project browser declaration count.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});

function fixture() {
  const base = createProject('song', 'MIDI source'), sourceTrack = base.tracks[base.trackOrder[0]], early = makeMidiClip(sourceTrack.id, 480), late = makeMidiClip(sourceTrack.id, 1200);
  early.durationTicks = 960; early.name = '完整 音符'; early.muted = true; early.gainDb = -3.75; early.fadeIn = { durationTicks: 200, curve: 'equal-power' }; early.fadeOut = { durationTicks: 70, curve: 's-curve' }; early.loopEnabled = true; early.loopLengthTicks = 480;
  const notes = [60, 61].map(pitch => ({ ...entityBase('note'), startTick: 1024, durationTicks: 91, pitch, velocity: 0.37, releaseVelocity: 0.42, channel: 7, probability: 0.63 }));
  const controls = [0.7, 0.2].map(value => ({ ...entityBase('control'), tick: 1100, controller: 64, value, channel: 3 })), bends = [-1, 0.3].map(value => ({ ...entityBase('bend'), tick: 1300, value, channel: 3 }));
  early.notes = Object.fromEntries(notes.map(row => [row.id, row])); early.noteOrder = notes.map(row => row.id).reverse(); early.controls = Object.fromEntries(controls.map(row => [row.id, row])); early.controlOrder = controls.map(row => row.id).reverse(); early.pitchBends = Object.fromEntries(bends.map(row => [row.id, row])); early.pitchBendOrder = bends.map(row => row.id).reverse();
  late.durationTicks = 240; late.loopEnabled = true; delete late.loopLengthTicks;
  const source = applyProjectTransaction(base, transaction(base, 'Source fixture', [{ kind: 'clip.add', clip: late }, { kind: 'clip.add', clip: early }])).project;
  const next = createProject('song', 'Destination'), target = next.tracks[next.trackOrder[0]], collision = createTrack('midi', 'Explicit collision target', '#abc'), audio = createTrack('audio', 'Unavailable audio target', '#123');
  collision.id = sourceTrack.id;
  const keep = makeMidiClip(target.id, 2400), device = makeBuiltinDevice(target.id, 'utility');
  const destination = applyProjectTransaction(next, transaction(next, 'Destination fixture', [{ kind: 'track.add', track: collision }, { kind: 'track.add', track: audio }, { kind: 'clip.add', clip: keep }, { kind: 'device.add', device }])).project;
  const phrase = captureClipClipboard(source, [early.id, late.id]);
  observations.push({ source: structuredClone(source), destination: structuredClone(destination), phrase: structuredClone(phrase) });
  return { source, destination, target: destination.tracks[target.id], collision: destination.tracks[collision.id], audio: destination.tracks[audio.id], early, late, keep, device, phrase };
}
async function open(page: Page, info: TestInfo, sameProject = false): Promise<Scene> {
  const h = fixture(), project = sameProject ? h.source : h.destination, seed = { project, second: createProject('song', 'Another open project') };
  const s: Scene = { page, h, project, seed: structuredClone(seed), phrase: structuredClone(h.phrase), calls: [], edits: [], originals: [], mode: 'commit', pending: 0 }; scenes.set(info.testId, s);
  await page.exposeFunction('__crossMidiBridge', async (name: string, args: unknown[]) => {
    s.calls.push({ name, args: structuredClone(args) });
    const expiresAt = () => new Date(Date.now() + 60_000).toISOString();
    if (name === 'readClipClipboard') { s.pending++; try { const phrase = structuredClone(s.phrase); if (s.holdRead) await s.holdRead; return { ok: true, phrase }; } finally { s.pending--; } }
    if (name === 'acquireHumanLock') return { acquired: true, lockId: 'owned-lease-' + s.calls.length, lock: { expiresAt: expiresAt() } };
    if (name === 'refreshHumanLock') return { refreshed: true, expiresAt: expiresAt() };
    if (name === 'holdHumanLock') return { held: true, expiresAt: expiresAt() };
    if (name === 'releaseHumanLock') return undefined;
    if (name !== 'apply') throw new Error('Unexpected cross-project bridge: ' + name);
    s.pending++; const edit = args[0] as ProjectTransaction; s.edits.push(structuredClone(edit));
    try { if (s.holdApply) await s.holdApply; s.project = applyProjectTransaction(s.project, edit).project; if (s.mode === 'uncertain') throw new Error('Controlled acknowledgment lost after commit.'); return { ok: true, project: s.project }; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__crossMidiSeed = seed;
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => (...args: unknown[]) => window.__crossMidiBridge(String(key), args) }) });
  }, seed);
  const html = await server.transformIndexHtml('/__cross-midi', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/cross-project-midi-clip-paste-harness.tsx"></script></body></html>');
  await page.route('**/__cross-midi', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__cross-midi'); await page.waitForFunction(() => Boolean(window.__crossMidiHarness)); return s;
}
const form = (s: Scene) => s.page.getByRole('form', { name: 'Paste copied clips', exact: true });
const target = (s: Scene) => s.page.getByRole('combobox', { name: 'Paste MIDI destination track', exact: true });
const tick = (s: Scene) => s.page.getByLabel('Paste clip start tick', { exact: true });
const apply = (s: Scene) => s.page.getByRole('button', { name: 'Apply clip Paste', exact: true });
async function read(s: Scene) { await s.page.getByRole('button', { name: 'Paste clips', exact: true }).click(); await expect(form(s)).toBeVisible(); }
async function state(s: Scene) { return s.page.evaluate(() => window.__crossMidiHarness.get()) as Promise<{ stage: { draft?: { template?: { clipIds: string[]; operations: unknown[] } }; pasted: unknown[]; notices: string[] } }>; }
async function publish(s: Scene) { await s.page.evaluate(project => window.__crossMidiHarness.publish(project), s.project); }
async function original(s: Scene, name: string) { const path = join(root, name); await form(s).screenshot({ path }); s.originals.push(await meta(path)); }
check('foreign Paste begins unresolved and explains destination instrument routing and tempo ownership', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await expect(target(s)).toBeFocused(); await expect(target(s)).toHaveValue('');
  await expect(form(s)).toContainText('Instruments, routing and tempo maps are not copied'); await expect(apply(s)).toHaveAttribute('aria-disabled', 'true');
  expect(await target(s).locator('option').count()).toBe(3); await original(s, 'original-unresolved.png'); await apply(s).evaluate(element => (element as HTMLButtonElement).click()); await expect(form(s).getByRole('alert')).toContainText('Choose');
  expect(s.edits).toEqual([]); expect(s.calls.some(row => row.name === 'acquireHumanLock')).toBe(false);
});
check('foreign Paste keeps IDs during tick edits and commits only the explicit current destination', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await target(s).selectOption(s.h.target.id); const before = (await state(s)).stage.draft!.template!;
  await tick(s).fill('9000'); expect((await state(s)).stage.draft!.template).toEqual(before); await original(s, 'original-ready.png'); await apply(s).click(); await expect(form(s)).toHaveCount(0);
  await expect.poll(() => s.edits.length).toBe(1); expect(s.edits[0].operations.map(row => row.kind === 'clip.add' ? [row.clip.trackId, row.clip.startTick] : null)).toEqual([[s.h.target.id, 9720], [s.h.target.id, 9000]]);
  expect((await state(s)).stage.pasted).toHaveLength(1); expect(s.project.devices).toEqual(s.h.destination.devices); expect(s.project.assets).toEqual(s.h.destination.assets);
});
check('foreign Paste deliberate target change allocates a new unsent group without implicit source mapping', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await target(s).selectOption(s.h.target.id); const first = (await state(s)).stage.draft!.template!;
  await target(s).selectOption(s.h.collision.id); const second = (await state(s)).stage.draft!.template!; expect(first.clipIds.some(id => second.clipIds.includes(id))).toBe(false); expect(s.edits).toEqual([]);
  await apply(s).click(); await expect(form(s)).toHaveCount(0); expect(s.edits[0].operations.every(row => row.kind === 'clip.add' && row.clip.trackId === s.h.collision.id && row.expectedTrackReference?.kind === 'midi')).toBe(true);
});
check('same project Paste keeps original tracks and existing exact start form', async ({ page }, info) => {
  const s = await open(page, info, true); await read(s); await expect(target(s)).toHaveCount(0); await expect(tick(s)).toBeFocused(); await expect(form(s)).toContainText('into their original tracks');
  await tick(s).fill('8000'); await apply(s).click(); await expect(form(s)).toHaveCount(0); expect(s.edits[0].operations.every(row => row.kind === 'clip.add' && row.clip.trackId === s.h.early.trackId)).toBe(true);
});
check('foreign Paste refuses complete multitrack payload before any form lease or edit', async ({ page }, info) => {
  const s = await open(page, info), second = createTrack('midi', 'Other source', '#abc'), clip = makeMidiClip(second.id, 2400);
  const source = applyProjectTransaction(s.h.source, transaction(s.h.source, 'Other source', [{ kind: 'track.add', track: second }, { kind: 'clip.add', clip }])).project; s.phrase = captureClipClipboard(source, [s.h.early.id, clip.id]);
  await page.getByRole('button', { name: 'Paste clips', exact: true }).click(); await expect(page.getByRole('status', { name: 'Clipboard notices' })).toContainText('one source track');
  expect(s.edits).toEqual([]); await expect(form(s)).toHaveCount(0); expect(s.calls.some(row => row.name === 'acquireHumanLock')).toBe(false);
});
check('foreign Paste stale captured target requires explicit reread and a new target choice', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await target(s).selectOption(s.h.target.id); await tick(s).fill('8800'); const first = (await state(s)).stage.draft!.template!;
  s.project = applyProjectTransaction(s.project, transaction(s.project, 'Peer target edit', [{ kind: 'track.update', trackId: s.h.target.id, changes: { name: 'Changed target' } }])).project; await publish(s); await apply(s).click();
  await expect(form(s).getByRole('alert')).toContainText('targets changed'); await expect(target(s)).toBeDisabled(); expect(s.edits).toEqual([]); expect(s.calls.some(row => row.name === 'acquireHumanLock')).toBe(false);
  await form(s).getByRole('button', { name: 'Read clipboard again', exact: true }).click(); await expect(target(s)).toHaveValue(''); await expect(tick(s)).toHaveValue('8800'); await target(s).selectOption(s.h.target.id); expect((await state(s)).stage.draft!.template!.clipIds.some(id => first.clipIds.includes(id))).toBe(false);
  await apply(s).click(); await expect(form(s)).toHaveCount(0); expect(s.edits).toHaveLength(1);
});
check('foreign Paste refuses replacement before initial target choice instead of rebinding captured options', async ({ page }, info) => {
  const s = await open(page, info); await read(s); s.project = structuredClone(s.project); s.project.tracks[s.h.target.id].createdBy = 'replacement'; await publish(s); await target(s).selectOption(s.h.target.id);
  await expect(form(s).getByRole('alert')).toContainText('targets changed'); await expect(apply(s)).toHaveAttribute('aria-disabled', 'true'); expect(s.edits).toEqual([]);
});
check('foreign Paste freezes target during pending delivery and excludes duplicate dispatch', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await target(s).selectOption(s.h.target.id); s.holdApply = new Promise(resolve => { s.releaseApply = resolve; }); await apply(s).click(); await expect.poll(() => s.edits.length).toBe(1);
  await expect(target(s)).toBeDisabled(); await expect(tick(s)).toHaveAttribute('readonly', ''); await page.evaluate(() => { document.querySelector<HTMLButtonElement>('button[aria-label="Apply clip Paste"]')!.click(); }); expect(s.edits).toHaveLength(1);
  s.releaseApply!(); await expect(form(s)).toHaveCount(0); expect((await state(s)).stage.pasted).toHaveLength(1);
});
check('foreign Paste uncertain acknowledgment preserves committed data and withholds automatic retry', async ({ page }, info) => {
  const s = await open(page, info); await read(s); await target(s).selectOption(s.h.target.id); s.mode = 'uncertain'; await apply(s).click();
  await expect(form(s).getByRole('alert')).toContainText('acknowledgment lost'); await expect(target(s)).toBeDisabled(); await apply(s).evaluate(element => (element as HTMLButtonElement).click()); expect(s.edits).toHaveLength(1); expect((await state(s)).stage.pasted).toEqual([]);
  expect(s.edits[0].operations.every(row => row.kind === 'clip.add' && Object.hasOwn(s.project.clips, row.clip.id))).toBe(true);
});
check('foreign Paste isolates cancelled late reads project switches and unmounted compact drafts', async ({ page }, info) => {
  const s = await open(page, info); s.holdRead = new Promise(resolve => { s.releaseRead = resolve; }); await page.getByRole('button', { name: 'Paste clips', exact: true }).click(); await expect.poll(() => s.pending).toBe(1); await page.keyboard.press('Escape'); s.releaseRead!(); await expect.poll(() => s.pending).toBe(0); await expect(form(s)).toHaveCount(0); s.holdRead = undefined;
  await read(s); await page.getByRole('button', { name: 'Outside clipboard scope', exact: true }).click(); await expect(form(s)).toHaveCount(0);
  s.holdRead = new Promise(resolve => { s.releaseRead = resolve; }); await page.getByRole('button', { name: 'Paste clips', exact: true }).click(); await expect.poll(() => s.pending).toBe(1); await page.evaluate(project => window.__crossMidiHarness.select(project), s.seed.second); s.releaseRead!(); await expect.poll(() => s.pending).toBe(0); await expect(form(s)).toHaveCount(0); s.holdRead = undefined;
  await page.evaluate(project => window.__crossMidiHarness.select(project), s.seed.project); await page.setViewportSize({ width: 360, height: 640 }); await read(s); await target(s).selectOption(s.h.target.id); await expect(apply(s)).toBeVisible(); await original(s, 'original-compact.png'); expect(await form(s).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.evaluate(() => window.__crossMidiHarness.mount(false)); await expect(form(s)).toHaveCount(0); await page.evaluate(() => window.__crossMidiHarness.mount(true)); await expect(form(s)).toHaveCount(0); expect(s.edits).toEqual([]);
});
