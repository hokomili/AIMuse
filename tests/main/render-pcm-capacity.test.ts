import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createProject, createTrack, ticksToSamples, type AIMuseProject } from '@aimuse/core';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { allocateRenderStereo, copyRenderStereo, MAX_RENDER_OWNED_PCM_BYTES, RenderPcmBudget, RenderPcmCapacityError } from '../../src/main/render-pcm-capacity';
import { rendererReference } from '../fixtures/pcm-reference-inputs';


const effects = vi.hoisted(() => ({ limit: undefined as number | undefined, budgets: [] as { limitBytes: number; reservedBytes: number; peakReservedBytes: number }[] }));
vi.mock('../../src/main/render-pcm-capacity', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/main/render-pcm-capacity')>();
  return { ...actual, RenderPcmBudget: class extends actual.RenderPcmBudget {
    constructor(limit?: number) { super(limit ?? effects.limit ?? actual.MAX_RENDER_OWNED_PCM_BYTES); effects.budgets.push(this); }
  } };
});
const explicitRoot = process.env.AIMUSE_PCM_RUN_ROOT;
if (!explicitRoot) throw new Error('Explicit owned PCM run root required.');
const runRoot: string = explicitRoot, outputs: { path: string; bytes: number; sha256: string }[] = [];
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
async function record(path: string, data: unknown) { const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n'); await writeFile(path, bytes, { flag: 'wx' }); const result = { path, bytes: bytes.length, sha256: digest(bytes) }; outputs.push(result); return result; }
beforeEach(() => { effects.limit = undefined; effects.budgets = []; });
afterEach(async () => {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  const name = expect.getState().currentTestName ?? 'unnamed'; const folder = join(runRoot, 'profile'); await mkdir(folder, { recursive: true });
  await record(join(folder, digest(name).slice(0, 24) + '.json'), { name, qualification: 'Logical budget/scalar or controlled small per-render limit. Production default512MiB tested without allocating a large array; no native/physical/audio/formal evidence.', overrideLimit: effects.limit, reservations: effects.budgets.map(budget => ({ limitBytes: budget.limitBytes, reservedBytesAtReturn: budget.reservedBytes, peakReservedBytes: budget.peakReservedBytes })) });
  for (const budget of effects.budgets) { expect(budget.reservedBytes).toBeGreaterThanOrEqual(0); expect(budget.reservedBytes).toBeLessThanOrEqual(budget.limitBytes); expect(budget.peakReservedBytes).toBeLessThanOrEqual(budget.limitBytes); }
});
afterAll(async () => { await writeFile(join(runRoot, 'pcm-capacity-profile-subjects.json'), JSON.stringify({ qualification: 'Explicit new owned profile inventory; no directory scan.', files: outputs }, null, 2) + '\n', { flag: 'wx' }); });
async function renderOwned(project: AIMuseProject, name: string, endTick: number, options: Partial<ProjectRenderRequest> = {}) {
  const folder = join(runRoot, 'render-cases'); await mkdir(folder, { recursive: true }); const destination = join(folder, name + '.wav');
  const before = JSON.stringify(project), result = await renderProjectToWav({ project, destination, endTick, ...options });
  const bytes = await readFile(destination); outputs.push({ path: destination, bytes: bytes.length, sha256: digest(bytes) }); expect(JSON.stringify(project)).toBe(before); return result;
}

describe('renderer PCM allocation admission', () => {
  it('refuses an oversized origin buffer before attempting its Float32 allocation', async () => {
    const root = process.env.AIMUSE_PCM_RUN_ROOT;
    if (!root) throw new Error('Explicit owned PCM run root required.');
    const folder = join(root, 'capacity-parent'); await mkdir(folder, { recursive: true });
    const project = createProject('song', 'Controlled capacity subject'), endTick = project.settings.ppq * 3600;
    const destination = join(folder, 'preserved-destination.wav'), sentinel = Buffer.from('owned-existing-destination');
    await writeFile(destination, sentinel, { flag: 'wx' }); const before = JSON.stringify(project), attempted: number[] = [];
    const NativeFloat32 = globalThis.Float32Array; let failure: unknown;
    vi.stubGlobal('Float32Array', new Proxy(NativeFloat32, { construct(target, args, receiver) {
      if (typeof args[0] === 'number' && args[0] > 4096) { attempted.push(args[0]); throw new Error('Controlled sentinel prevented a real large allocation.'); }
      return Reflect.construct(target, args, receiver);
    } }));
    try { await renderProjectToWav({ project, destination, endTick }); } catch (cause) { failure = cause; } finally { vi.unstubAllGlobals(); }
    const kept = await readFile(destination);
    await writeFile(join(folder, 'observer.json'), JSON.stringify({ qualification: 'Actual current renderer with constructor sentinel; no large allocation, native helper or audio playback', endTick, expectedOriginFrames: ticksToSamples(project, endTick), attemptedLargeAllocations: attempted, failure: failure instanceof Error ? { name: failure.name, message: failure.message } : String(failure), destinationBeforeSha256: createHash('sha256').update(sentinel).digest('hex'), destinationAfterSha256: createHash('sha256').update(kept).digest('hex'), projectUnchanged: JSON.stringify(project) === before }, null, 2) + '\n', { flag: 'wx' });
    expect(kept.equals(sentinel)).toBe(true); expect(JSON.stringify(project)).toBe(before);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/renderer-owned.*PCM/i);
    expect(attempted).toEqual([]);
  });
});

