import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, type AIMuseProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface Preview { key: string; path: string; durationSamples: number; sampleRate: number }
interface ProtocolFixture {
  nativeCall(method: string, params: { action?: string; revision?: number }): Promise<Record<string, unknown>>;
  ensureNativePlayback(): Promise<void>;
  ensurePreviewBuilt(project: AIMuseProject): Promise<Preview>;
  schedulePreviewRefresh(project: AIMuseProject): void;
  previewKey(project: AIMuseProject): string;
  nativePreviewKey?: string;
  nativePreviewProjectId?: string;
}
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }
function protocolReply(method: string, params: { revision?: number }) {
  if (method === 'load-playback') return { loaded: true, graphRevision: params.revision, sampleRate: 48000 };
  return { sample: 0, cpuLoad: 0, xruns: 0 };
}

describe('playback interruption ownership', () => {
  let audio: AudioEngineController; let project: AIMuseProject;
  beforeEach(async () => { audio = new AudioEngineController(); project = createProject('song', 'Playback interruption fixture'); await audio.synchronizeProject(project); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); vi.useRealTimers(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only child marker: no process/device or preview path is opened.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockImplementation(async (method, params) => protocolReply(method, params));
    return { fixture, calls };
  }

  it.each(['stop', 'pause'] as const)('keeps %s authoritative while an earlier Play awaits preparation', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; });
    const start = audio.transport('play'); await wait.ready; await expect(audio.transport(action)).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); wait.release(); await start;
    expect(audio.snapshot()).toMatchObject({ projectId: project.id, status: action === 'stop' ? 'stopped' : 'paused' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

  it.each(['stop', 'pause'] as const)('excludes stale Play acknowledgement and telemetry after %s', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined);
    h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'play') { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.7, xruns: 8 }; } return protocolReply(method, params); });
    const published = vi.fn(); audio.on('transport', published); const start = audio.transport('play'); await wait.ready; await audio.transport(action); const count = published.mock.calls.length; wait.release();
    await expect(start).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); expect(audio.snapshot()).toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused', sample: 0, cpuLoad: 0, xruns: 0 }); expect(published).toHaveBeenCalledTimes(count);
  });

  it.each(['stop', 'pause'] as const)('excludes obsolete native Play failure after %s without degrading the engine', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined);
    h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'play') { wait.started(); await wait.gate; throw new Error('Obsolete native Play failure'); } return protocolReply(method, params); });
    const start = audio.transport('play'); await wait.ready; await audio.transport(action); const status = audio.status(); wait.release(); await expect(start).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); expect(audio.status()).toEqual(status); expect(audio.snapshot().status).toBe(action === 'stop' ? 'stopped' : 'paused');
  });

  it.each(['stop', 'pause'] as const)('keeps %s authoritative over an awaited preview build and permits a later Play', async action => {
    const h = attachProtocol(); const wait = deferred(); const preview = { key: h.fixture.previewKey(project), path: '/injected-playback-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 };
    vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(preview).mockImplementationOnce(async () => { wait.started(); await wait.gate; return preview; });
    const start = audio.transport('play'); await wait.ready; await audio.transport(action); wait.release(); await expect(start).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
    await expect(audio.transport('play')).resolves.toMatchObject({ projectId: project.id, status: 'playing' }); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(1); expect(h.fixture.nativePreviewKey).toBe(preview.key);
  });

  it.each(['stop', 'pause'] as const)('keeps an interrupted preview acknowledgement from restoring ownership after %s', async action => {
    const h = attachProtocol(); const wait = deferred(); let hold = true; const preview = { key: h.fixture.previewKey(project), path: '/injected-playback-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 }; vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(preview);
    h.calls.mockImplementation(async (method, params) => { if (method === 'load-playback' && hold) { hold = false; wait.started(); await wait.gate; } return protocolReply(method, params); });
    const start = audio.transport('play'); await wait.ready; await audio.transport(action); wait.release(); await expect(start).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.fixture.nativePreviewProjectId).toBeUndefined(); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
    await expect(audio.transport('play')).resolves.toMatchObject({ projectId: project.id, status: 'playing' }); expect(h.fixture.nativePreviewKey).toBe(preview.key); expect(h.fixture.nativePreviewProjectId).toBe(project.id);
  });

  it.each(['stop', 'pause'] as const)('lets a newer Play supersede a pending %s acknowledgement', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); await audio.transport('play');
    h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.7, xruns: 8 }; } return protocolReply(method, params); });
    const older = audio.transport(action); await wait.ready; await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing' }); wait.release(); await expect(older).resolves.toMatchObject({ status: 'playing', cpuLoad: 0, xruns: 0 }); expect(audio.snapshot()).toMatchObject({ status: 'playing', cpuLoad: 0, xruns: 0 });
  });

  it('retains diagnostics and native degradation for the current Play failure', async () => {
    const h = attachProtocol(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); h.calls.mockRejectedValueOnce(new Error('Current native Play failure')); await expect(audio.transport('play')).rejects.toThrow('Real-time playback failed: Current native Play failure'); expect(audio.status().driver).toBe('offline'); expect(audio.snapshot().status).toBe('stopped');
  });

  it('does not interrupt pending Play with an invalid Stop request', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const start = audio.transport('play'); await wait.ready;
    await expect(audio.transport('stop', { tick: -1 })).rejects.toThrow('Transport ticks must be nonnegative safe integers'); wait.release(); await expect(start).resolves.toMatchObject({ status: 'playing' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(1);
  });

  it('retains current seek and loop settings when pending Play reaches native dispatch', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const start = audio.transport('play'); await wait.ready;
    await audio.transport('seek', { tick: 1200 }); await audio.transport('loop', { loopEnabled: true, loopStartTick: 960, loopEndTick: 2880 }); wait.release(); await expect(start).resolves.toMatchObject({ status: 'playing', loopEnabled: true, loopStartTick: 960, loopEndTick: 2880 });
    const request = h.calls.mock.calls.find(([method, params]) => method === 'transport' && params.action === 'play')![1]; expect(request).toMatchObject({ tick: 1200, loopEnabled: true, loopStartTick: 960, loopEndTick: 2880 });
  });

  it('preserves closed-project diagnostic precedence for an obsolete native failure', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'play') { wait.started(); await wait.gate; throw new Error('Closed native Play failure'); } return protocolReply(method, params); });
    const start = audio.transport('play').then(() => 'unexpected', cause => cause instanceof Error ? cause.message : String(cause)); await wait.ready; await audio.clearProject(); const status = audio.status(); wait.release(); expect(await start).toBe('The project was closed while audio work was pending.'); expect(audio.status()).toEqual(status); expect(audio.snapshot()).toMatchObject({ projectId: undefined, status: 'stopped' });
  });


  it('applies the same interruption guard to the existing logical record action', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const start = audio.transport('record'); await wait.ready; await audio.transport('stop'); wait.release(); await expect(start).resolves.toMatchObject({ status: 'stopped' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'record')).toHaveLength(0);
  });

  it('excludes an obsolete Stop failure after a newer Play succeeds', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'stop') { wait.started(); await wait.gate; throw new Error('Obsolete Stop failure'); } return protocolReply(method, params); });
    const older = audio.transport('stop'); await wait.ready; await audio.transport('play'); const status = audio.status(); wait.release(); await expect(older).resolves.toMatchObject({ status: 'playing' }); expect(audio.status()).toEqual(status);
  });

  it('keeps the newer Play authoritative over a duplicate waiting start', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined).mockImplementationOnce(async () => { wait.started(); await wait.gate; }); const older = audio.transport('play'); await wait.ready; await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing' }); wait.release(); await expect(older).resolves.toMatchObject({ status: 'playing' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(1);
  });

  it.each(['stop', 'pause'] as const)('excludes an obsolete preview failure after %s', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; throw new Error('Obsolete preview failure'); }); const start = audio.transport('play'); await wait.ready; await audio.transport(action); const status = audio.status(); wait.release(); await expect(start).resolves.toMatchObject({ status: action === 'stop' ? 'stopped' : 'paused' }); expect(audio.status()).toEqual(status); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0);
  });

  it('retains the current preview failure diagnostic without requesting playback', async () => {
    const h = attachProtocol(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Current preview failure')); await expect(audio.transport('play')).rejects.toThrow('Current preview failure'); expect(audio.snapshot().status).toBe('stopped'); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

});
