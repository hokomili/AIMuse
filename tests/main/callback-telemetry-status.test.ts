import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AudioEngineController, type AudioEngineStatus } from '../../src/main/audio-engine';
import { captureNativeCallbackTelemetry } from '../../src/main/audio-telemetry';
import { AudioCallbackTelemetrySchema } from '../../src/common/audio-callback-telemetry';

const effects = vi.hoisted(() => ({ nativeStarts: 0 }));
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => { effects.nativeStarts++; throw new Error('Native startup is outside this focused check.'); }) }));

type Controlled = {
  native?: ChildProcessWithoutNullStreams; nativeStopping: boolean; statusValue: AudioEngineStatus; projectLifetime: object;
  nativeCall(method: string, params: unknown, timeout?: number): Promise<unknown>;
  handleNativeLine(line: string): void;
};
const runRoot = process.env.AIMUSE_TELEMETRY_RUN_ROOT;
if (!runRoot) throw new Error('This focused check requires its explicit owned run root.');
const root: string = runRoot;
const files: { path: string; bytes: number; sha256: string }[] = [];
let controllers: ReturnType<typeof buildHarness>[] = [];
function child() {
  const value = { exitCode: null as number | null, killed: false, privateCanary: 'controlled-child-not-exposed', kill: vi.fn(() => { value.killed = true; return true; }) };
  return value;
}
function buildHarness(packet: Record<string, unknown> = { sample: 0, cpuLoad: 0.125, xruns: 7 }) {
  const engine = new AudioEngineController(undefined, 'callback-telemetry-check', join(root, 'unused-playback'));
  const controlled = engine as unknown as Controlled, native = child();
  controlled.native = native as unknown as ChildProcessWithoutNullStreams;
  controlled.statusValue = { ...engine.status(), mode: 'native', connected: true, driver: 'coreaudio', effectivePlaybackMode: 'shared' };
  const rpc = vi.fn<Controlled['nativeCall']>().mockResolvedValue(packet); controlled.nativeCall = rpc;
  const render = vi.spyOn(engine, 'render').mockImplementation(async () => { throw new Error('Rendering is outside this focused check.'); });
  return { engine, controlled, native, rpc, render };
}
function harness(packet?: Record<string, unknown>) { const value = buildHarness(packet); controllers.push(value); return value; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => { controllers = []; effects.nativeStarts = 0; vi.mocked(spawn).mockClear(); });
afterEach(() => {
  const name = expect.getState().currentTestName ?? 'unnamed';
  const path = join(root, 'profile', createHash('sha256').update(name).digest('hex').slice(0, 24) + '.json');
  mkdirSync(join(root, 'profile'), { recursive: true });
  const value = { qualification: 'Actual host/controller and strict DTO with controlled child/RPC only. No native process, render, graph, device or product-file effect.', name, nativeStarts: effects.nativeStarts, controllers: controllers.map(h => ({ status: h.engine.status(), legacy: h.engine.snapshot(), controlledRequests: h.rpc.mock.calls, renders: h.render.mock.calls.length, fakeChildKills: h.native.kill.mock.calls.length })) };
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  const bytes = readFileSync(path); files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  expect(effects.nativeStarts).toBe(0); expect(spawn).not.toHaveBeenCalled();
  for (const h of controllers) expect(h.render).not.toHaveBeenCalled();
});
afterAll(() => {
  writeFileSync(join(root, 'callback-host-profile-subjects.json'), JSON.stringify({ qualification: 'Explicit new owned output inventory, no directory discovery or native acceptance.', files }, null, 2) + '\n', { flag: 'wx' });
});

