import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, type AIMuseProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface Preview { key: string; path: string; durationSamples: number; sampleRate: number }
interface ProtocolFixture {
  nativeCall(method: string, params: { action?: string; revision?: number }): Promise<Record<string, unknown>>;
  ensureNativePlayback(): Promise<void>;
  ensurePreviewBuilt(project: AIMuseProject): Promise<Preview>;
  schedulePreviewRefresh(project: AIMuseProject): void;
  drainPreviewRefresh(): Promise<void>;
  previewKey(project: AIMuseProject): string;
  nativePreviewKey?: string;
  nativePreviewProjectId?: string;
}
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }

describe('background playback refresh ownership', () => {
  let audio: AudioEngineController; let project: AIMuseProject;
  beforeEach(async () => { audio = new AudioEngineController(); project = createProject('song', 'Playback refresh fixture'); await audio.synchronizeProject(project); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); vi.useRealTimers(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only marker and unopened path: no native process/device/media is used.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'ensureNativePlayback').mockResolvedValue(undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockImplementation(async (method, params) => method === 'prepare-project' ? { prepared: true, graphRevision: params.revision } : method === 'load-playback' ? { loaded: true, graphRevision: params.revision, sampleRate: 48000 } : { sample: 0, cpuLoad: 0, xruns: 0 });
    const preview = { key: fixture.previewKey(project), path: '/injected-refresh-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 };
    return { fixture, calls, preview };
  }
  function refresh(fixture: ProtocolFixture) { fixture.schedulePreviewRefresh(project); return fixture.drainPreviewRefresh(); }

  it.each(['stop', 'pause', 'play'] as const)('ignores an earlier refresh render failure after newer %s intent', async action => {
    const h = attachProtocol(); await audio.transport('play'); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; throw new Error('Obsolete refresh render failure'); });
    const statuses = vi.fn(); audio.on('status', statuses); const older = refresh(h.fixture); await wait.ready; await audio.transport(action); const current = audio.snapshot(); const status = audio.status(); const calls = h.calls.mock.calls.length; statuses.mockClear(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(h.calls).toHaveBeenCalledTimes(calls); expect(statuses).not.toHaveBeenCalled();
  });

  it.each(['stop', 'pause', 'play'] as const)('keeps newer %s intent authoritative over a successful old refresh build', async action => {
    const h = attachProtocol(); await audio.transport('play'); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; return h.preview; });
    const older = refresh(h.fixture); await wait.ready; await audio.transport(action); const current = audio.snapshot(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(h.fixture.nativePreviewKey).toBeUndefined();
  });

  it.each(['success', 'failure'] as const)('keeps Stop and preview ownership across an old load %s', async outcome => {
    const h = attachProtocol(); await audio.transport('play'); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(h.preview); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'load-playback') { wait.started(); await wait.gate; if (outcome === 'failure') throw new Error('Obsolete refresh load failure'); return { loaded: true, graphRevision: params.revision, sampleRate: 48000 }; } return { sample: 0 }; });
    const older = refresh(h.fixture); await wait.ready; await audio.transport('stop'); const current = audio.snapshot(); const status = audio.status(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(h.fixture.nativePreviewKey).toBeUndefined();
  });

  it.each(['play', 'record'] as const)('pauses current %s playback and reports a current render failure', async action => {
    const h = attachProtocol(); await audio.transport(action); const before = audio.status(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Current refresh render failure')); const statuses = vi.fn(); audio.on('status', statuses); await refresh(h.fixture); expect(audio.snapshot().status).toBe('paused'); expect(audio.status().message).toContain('Current refresh render failure'); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'pause')).toHaveLength(1); expect(statuses.mock.calls).toEqual([[before], [audio.status()]]);
  });

  it.each(['stopped', 'paused'] as const)('retains %s status for current prewarm failure without an unnecessary Pause', async status => {
    const h = attachProtocol(); if (status === 'paused') await audio.transport('pause'); const before = h.calls.mock.calls.length; vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Current prewarm failure')); await refresh(h.fixture); expect(audio.snapshot().status).toBe(status); expect(audio.status().message).toContain('Current prewarm failure'); expect(h.calls).toHaveBeenCalledTimes(before);
  });

  it.each(['stop', 'play'] as const)('does not publish refresh failure after newer %s interrupts its protective Pause', async action => {
    const h = attachProtocol(); await audio.transport('play'); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Earlier refresh failure')); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'pause') { wait.started(); await wait.gate; } return { sample: 0 }; });
    const statuses = vi.fn(); audio.on('status', statuses); const older = refresh(h.fixture); await wait.ready; await audio.transport(action); const current = audio.snapshot(); const status = audio.status(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(statuses).not.toHaveBeenCalled();
  });

  it('preserves a current refresh through independent Seek and Loop requests', async () => {
    const h = attachProtocol(); await audio.transport('play'); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; return h.preview; }); const older = refresh(h.fixture); await wait.ready; await audio.transport('seek', { tick: 960 }); await audio.transport('loop', { loopEnabled: true }); wait.release(); await older;
    expect(audio.snapshot()).toMatchObject({ status: 'playing', tick: 960, loopEnabled: true }); expect(h.fixture.nativePreviewKey).toBe(h.preview.key); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(1);
  });

  it.each(['success', 'failure'] as const)('preserves queued intent when Stop precedes the refresh drain (%s)', async outcome => {
    const h = attachProtocol(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { if (outcome === 'failure') throw new Error('Queued obsolete failure'); return h.preview; }); h.fixture.schedulePreviewRefresh(project); await audio.transport('stop'); const current = audio.snapshot(); const status = audio.status(); await h.fixture.drainPreviewRefresh(); expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0);
  });

  it.each(['revision', 'replacement', 'close'] as const)('ignores old refresh failure after project %s', async change => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; throw new Error('Old project refresh failure'); }); const older = refresh(h.fixture); await wait.ready;
    if (change === 'close') await audio.clearProject(); else { const next = change === 'revision' ? structuredClone(project) : createProject('song', 'Refresh other'); next.revision++; await audio.synchronizeProject(next); }
    const current = audio.snapshot(); const status = audio.status(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status);
  });

  it('preserves obsolete queued intent when the running refresh reschedules it', async () => {
    vi.useFakeTimers(); const h = attachProtocol(); const wait = deferred(); const build = vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Obsolete queued failure')).mockImplementationOnce(async () => { wait.started(); await wait.gate; return h.preview; });
    const first = refresh(h.fixture); await wait.ready; h.fixture.schedulePreviewRefresh(project); await audio.transport('stop'); const current = audio.snapshot(); const status = audio.status(); wait.release(); await first; await vi.advanceTimersByTimeAsync(75);
    expect(build).toHaveBeenCalledTimes(2); expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0);
  });

  it('permits a newly queued current prewarm after an older refresh is stopped', async () => {
    vi.useFakeTimers(); const h = attachProtocol(); const wait = deferred(); const build = vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(h.preview).mockImplementationOnce(async () => { wait.started(); await wait.gate; return h.preview; });
    const first = refresh(h.fixture); await wait.ready; await audio.transport('stop'); h.fixture.schedulePreviewRefresh(project); wait.release(); await first; await vi.advanceTimersByTimeAsync(75);
    expect(build).toHaveBeenCalledTimes(2); expect(audio.snapshot().status).toBe('stopped'); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(1); expect(h.fixture.nativePreviewKey).toBe(h.preview.key);
  });

  it('ignores refresh failure during engine shutdown', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; throw new Error('Shutdown refresh failure'); }); const older = refresh(h.fixture); await wait.ready; Object.assign(audio, { nativeStopping: true }); const current = audio.snapshot(); const status = audio.status(); wait.release(); await older; expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(h.calls).not.toHaveBeenCalled();
  });

  it('retains current native load diagnostics and protective Pause', async () => {
    const h = attachProtocol(); await audio.transport('play'); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(h.preview); h.calls.mockImplementation(async (method) => { if (method === 'load-playback') throw new Error('Current refresh load failure'); return { sample: 0 }; }); await refresh(h.fixture); expect(audio.snapshot().status).toBe('paused'); expect(audio.status().message).toContain('Current refresh load failure'); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'pause')).toHaveLength(1);
  });

  it('settles quietly when last close interrupts the protective Pause', async () => {
    const h = attachProtocol(); await audio.transport('play'); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockRejectedValue(new Error('Closed refresh failure')); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'pause') { wait.started(); await wait.gate; } return { sample: 0 }; }); const statuses = vi.fn(); audio.on('status', statuses); const older = refresh(h.fixture); await wait.ready; await audio.clearProject(); const current = audio.snapshot(); const status = audio.status(); wait.release(); await expect(older).resolves.toBeUndefined(); expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status); expect(statuses).not.toHaveBeenCalled();
  });
});
