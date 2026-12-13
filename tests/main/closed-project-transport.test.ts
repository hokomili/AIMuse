import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIMuseProject } from '@aimuse/core';
import { saveProjectFolder } from '../../src/main/persistence';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('closed-project transport ownership', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-closed-project-transport-')); audio = new AudioEngineController(); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); vi.useRealTimers(); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  it('stops and releases a closed graph when no open project remains', async () => {
    const shutdown = vi.spyOn(audio, 'stop'); const beforeStatus = audio.status();
    const id = projects.getActiveProjectId()!; await audio.transport('play'); expect(await projects.close(id, true)).toEqual({ closed: true }); const workspace = projects.snapshot();
    expect({ projects: workspace.projects.length, selected: workspace.activeProjectId, graph: workspace.transport.projectId, status: workspace.transport.status }).toEqual({ projects: 0, selected: undefined, graph: undefined, status: 'stopped' }); expect(shutdown).not.toHaveBeenCalled(); expect(audio.status()).toEqual(beforeStatus);
  });
  interface Preview { key: string; path: string; durationSamples: number; sampleRate: number }
  interface ProtocolFixture {
    nativeCall(method: string, params: { action?: string; revision?: number }): Promise<Record<string, unknown>>;
    ensureNativePlayback(): Promise<void>;
    ensurePreviewBuilt(project: AIMuseProject): Promise<Preview>;
    schedulePreviewRefresh(project: AIMuseProject): void;
    drainPreviewRefresh(): Promise<void>;
    previewKey(project: AIMuseProject): string;
    previewRefreshRequested?: AIMuseProject;
    nativePreviewKey?: string;
    nativePreviewProjectId?: string;
  }
  function protocolReply(method: string, params: { revision?: number }) {
    if (method === 'prepare-project') return { prepared: true, graphRevision: params.revision };
    if (method === 'commit-project') return { committed: true, graphRevision: params.revision };
    if (method === 'load-playback') return { loaded: true, graphRevision: params.revision, sampleRate: 48000 };
    return { sample: 0, cpuLoad: 0, xruns: 0 };
  }
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // No child/device is started: these tests control protocol replies and render waits.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockImplementation(async (method, params) => protocolReply(method, params));
    return { fixture, calls };
  }
  function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }
  function preview(project: AIMuseProject, fixture: ProtocolFixture): Preview { return { key: fixture.previewKey(project), path: '/injected-preview-not-read.wav', sampleRate: 48000, durationSamples: 48000 }; }
  const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

  it('refuses play and record without an owner and permits a new project on the same engine', async () => {
    await projects.close(projects.getActiveProjectId()!, true); await expect(audio.transport('play')).rejects.toThrow('No committed project'); await expect(audio.transport('record')).rejects.toThrow('No committed project'); await expect(audio.transport('stop')).resolves.toMatchObject({ projectId: undefined, status: 'stopped' });
    const next = await projects.create({ kind: 'song', name: 'After closed transport' }); expect(next.activeProjectId).toBeDefined(); await expect(audio.transport('play')).resolves.toMatchObject({ projectId: next.activeProjectId, status: 'playing' });
  });

  it('rejects a play waiting on preparation before any retired-owner play request is sent', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockImplementation(async () => { wait.started(); await wait.gate; });
    const play = audio.transport('play').then(() => 'unexpected play', message); await wait.ready; await projects.close(projects.getActiveProjectId()!, true); wait.release();
    expect(await play).toBe('The project was closed while audio work was pending.'); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0); expect(audio.snapshot()).toMatchObject({ projectId: undefined, status: 'stopped' });
  });

  it('ignores a retired-owner play acknowledgement and telemetry after stop settles', async () => {
    const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensureNativePlayback').mockResolvedValue(undefined);
    h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'play') { wait.started(); await wait.gate; return { sample: 48000, cpuLoad: 0.7, xruns: 8 }; } return protocolReply(method, params); });
    const play = audio.transport('play').then(() => 'unexpected play', message); await wait.ready; await projects.close(projects.getActiveProjectId()!, true); wait.release();
    expect(await play).toBe('The project was closed while audio work was pending.'); expect(audio.snapshot()).toMatchObject({ projectId: undefined, status: 'stopped', cpuLoad: 0, xruns: 0 });
  });

  it('rejects a retired preview build even when the same saved project ID is reopened', async () => {
    const project = projects.getActiveProject()!; const saved = await saveProjectFolder(project, join(root, 'reopen-build'), { appVersion: 'test' }); const h = attachProtocol(); const wait = deferred(); const built = preview(project, h.fixture);
    vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockImplementation(async () => { wait.started(); await wait.gate; return built; }); const play = audio.transport('play').then(() => 'unexpected play', message); await wait.ready;
    await projects.close(project.id, true); expect(await projects.open([saved.projectPath])).toEqual({ opened: [project.id], warnings: [] }); wait.release();
    expect(await play).toBe('The project was closed while audio work was pending.'); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(audio.snapshot()).toMatchObject({ projectId: project.id, status: 'stopped' });
  });

  it('keeps retired preview acknowledgements from reattaching native preview ownership', async () => {
    const project = projects.getActiveProject()!; const h = attachProtocol(); const wait = deferred(); vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(preview(project, h.fixture));
    h.calls.mockImplementation(async (method, params) => { if (method === 'load-playback') { wait.started(); await wait.gate; } return protocolReply(method, params); });
    const play = audio.transport('play').then(() => 'unexpected play', message); await wait.ready; await projects.close(project.id, true); wait.release();
    expect(await play).toBe('The project was closed while audio work was pending.'); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.fixture.nativePreviewProjectId).toBeUndefined(); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

  it('keeps retired preview failure from pausing a reopened same-ID project', async () => {
    const project = projects.getActiveProject()!; const saved = await saveProjectFolder(project, join(root, 'reopen-refresh'), { appVersion: 'test' }); const h = attachProtocol(); let fail!: () => void; let started!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<Preview>((_, reject) => { fail = () => reject(new Error('Retired preview failure')); });
    vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(preview(project, h.fixture)).mockImplementationOnce(() => { started(); return gate; }); h.fixture.previewRefreshRequested = project; const refresh = h.fixture.drainPreviewRefresh(); await ready;
    await projects.close(project.id, true); expect(await projects.open([saved.projectPath])).toEqual({ opened: [project.id], warnings: [] }); await audio.transport('play'); const status = audio.status(); fail(); await refresh;
    expect(audio.snapshot()).toMatchObject({ projectId: project.id, status: 'playing' }); expect(audio.status()).toEqual(status); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'pause')).toHaveLength(0);
  });

  it('cancels scheduled preview rendering before it starts for a closed owner', async () => {
    vi.useFakeTimers(); const project = projects.getActiveProject()!; const h = attachProtocol(); vi.mocked(h.fixture.schedulePreviewRefresh).mockRestore(); const build = vi.spyOn(h.fixture, 'ensurePreviewBuilt').mockResolvedValue(preview(project, h.fixture));
    h.fixture.schedulePreviewRefresh(project); await projects.close(project.id, true); await vi.advanceTimersByTimeAsync(100);
    expect(build).not.toHaveBeenCalled(); expect(audio.snapshot()).toMatchObject({ projectId: undefined, status: 'stopped' });
  });

  it('keeps closed ownership retired through the existing native-stop failure fallback', async () => {
    const h = attachProtocol(); h.calls.mockRejectedValueOnce(new Error('Injected stop unavailable')); expect(await projects.close(projects.getActiveProjectId()!, true)).toEqual({ closed: true });
    expect(audio.snapshot()).toMatchObject({ projectId: undefined, status: 'stopped' }); expect(audio.status().driver).toBe('offline'); await expect(audio.transport('play')).rejects.toThrow('No committed project');
    const next = await projects.create({ kind: 'song', name: 'After simulated native stop failure' }); expect(audio.snapshot()).toMatchObject({ projectId: next.activeProjectId, status: 'stopped' });
  });

});
