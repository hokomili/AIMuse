import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface ProtocolFixture {
  nativeCall(method: string, params: { action?: string; tick?: number }): Promise<Record<string, unknown>>;
  ensureNativePlayback(): Promise<void>;
  schedulePreviewRefresh(): void;
}
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }

describe('transport control reply ownership', () => {
  let audio: AudioEngineController;
  beforeEach(async () => { audio = new AudioEngineController(); await audio.synchronizeProject(createProject('song', 'Transport control fixture')); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only child marker. No native process, device or preview file is used.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    vi.spyOn(fixture, 'ensureNativePlayback').mockResolvedValue(undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockResolvedValue({ sample: 0, cpuLoad: 0, xruns: 0 });
    return { fixture, calls };
  }

  it('keeps Stop position authoritative over an earlier Seek reply', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'seek') { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0, xruns: 0 }; });
    const published = vi.fn(); audio.on('transport', published); const old = audio.transport('seek', { tick: 1920 }); await wait.ready; await audio.transport('stop'); const count = published.mock.calls.length; wait.release();
    await expect(old).resolves.toMatchObject({ status: 'stopped', tick: 0, sample: 0, cpuLoad: 0, xruns: 0 }); expect(published).toHaveBeenCalledTimes(count);
  });

  it('retains the newer Seek when old replies arrive out of order', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'seek' && params.tick === 1920) { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0.1, xruns: 1 }; });
    const old = audio.transport('seek', { tick: 1920 }); await wait.ready; await audio.transport('seek', { tick: 960 }); wait.release(); await expect(old).resolves.toMatchObject({ tick: 960, sample: 24000, cpuLoad: 0.1, xruns: 1 });
  });

  it('retains newer loop settings when old replies arrive out of order', async () => {
    const h = attachProtocol(); const wait = deferred(); let first = true; h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'loop' && first) { first = false; wait.started(); await wait.gate; return { sample: 0, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0.1, xruns: 1 }; });
    const old = audio.transport('loop', { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 }); await wait.ready; await audio.transport('loop', { loopEnabled: false, loopStartTick: 300, loopEndTick: 600 }); wait.release(); await expect(old).resolves.toMatchObject({ loopEnabled: false, loopStartTick: 300, loopEndTick: 600, cpuLoad: 0.1, xruns: 1 });
  });

  it.each(['pause', 'stop'] as const)('keeps a later Seek position when an earlier %s acknowledgement settles', async action => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0.1, xruns: 1 }; });
    const old = audio.transport(action); await wait.ready; await audio.transport('seek', { tick: 960 }); wait.release(); await expect(old).resolves.toMatchObject({ status: action === 'pause' ? 'paused' : 'stopped', tick: 960, sample: 24000, cpuLoad: 0.1, xruns: 1 });
  });

  it.each(['seek', 'loop'] as const)('ignores an obsolete %s error without degrading the current engine', async action => {
    const h = attachProtocol(); const wait = deferred(); let first = true; h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action && first) { first = false; wait.started(); await wait.gate; throw new Error('Obsolete control failure'); } return { sample: 0 }; });
    const old = audio.transport(action, action === 'seek' ? { tick: 1920 } : { loopEnabled: true }); await wait.ready; await audio.transport(action, action === 'seek' ? { tick: 960 } : { loopEnabled: false }); const status = audio.status(); const current = audio.snapshot(); wait.release(); await expect(old).resolves.toEqual(current); expect(audio.status()).toEqual(status);
  });

  it.each(['seek', 'loop'] as const)('preserves current %s failure fallback and applied control intent', async action => {
    const h = attachProtocol(); h.calls.mockRejectedValueOnce(new Error('Current control failure')); await expect(audio.transport(action, action === 'seek' ? { tick: 960 } : { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 })).resolves.toMatchObject(action === 'seek' ? { tick: 960, sample: 24000 } : { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 }); expect(audio.status().driver).toBe('offline'); expect(audio.status().message).toContain('Current control failure');
  });

  it('keeps Pause position authoritative over an earlier Seek reply', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'seek') { wait.started(); await wait.gate; return { sample: 48000 }; } return { sample: 12000 }; });
    const old = audio.transport('seek', { tick: 1920 }); await wait.ready; await audio.transport('pause'); wait.release(); await expect(old).resolves.toMatchObject({ status: 'paused', tick: 480, sample: 12000 });
  });

  it('keeps independent loop edits across Stop without restoring old telemetry', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'loop') { wait.started(); await wait.gate; return { sample: 0, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0.1, xruns: 1 }; });
    const old = audio.transport('loop', { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 }); await wait.ready; await audio.transport('stop'); expect(h.calls.mock.calls.find(([method, params]) => method === 'transport' && params.action === 'stop')![1]).toMatchObject({ loopEnabled: true, loopStartTick: 100, loopEndTick: 200 }); wait.release(); await expect(old).resolves.toMatchObject({ status: 'stopped', tick: 0, loopEnabled: true, loopStartTick: 100, loopEndTick: 200, cpuLoad: 0.1, xruns: 1 });
  });

  it('keeps independent Seek position across a later loop edit without old telemetry', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'seek') { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0, cpuLoad: 0.1, xruns: 1 }; });
    const old = audio.transport('seek', { tick: 960 }); await wait.ready; await audio.transport('loop', { loopEnabled: true }); wait.release(); await expect(old).resolves.toMatchObject({ tick: 960, sample: 24000, loopEnabled: true, cpuLoad: 0.1, xruns: 1 });
  });

  it.each(['seek', 'loop'] as const)('does not retire pending %s with invalid control admission', async action => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async () => { wait.started(); await wait.gate; return { sample: 0 }; });
    const old = audio.transport(action, action === 'seek' ? { tick: 960 } : { loopEnabled: true }); await wait.ready; await expect(audio.transport(action, action === 'seek' ? { tick: -1 } : { loopEnabled: 'bad' as unknown as boolean })).rejects.toThrow(); wait.release(); await expect(old).resolves.toMatchObject(action === 'seek' ? { tick: 960 } : { loopEnabled: true });
  });

  it.each(['seek', 'loop'] as const)('retires old %s replies across a committed project A/B/A round trip', async action => {
    const original = createProject('song', 'Transport original'); await audio.synchronizeProject(original); const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'prepare-project') return { prepared: true, graphRevision: (params as { revision?: number }).revision }; if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.8, xruns: 9 }; } return { sample: 0 }; });
    const old = audio.transport(action, action === 'seek' ? { tick: 1920 } : { loopEnabled: true }); await wait.ready; await audio.synchronizeProject(createProject('song', 'Transport other')); await audio.synchronizeProject(original); const current = audio.snapshot(); wait.release(); await expect(old).resolves.toEqual(current); expect(audio.snapshot()).toEqual(current);
  });

  it('keeps current controls through same-owner revision replacement', async () => {
    const original = createProject('song', 'Same owner controls'); await audio.synchronizeProject(original); const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'prepare-project') return { prepared: true, graphRevision: (params as { revision?: number }).revision }; if (method === 'transport' && params.action === 'seek') { wait.started(); await wait.gate; } return { sample: 0 }; });
    const old = audio.transport('seek', { tick: 960 }); await wait.ready; const edited = structuredClone(original); edited.revision++; edited.tempoEvents[edited.tempoOrder[0]].bpm = 60; await audio.synchronizeProject(edited); wait.release(); await expect(old).resolves.toMatchObject({ projectId: original.id, graphRevision: edited.revision, tick: 960, sample: 48000 });
  });

  it.each(['seek', 'loop'] as const)('preserves last-close diagnostic precedence for pending %s', async action => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; throw new Error('Closed control failure'); } return { sample: 0 }; });
    const old = audio.transport(action).then(() => 'unexpected', cause => cause instanceof Error ? cause.message : String(cause)); await wait.ready; await audio.clearProject(); const status = audio.status(); wait.release(); expect(await old).toBe('The project was closed while audio work was pending.'); expect(audio.status()).toEqual(status);
  });

  it('composes a partial loop edit from the earlier admitted range while its reply waits', async () => {
    const h = attachProtocol(); const wait = deferred(); let first = true; h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'loop' && first) { first = false; wait.started(); await wait.gate; } return { sample: 0 }; });
    const old = audio.transport('loop', { loopEnabled: true, loopStartTick: 100, loopEndTick: 200 }); await wait.ready; await expect(audio.transport('loop', { loopStartTick: 300 })).resolves.toMatchObject({ loopEnabled: true, loopStartTick: 300, loopEndTick: 301 }); wait.release(); await expect(old).resolves.toMatchObject({ loopEnabled: true, loopStartTick: 300, loopEndTick: 301 });
    expect(h.calls.mock.calls.filter(([method]) => method === 'transport')[1][1]).toMatchObject({ loopEnabled: true, loopStartTick: 300, loopEndTick: 301 });
  });

  it('carries an admitted Seek into a subsequent Play while the Seek reply waits', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'seek') { wait.started(); await wait.gate; } return { sample: 0 }; });
    const old = audio.transport('seek', { tick: 960 }); await wait.ready; await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing', tick: 960, sample: 24000 }); expect(h.calls.mock.calls.find(([method, params]) => method === 'transport' && params.action === 'play')![1]).toMatchObject({ tick: 960, sample: 24000 }); wait.release(); await expect(old).resolves.toMatchObject({ status: 'playing', tick: 960, sample: 24000 });
  });
});