describe('service callback status observation', () => {
  it('publishes an explicitly reported pair without inventing an initial measurement', async () => {
    const h = harness(); const before = h.engine.status(); const transport = await h.engine.transport('pause');
    expect(h.rpc).toHaveBeenCalledTimes(1); expect(transport.cpuLoad).toBe(0.125); expect(transport.xruns).toBe(7);
    expect(before).not.toHaveProperty('callbackTelemetry');
    expect(h.engine.status()).toHaveProperty('callbackTelemetry', { version: 1, cpuLoad: 0.125, deadlineOverruns: 7 });
  });
  it('distinguishes an explicitly reported zero from omitted legacy fields', async () => {
    const known = harness({ sample: 0, cpuLoad: 0, xruns: 0 }), missing = harness({ sample: 0 });
    await known.engine.transport('pause'); await missing.engine.transport('pause');
    expect(known.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0, deadlineOverruns: 0 });
    expect(missing.engine.status()).not.toHaveProperty('callbackTelemetry');
    expect(missing.engine.snapshot().cpuLoad).toBe(0); expect(missing.engine.snapshot().xruns).toBe(0);
  });
  it('retains the last explicit report when that same helper omits a later pair', async () => {
    const h = harness(); await h.engine.transport('pause'); h.rpc.mockResolvedValueOnce({ sample: 0 }); await h.engine.transport('pause');
    expect(h.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.125, deadlineOverruns: 7 });
    expect(h.engine.snapshot().cpuLoad).toBe(0.125); expect(h.rpc).toHaveBeenCalledTimes(2);
  });
  it('detaches public status and observer payloads from the authoritative observation', async () => {
    const h = harness(); h.engine.on('status', (status: AudioEngineStatus) => { if (status.callbackTelemetry) status.callbackTelemetry.cpuLoad = 999; });
    await h.engine.transport('pause'); const observed = h.engine.status();
    observed.callbackTelemetry!.cpuLoad = 17; observed.callbackTelemetry!.deadlineOverruns = 19;
    expect(h.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.125, deadlineOverruns: 7 });
    expect(h.engine.snapshot().cpuLoad).toBe(0.125);
    expect(JSON.stringify(h.engine.status())).not.toContain('controlled-child-not-exposed');
  });
  it('does not turn an assigned status DTO into an accepted callback report', () => {
    const h = harness(); h.controlled.statusValue = { ...h.controlled.statusValue, callbackTelemetry: { version: 1, cpuLoad: 0.5, deadlineOverruns: 2 } };
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry'); expect(h.rpc).not.toHaveBeenCalled();
  });
  it('ignores unsolicited transport and xrun data for the new callback observation', async () => {
    const h = harness(); h.controlled.handleNativeLine(JSON.stringify({ event: 'transport', state: { callbackTelemetry: { version: 1, cpuLoad: 0.5, deadlineOverruns: 100 } } }));
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry');
    await h.engine.transport('pause'); h.controlled.handleNativeLine(JSON.stringify({ event: 'xrun', count: 13 }));
    expect(h.engine.snapshot().xruns).toBe(13); expect(h.engine.status().callbackTelemetry?.deadlineOverruns).toBe(7);
  });
  it('retires a replaced child observation and admits a new child report independently', async () => {
    const h = harness(); await h.engine.transport('pause');
    h.controlled.native = child() as unknown as ChildProcessWithoutNullStreams;
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry');
    h.rpc.mockResolvedValueOnce({ sample: 0, cpuLoad: 0.75, xruns: 2 }); await h.engine.transport('pause');
    expect(h.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.75, deadlineOverruns: 2 });
  });
  it.each(['exited', 'killed', 'stopping', 'offline', 'disconnected'] as const)('withholds an observation for a %s helper', async condition => {
    const h = harness(); await h.engine.transport('pause');
    if (condition === 'exited') h.native.exitCode = 0;
    if (condition === 'killed') h.native.killed = true;
    if (condition === 'stopping') h.controlled.nativeStopping = true;
    if (condition === 'offline') h.controlled.statusValue.driver = 'offline';
    if (condition === 'disconnected') h.controlled.statusValue.connected = false;
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry'); expect(h.engine.snapshot().cpuLoad).toBe(0.125);
  });
  it('clears only the new observation on host stop without starting a shutdown helper', async () => {
    const h = harness(); const updates: AudioEngineStatus[] = []; h.engine.on('status', status => updates.push(status));
    await h.engine.transport('pause'); h.controlled.native = undefined; await h.engine.stop();
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry'); expect(updates.at(-1)).not.toHaveProperty('callbackTelemetry');
    expect(h.engine.snapshot().cpuLoad).toBe(0.125); expect(h.engine.snapshot().xruns).toBe(7); expect(h.rpc).toHaveBeenCalledTimes(1);
  });
  it('clears the observation when the existing native failure path degrades', async () => {
    const h = harness(); await h.engine.transport('pause'); h.controlled.handleNativeLine('not-json');
    expect(h.engine.status().mode).toBe('fallback'); expect(h.engine.status()).not.toHaveProperty('callbackTelemetry');
    expect(h.native.kill).toHaveBeenCalledTimes(1); expect(h.engine.snapshot().cpuLoad).toBe(0.125);
  });
  it('does not reject an acknowledged transport command when a status observer throws', async () => {
    const h = harness(); h.engine.on('status', () => { throw new Error('Controlled read-only observer fault.'); });
    const result = await h.engine.transport('pause');
    expect(result.status).toBe('paused'); expect(result.cpuLoad).toBe(0.125); expect(h.engine.status().callbackTelemetry?.deadlineOverruns).toBe(7);
  });
  it('excludes an older non-superseded seek report through the existing telemetry intent', async () => {
    const h = harness(), first = deferred<unknown>();
    h.rpc.mockImplementationOnce(() => first.promise).mockResolvedValueOnce({ sample: 0, cpuLoad: 0.75, xruns: 9 });
    const old = h.engine.transport('seek', { tick: 1 }); await h.engine.transport('loop', { loopEnabled: true });
    first.resolve({ sample: 0, cpuLoad: 1.25, xruns: 3 }); await old;
    expect(h.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.75, deadlineOverruns: 9 });
    expect(h.engine.snapshot().cpuLoad).toBe(0.75); expect(h.rpc).toHaveBeenCalledTimes(2);
  });
  it('excludes a superseded pause continuation after a newer stop report', async () => {
    const h = harness(), first = deferred<unknown>();
    h.rpc.mockImplementationOnce(() => first.promise).mockResolvedValueOnce({ sample: 0, cpuLoad: 0.25, xruns: 8 });
    const old = h.engine.transport('pause'); await h.engine.transport('stop');
    first.resolve({ sample: 0, cpuLoad: 1.25, xruns: 3 }); await old;
    expect(h.engine.status().callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.25, deadlineOverruns: 8 }); expect(h.engine.snapshot().status).toBe('stopped');
  });
  it('withholds a response after the existing project lifetime is retired', async () => {
    const h = harness(), pending = deferred<unknown>(); h.rpc.mockImplementationOnce(() => pending.promise);
    const old = h.engine.transport('pause'); h.controlled.projectLifetime = {};
    pending.resolve({ sample: 0, cpuLoad: 0.5, xruns: 2 });
    await expect(old).rejects.toThrow(/project|changed/i); expect(h.engine.status()).not.toHaveProperty('callbackTelemetry'); expect(h.engine.snapshot().cpuLoad).toBe(0);
  });
  it('preserves legacy fields but withholds a response from a replaced child', async () => {
    const h = harness(), pending = deferred<unknown>(); h.rpc.mockImplementationOnce(() => pending.promise);
    const old = h.engine.transport('pause'); h.controlled.native = child() as unknown as ChildProcessWithoutNullStreams;
    pending.resolve({ sample: 0, cpuLoad: 0.5, xruns: 2 }); await old;
    expect(h.engine.snapshot().cpuLoad).toBe(0.5); expect(h.engine.snapshot().xruns).toBe(2); expect(h.engine.status()).not.toHaveProperty('callbackTelemetry');
  });
  it('withholds a late pair while shutdown is already in progress', async () => {
    const h = harness(), pending = deferred<unknown>(); h.rpc.mockImplementationOnce(() => pending.promise);
    const old = h.engine.transport('pause'); h.controlled.nativeStopping = true; pending.resolve({ sample: 0, cpuLoad: 0.5, xruns: 2 }); await old;
    expect(h.engine.status()).not.toHaveProperty('callbackTelemetry'); expect(h.engine.snapshot().cpuLoad).toBe(0.5);
  });
  it('reads and serializes a report without another native request or render', async () => {
    const h = harness(); await h.engine.transport('pause');
    for (let index = 0; index < 8; index++) expect(JSON.parse(JSON.stringify(h.engine.status())).callbackTelemetry).toEqual({ version: 1, cpuLoad: 0.125, deadlineOverruns: 7 });
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('explicit pair capture and strict downstream DTO', () => {
  it('omits an absent legacy pair and detaches exact finite report values', () => {
    expect(captureNativeCallbackTelemetry({})).toBeUndefined();
    const input = { cpuLoad: Number.MAX_VALUE, xruns: Number.MAX_SAFE_INTEGER }; const result = captureNativeCallbackTelemetry(input);
    input.cpuLoad = 0; input.xruns = 0;
    expect(result).toEqual({ version: 1, cpuLoad: Number.MAX_VALUE, deadlineOverruns: Number.MAX_SAFE_INTEGER });
    expect(AudioCallbackTelemetrySchema.safeParse(result).success).toBe(true);
  });
  it.each([
    { label: 'missing load', input: { xruns: 2 } }, { label: 'missing count', input: { cpuLoad: 0.5 } },
    { label: 'negative load', input: { cpuLoad: -0.1, xruns: 2 } }, { label: 'NaN load', input: { cpuLoad: Number.NaN, xruns: 2 } },
    { label: 'infinite load', input: { cpuLoad: Infinity, xruns: 2 } }, { label: 'string load', input: { cpuLoad: '0.5', xruns: 2 } },
    { label: 'fractional count', input: { cpuLoad: 0.5, xruns: 1.5 } }, { label: 'negative count', input: { cpuLoad: 0.5, xruns: -1 } },
    { label: 'unsafe count', input: { cpuLoad: 0.5, xruns: Number.MAX_SAFE_INTEGER + 1 } }, { label: 'NaN count', input: { cpuLoad: 0.5, xruns: Number.NaN } },
    { label: 'infinite count', input: { cpuLoad: 0.5, xruns: Infinity } }, { label: 'string count', input: { cpuLoad: 0.5, xruns: '2' } },
  ])('refuses $label without inventing a usable report', ({ input }) => { expect(() => captureNativeCallbackTelemetry(input)).toThrow(/invalid callback/); });
  it.each([
    { label: 'future version', input: { version: 2, cpuLoad: 0.5, deadlineOverruns: 2 } },
    { label: 'missing version', input: { cpuLoad: 0.5, deadlineOverruns: 2 } },
    { label: 'extra authority field', input: { version: 1, cpuLoad: 0.5, deadlineOverruns: 2, path: 'file:///inert-never-opened' } },
    { label: 'fractional deadline', input: { version: 1, cpuLoad: 0.5, deadlineOverruns: 2.5 } },
    { label: 'infinite downstream load', input: { version: 1, cpuLoad: Infinity, deadlineOverruns: 2 } },
    { label: 'unsafe downstream deadline', input: { version: 1, cpuLoad: 0.5, deadlineOverruns: Number.MAX_SAFE_INTEGER + 1 } },
  ])('withholds a strict DTO with $label', ({ input }) => { expect(AudioCallbackTelemetrySchema.safeParse(input).success).toBe(false); });
});