describe('logical renderer-owned budget', () => {
  it('admits the inclusive default limit without allocating PCM and rejects the next sample', () => {
    const budget = new RenderPcmBudget(), release = budget.reserve(MAX_RENDER_OWNED_PCM_BYTES / 4, 1);
    expect(budget.reservedBytes).toBe(MAX_RENDER_OWNED_PCM_BYTES); expect(budget.peakReservedBytes).toBe(MAX_RENDER_OWNED_PCM_BYTES);
    expect(() => budget.reserve(1, 1)).toThrow(RenderPcmCapacityError); expect(budget.reservedBytes).toBe(MAX_RENDER_OWNED_PCM_BYTES);
    release(); release(); expect(budget.reservedBytes).toBe(0);
  });
  it('sums retained leases, releases exact bytes and admits reuse rather than cumulative churn', () => {
    const budget = new RenderPcmBudget(32), first = budget.reserve(2, 2), second = budget.reserve(2, 2);
    expect(() => budget.reserve(1, 1)).toThrow(/renderer-owned/i); expect(budget.reservedBytes).toBe(32);
    first(); const third = budget.reserve(4, 1); expect(budget.reservedBytes).toBe(32); first(); second(); third(); third();
    expect(budget.reservedBytes).toBe(0); expect(budget.peakReservedBytes).toBe(32);
  });
  it('rejects multiplication overflow without changing reservations', () => {
    const budget = new RenderPcmBudget(); expect(() => budget.reserve(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toThrow(RenderPcmCapacityError);
    expect(budget.reservedBytes).toBe(0); expect(budget.peakReservedBytes).toBe(0);
  });
  it('supports an empty payload and idempotent zero release', () => {
    const budget = new RenderPcmBudget(8), release = budget.reserve(0, Number.MAX_SAFE_INTEGER); release(); release();
    const empty = allocateRenderStereo(budget, 0); expect(empty.data.map(x => x.length)).toEqual([0, 0]); empty.release(); expect(budget.reservedBytes).toBe(0);
  });
  it.each([
    { name: 'negative frames', frames: -1, channels: 2 }, { name: 'fractional frames', frames: 1.5, channels: 2 },
    { name: 'NaN frames', frames: NaN, channels: 2 }, { name: 'infinite frames', frames: Infinity, channels: 2 },
    { name: 'unsafe frames', frames: Number.MAX_SAFE_INTEGER + 1, channels: 2 }, { name: 'zero channels', frames: 1, channels: 0 },
    { name: 'negative channels', frames: 1, channels: -1 }, { name: 'fractional channels', frames: 1, channels: 1.5 },
    { name: 'NaN channels', frames: 1, channels: NaN }, { name: 'infinite channels', frames: 1, channels: Infinity },
    { name: 'unsafe channels', frames: 1, channels: Number.MAX_SAFE_INTEGER + 1 },
  ])('refuses $name without a reservation', ({ frames, channels }) => {
    const budget = new RenderPcmBudget(); expect(() => budget.reserve(frames, channels)).toThrow(/dimensions/); expect(budget.reservedBytes).toBe(0); expect(budget.peakReservedBytes).toBe(0);
  });
  it.each([
    { name: 'zero', value: 0 }, { name: 'negative', value: -1 }, { name: 'fractional', value: 1.5 },
    { name: 'NaN', value: NaN }, { name: 'infinite', value: Infinity }, { name: 'above production maximum', value: MAX_RENDER_OWNED_PCM_BYTES + 1 },
  ])('refuses a $name local limit', ({ value }) => { expect(() => new RenderPcmBudget(value)).toThrow(/limit/); });
  it('allocates detached stereo under one summed reservation', () => {
    const budget = new RenderPcmBudget(32), stereo = allocateRenderStereo(budget, 4);
    expect(stereo.data.map(x => x.length)).toEqual([4, 4]); expect(stereo.data[0]).not.toBe(stereo.data[1]); expect(budget.reservedBytes).toBe(32);
    stereo.release(); stereo.release(); expect(budget.reservedBytes).toBe(0);
  });
  it('keeps exact pre-fader bit patterns and independent storage', () => {
    const source: [Float32Array, Float32Array] = [new Float32Array([-0, 0.125, 1, -1]), new Float32Array([0, -0.25, -1, 1])];
    const budget = new RenderPcmBudget(32), copy = copyRenderStereo(budget, source);
    expect(Buffer.from(copy.data[0].buffer).equals(Buffer.from(source[0].buffer))).toBe(true); expect(copy.data[1]).not.toBe(source[1]);
    copy.data[0][1] = 5; expect(source[0][1]).toBe(0.125); copy.release(); expect(budget.reservedBytes).toBe(0);
  });
  it('refuses stereo capacity before invoking an allocator or copier', () => {
    const budget = new RenderPcmBudget(8), source: [Float32Array, Float32Array] = [new Float32Array(2), new Float32Array(2)];
    const original = globalThis.Float32Array, allocated: unknown[] = [];
    vi.stubGlobal('Float32Array', new Proxy(original, { construct() { allocated.push(true); throw new Error('Allocator must not be called.'); } }));
    expect(() => allocateRenderStereo(budget, 2)).toThrow(RenderPcmCapacityError); vi.unstubAllGlobals();
    const slice = vi.spyOn(Float32Array.prototype, 'slice'); expect(() => copyRenderStereo(budget, source)).toThrow(RenderPcmCapacityError);
    expect(allocated).toEqual([]); expect(slice).not.toHaveBeenCalled(); expect(budget.reservedBytes).toBe(0);
  });
  it('releases a reservation when the second stereo allocation throws', () => {
    const budget = new RenderPcmBudget(32), original = globalThis.Float32Array, cause = new Error('Controlled second allocation failure.'); let count = 0;
    vi.stubGlobal('Float32Array', new Proxy(original, { construct(target, args, receiver) { if (++count === 2) throw cause; return Reflect.construct(target, args, receiver); } }));
    let failure: unknown; try { allocateRenderStereo(budget, 4); } catch (error) { failure = error; } finally { vi.unstubAllGlobals(); }
    expect(failure).toBe(cause); expect(count).toBe(2); expect(budget.reservedBytes).toBe(0); expect(budget.peakReservedBytes).toBe(32);
  });
  it('releases a reservation when the second pre-fader copy throws', () => {
    const budget = new RenderPcmBudget(32), source: [Float32Array, Float32Array] = [new Float32Array(4), new Float32Array(4)], original = Float32Array.prototype.slice, cause = new Error('Controlled second copy failure.');
    const slice = vi.spyOn(Float32Array.prototype, 'slice').mockImplementationOnce(function (this: Float32Array, start?: number, end?: number) { return original.call(this, start, end); }).mockImplementationOnce(() => { throw cause; });
    expect(() => copyRenderStereo(budget, source)).toThrow(cause); expect(slice).toHaveBeenCalledTimes(2); expect(budget.reservedBytes).toBe(0);
  });
  it('refuses mismatched stereo before charging a copy', () => {
    const budget = new RenderPcmBudget(32); expect(() => copyRenderStereo(budget, [new Float32Array(1), new Float32Array(2)])).toThrow(/dimensions/); expect(budget.reservedBytes).toBe(0);
  });
});

describe('actual render-node lifetime under controlled small limits', () => {
  it('reuses retired sequential node capacity under an inclusive two-stereo limit', async () => {
    const project = createProject('song', 'Controlled sequential nodes'), endTick = 4;
    for (let index = 0; index < 5; index++) { const track = createTrack('audio', 'Controlled empty ' + index, '#fff'); project.tracks[track.id] = track; project.trackOrder.push(track.id); }
    const stereo = ticksToSamples(project, endTick) * 8; effects.limit = stereo * 2;
    const result = await renderOwned(project, 'sequential', endTick);
    expect(result.durationSamples).toBe(ticksToSamples(project, endTick)); expect(effects.budgets[0].peakReservedBytes).toBe(stereo * 2);
  });
  it('charges shared pre-fader storage until its last existing routing consumer retires', async () => {
    const { project, options } = await rendererReference('prefader-send', join(runRoot, 'capacity-inputs')); const endTick = options.endTick; const stereo = ticksToSamples(project, endTick) * 8;
    effects.limit = stereo * 4; await renderOwned(project, 'prefader-inclusive', endTick, options);
    expect(effects.budgets[0].peakReservedBytes).toBe(stereo * 4);
  });
  it('rejects a pre-fader graph before the next covered allocation and preserves destination/input', async () => {
    const { project, options } = await rendererReference('prefader-send', join(runRoot, 'capacity-inputs')), before = JSON.stringify(project), endTick = options.endTick;
    effects.limit = ticksToSamples(project, endTick) * 8 * 3;
    const folder = join(runRoot, 'render-cases'); await mkdir(folder, { recursive: true }); const destination = join(folder, 'prefader-refused.wav'), sentinel = Buffer.from('owned-existing-pcm-destination');
    await writeFile(destination, sentinel, { flag: 'wx' });
    await expect(renderProjectToWav({ project, destination, ...options })).rejects.toThrow(/renderer-owned.*PCM/i);
    expect((await readFile(destination)).equals(sentinel)).toBe(true); expect(JSON.stringify(project)).toBe(before);
    outputs.push({ path: destination, bytes: sentinel.length, sha256: digest(sentinel) });
  });
  it('keeps selected detector nodes independent under their exact tracked peak', async () => {
    const { project, options } = await rendererReference('isolated-detector', join(runRoot, 'capacity-inputs')), endTick = options.endTick; const stereo = ticksToSamples(project, endTick) * 8;
    effects.limit = stereo * 3; await renderOwned(project, 'isolated-detector', endTick, options); expect(effects.budgets[0].peakReservedBytes).toBe(stereo * 3);
  });
  it('uses private root views and in-place mono without Float32 slice or map allocation', async () => {
    const project = createProject('song', 'Controlled private crop'); project.settings.channelLayout = 'mono';
    const slice = vi.spyOn(Float32Array.prototype, 'slice'), map = vi.spyOn(Float32Array.prototype, 'map'), view = vi.spyOn(Float32Array.prototype, 'subarray');
    await renderOwned(project, 'private-mono-range', 8, { startTick: 4 });
    expect(slice).not.toHaveBeenCalled(); expect(map).not.toHaveBeenCalled(); expect(view.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
  it('retains origin preroll admission even for a tiny late output window', async () => {
    const project = createProject('song', 'Controlled late crop'), endTick = project.settings.ppq * 3600;
    const folder = join(runRoot, 'render-cases'); await mkdir(folder, { recursive: true }); const destination = join(folder, 'late-refused.wav');
    const original = globalThis.Float32Array, attempted: unknown[] = [];
    vi.stubGlobal('Float32Array', new Proxy(original, { construct() { attempted.push(true); throw new Error('No allocation should follow refusal.'); } }));
    let failure: unknown; try { await renderProjectToWav({ project, destination, startTick: endTick - 1, endTick }); } catch (cause) { failure = cause; } finally { vi.unstubAllGlobals(); }
    expect(failure).toBeInstanceOf(RenderPcmCapacityError); expect(attempted).toEqual([]); await expect(readFile(destination)).rejects.toThrow();
  });
  it('starts a new local reservation context for each independent render', async () => {
    const project = createProject('song', 'Controlled repeated render'), endTick = 4, stereo = ticksToSamples(project, endTick) * 8; effects.limit = stereo * 2;
    await renderOwned(project, 'first-independent', endTick); await renderOwned(project, 'second-independent', endTick);
    expect(effects.budgets).toHaveLength(2); expect(effects.budgets.map(x => x.peakReservedBytes)).toEqual([stereo * 2, stereo * 2]);
  });
});
