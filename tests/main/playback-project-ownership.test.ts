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
  if (method === 'prepare-project') return { prepared: true, graphRevision: params.revision };
  if (method === 'commit-project') return { committed: true, graphRevision: params.revision };
  if (method === 'load-playback') return { loaded: true, graphRevision: params.revision, sampleRate: 48000 };
  return { sample: 0, cpuLoad: 0, xruns: 0 };
}

describe('playback committed-project ownership', () => {
  let audio: AudioEngineController; let project: AIMuseProject; let other: AIMuseProject;
  beforeEach(async () => { audio = new AudioEngineController(); project = createProject('song', 'Original playback owner'); other = createProject('song', 'Replacement playback owner'); await audio.synchronizeProject(project); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only child marker: no process/device or preview path is opened.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockImplementation(async (method, params) => protocolReply(method, params)); return { fixture, calls };
  }

  it.each(['switch', 'round trip'] as const)('keeps the committed stopped reset authoritative after a pending Play and %s', async destination => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const start = audio.transport('play'); await wait.ready;
    await audio.synchronizeProject(other); if (destination === 'round trip') await audio.synchronizeProject(project); const owner = destination === 'round trip' ? project : other; expect(audio.snapshot()).toMatchObject({ projectId: owner.id, status: 'stopped' }); wait.release(); await expect(start).resolves.toMatchObject({ projectId: owner.id, status: 'stopped' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

  it('retains pending playback across an ordinary same-project revision update', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const start = audio.transport('play'); await wait.ready; const next = structuredClone(project); next.revision++; await audio.synchronizeProject(next); wait.release(); await expect(start).resolves.toMatchObject({ projectId: project.id, graphRevision: next.revision, status: 'playing' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(1);
  });

  it.each(['play', 'pause', 'stop'] as const)('excludes an old %s reply and telemetry after a different graph commits', async action => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.7, xruns: 8 }; } return protocolReply(method, params); });
    const published = vi.fn(); audio.on('transport', published); const old = audio.transport(action); await wait.ready;
    expect(published.mock.calls.map(([state]) => ({ projectId: state.projectId, status: state.status }))).toEqual(action === 'play' ? [] : [{ projectId: project.id, status: action === 'pause' ? 'paused' : 'stopped' }]);
    await audio.synchronizeProject(other); published.mockClear(); wait.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped', cpuLoad: 0, xruns: 0 }); expect(audio.snapshot()).toMatchObject({ projectId: other.id, status: 'stopped', sample: 0, cpuLoad: 0, xruns: 0 }); expect(published).not.toHaveBeenCalled();
  });

  it('excludes an old native error without degrading the replacement owner', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'play') { wait.started(); await wait.gate; throw new Error('Old owner Play failed'); } return protocolReply(method, params); }); const old = audio.transport('play'); await wait.ready; await audio.synchronizeProject(other); const status = audio.status(); wait.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped' }); expect(audio.status()).toEqual(status);
  });

  it('excludes an old owner preview build before installation and playback', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async p => { wait.started(); await wait.gate; return { key: h.fixture.previewKey(p), path: '/injected-owner-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 }; }); const old = audio.transport('play'); await wait.ready; await audio.synchronizeProject(other); wait.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped' }); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

  it('excludes an old preview acknowledgement and permits replacement-owner playback', async () => {
    const h = attachProtocol(); const wait = deferred(); let hold = true; vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async p => ({ key: h.fixture.previewKey(p), path: '/injected-owner-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 })); h.calls.mockImplementation(async (method, params) => { if (method === 'load-playback' && hold) { hold = false; wait.started(); await wait.gate; } return protocolReply(method, params); }); const old = audio.transport('play'); await wait.ready; await audio.synchronizeProject(other); wait.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped' }); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.fixture.nativePreviewProjectId).toBeUndefined();
    await expect(audio.transport('play')).resolves.toMatchObject({ projectId: other.id, status: 'playing' }); expect(h.fixture.nativePreviewProjectId).toBe(other.id); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(other));
  });

  it('retains playback admission when another graph is only prepared and aborted', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const old = audio.transport('play'); await wait.ready; await audio.prepareProject(other); await audio.abortPreparedProject(other); wait.release(); await expect(old).resolves.toMatchObject({ projectId: project.id, status: 'playing' });
  });

  it('retains the stopped replacement and existing fallback after a native commit error', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); h.calls.mockImplementation(async (method, params) => { if (method === 'commit-project') throw new Error('Replacement commit unavailable'); return protocolReply(method, params); }); const old = audio.transport('play'); await wait.ready; await audio.synchronizeProject(other); const status = audio.status(); expect(status.driver).toBe('offline'); wait.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped' }); expect(audio.status()).toEqual(status); await expect(audio.transport('play')).resolves.toMatchObject({ projectId: other.id, status: 'playing' });
  });

  it('excludes an earlier start while replacement commit acknowledgement is pending', async () => {
    const h = attachProtocol(); const preparation = deferred(); const commit = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { preparation.started(); await preparation.gate; }); h.calls.mockImplementation(async (method, params) => { if (method === 'commit-project') { commit.started(); await commit.gate; } return protocolReply(method, params); }); const old = audio.transport('play'); await preparation.ready; const changed = audio.synchronizeProject(other); await commit.ready; preparation.release();
    try { await expect(old).resolves.toMatchObject({ projectId: project.id, status: 'stopped' }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0); } finally { commit.release(); await changed; } expect(audio.snapshot()).toMatchObject({ projectId: other.id, status: 'stopped' });
  });

  it.each(['play', 'record'] as const)('rejects new %s admission while the committed owner is changing and permits retry', async action => {
    const h = attachProtocol(); const commit = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined); let hold = true; h.calls.mockImplementation(async (method, params) => { if (method === 'commit-project' && hold) { hold = false; commit.started(); await commit.gate; } return protocolReply(method, params); }); const changed = audio.synchronizeProject(other); await commit.ready;
    try { await expect(audio.transport(action)).rejects.toThrow('playback project is changing'); } finally { commit.release(); await changed; } await expect(audio.transport('play')).resolves.toMatchObject({ projectId: other.id, status: 'playing' });
  });


  it('does not retire pending playback when a replacement commit fails admission', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; }); const old = audio.transport('play'); await wait.ready; await expect(audio.commitPreparedProject(other)).rejects.toThrow('No matching prepared audio graph'); wait.release(); await expect(old).resolves.toMatchObject({ projectId: project.id, status: 'playing' });
  });


  it.each(['pause', 'stop'] as const)('retires %s admitted during replacement before its late acknowledgement', async action => {
    const h = attachProtocol(); const commit = deferred(); const transport = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'commit-project') { commit.started(); await commit.gate; } if (method === 'transport' && params.action === action) { transport.started(); await transport.gate; return { sample: 48000, cpuLoad: 0.7, xruns: 8 }; } return protocolReply(method, params); }); const changed = audio.synchronizeProject(other); await commit.ready; const old = audio.transport(action); await transport.ready; commit.release(); await changed; transport.release(); await expect(old).resolves.toMatchObject({ projectId: other.id, status: 'stopped', sample: 0, cpuLoad: 0, xruns: 0 }); expect(audio.snapshot()).toMatchObject({ projectId: other.id, status: 'stopped', cpuLoad: 0, xruns: 0 });
  });

});
