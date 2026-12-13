import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, type AIMuseProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface Preview { key: string; path: string; durationSamples: number; sampleRate: number }
interface NativeParams { action?: string; projectId?: string; revision?: number }
interface ProtocolFixture {
  nativeCall(method: string, params: NativeParams): Promise<Record<string, unknown>>;
  ensurePreviewBuilt(project: AIMuseProject): Promise<Preview>;
  schedulePreviewRefresh(project: AIMuseProject): void;
  previewKey(project: AIMuseProject): string;
  nativePreviewKey?: string;
}
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }

describe('playback preview revision admission', () => {
  let audio: AudioEngineController; let project: AIMuseProject;
  beforeEach(async () => { audio = new AudioEngineController(); project = createProject('song', 'Preview revision fixture'); await audio.synchronizeProject(project); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only marker and unopened paths; strict load identity/revision follows the named native contract.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } }); vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    let committed = { id: project.id, revision: project.revision };
    const reply = async (method: string, params: NativeParams) => {
      if (method === 'prepare-project') return { prepared: true, graphRevision: params.revision };
      if (method === 'commit-project') { committed = { id: params.projectId!, revision: params.revision! }; return { committed: true, graphRevision: params.revision }; }
      if (method === 'load-playback') { if (params.projectId !== committed.id || params.revision !== committed.revision) throw new Error('Playback preview does not match the committed project graph.'); return { loaded: true, graphRevision: committed.revision, sampleRate: 48000 }; }
      return { sample: 0, cpuLoad: 0, xruns: 0 };
    };
    const calls = vi.spyOn(fixture, 'nativeCall').mockImplementation(reply); const preview = (p: AIMuseProject): Preview => ({ key: fixture.previewKey(p), path: '/injected-revision-preview-not-read.wav', durationSamples: 48000, sampleRate: 48000 }); const builds = vi.spyOn(fixture, 'ensurePreviewBuilt').mockImplementation(async p => preview(p)); return { fixture, calls, builds, preview, reply };
  }
  function nextRevision() { const next = structuredClone(project); next.revision++; next.name = 'Edited preview revision'; return next; }

  it('prepares the latest observed revision when an earlier render completes after a same-owner edit', async () => {
    const h = attachProtocol(); const render = deferred(); h.builds.mockImplementationOnce(async p => { render.started(); await render.gate; return h.preview(p); }); const play = audio.transport('play'); await render.ready; const next = nextRevision(); await audio.synchronizeProject(next); render.release(); await expect(play).resolves.toMatchObject({ projectId: project.id, graphRevision: next.revision, status: 'playing' }); expect(h.builds.mock.calls.map(([p]) => p.revision)).toEqual([project.revision, next.revision]); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback').map(([, params]) => params.revision)).toEqual([next.revision]); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(next));
  });

  it('waits for a pending same-owner commit before admitting an older completed render', async () => {
    const h = attachProtocol(); const render = deferred(); const commit = deferred(); h.builds.mockImplementationOnce(async p => { render.started(); await render.gate; return h.preview(p); }); h.calls.mockImplementation(async (method, params) => { const result = await h.reply(method, params); if (method === 'commit-project') { commit.started(); await commit.gate; } return result; }); const play = audio.transport('play').then(value => ({ value }), cause => ({ error: cause instanceof Error ? cause.message : String(cause) })); await render.ready; const next = nextRevision(); const changed = audio.synchronizeProject(next); await commit.ready; render.release(); await new Promise<void>(resolve => setImmediate(resolve));
    try { expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); } finally { commit.release(); await changed; } await expect(play).resolves.toMatchObject({ value: { projectId: project.id, graphRevision: next.revision, status: 'playing' } }); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(next));
  });

  it('reuses a current verified preview on a later Play without rendering again', async () => {
    const h = attachProtocol(); await audio.transport('play'); await audio.transport('pause'); await audio.transport('play'); expect(h.builds).toHaveBeenCalledTimes(1); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(1); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(project));
  });

  it('re-observes the latest revision after an old native load acknowledgement', async () => {
    const h = attachProtocol(); const load = deferred(); let hold = true; h.calls.mockImplementation(async (method, params) => { const result = await h.reply(method, params); if (method === 'load-playback' && hold) { hold = false; load.started(); await load.gate; } return result; }); const play = audio.transport('play'); await load.ready; const next = nextRevision(); await audio.synchronizeProject(next); load.release(); await expect(play).resolves.toMatchObject({ graphRevision: next.revision, status: 'playing' }); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback').map(([, params]) => params.revision)).toEqual([project.revision, next.revision]); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(next));
  });

  it('limits repeated revision changes to three render attempts and permits deliberate retry', async () => {
    const h = attachProtocol(); h.builds.mockImplementation(async p => { const next = structuredClone(p); next.revision++; await audio.synchronizeProject(next); return h.preview(p); }); await expect(audio.transport('play')).rejects.toThrow('project kept changing while playback was preparing'); expect(h.builds).toHaveBeenCalledTimes(3); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(audio.snapshot()).toMatchObject({ status: 'stopped', graphRevision: project.revision + 3 });
    h.builds.mockImplementation(async p => h.preview(p)); await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing', graphRevision: project.revision + 3 });
  });

  it('retries an obsolete render failure against the current edited project', async () => {
    const h = attachProtocol(); const render = deferred(); h.builds.mockImplementationOnce(async () => { render.started(); await render.gate; throw new Error('Obsolete render failed'); }); const play = audio.transport('play'); await render.ready; const next = nextRevision(); await audio.synchronizeProject(next); render.release(); await expect(play).resolves.toMatchObject({ status: 'playing', graphRevision: next.revision }); expect(h.builds.mock.calls.map(([p]) => p.revision)).toEqual([project.revision, next.revision]);
  });

  it('rejects a mismatched current rendered key before loading or playing it', async () => {
    const h = attachProtocol(); h.builds.mockImplementation(async p => ({ ...h.preview(p), key: 'incorrect-rendered-subject' })); await expect(audio.transport('play')).rejects.toThrow('Rendered playback preview did not match its source project revision'); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); expect(audio.snapshot().status).toBe('stopped');
  });

  it('retains the current native acknowledgement mismatch diagnostic without playback', async () => {
    const h = attachProtocol(); h.calls.mockImplementation(async (method, params) => method === 'load-playback' ? { loaded: true, graphRevision: params.revision! + 1, sampleRate: 48000 } : h.reply(method, params)); await expect(audio.transport('play')).rejects.toThrow('Native playback preview acknowledgement did not match'); expect(h.fixture.nativePreviewKey).toBeUndefined(); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

  it('retries an obsolete native load error without degrading the edited project', async () => {
    const h = attachProtocol(); const load = deferred(); let hold = true; h.calls.mockImplementation(async (method, params) => { if (method === 'load-playback' && hold) { hold = false; load.started(); await load.gate; throw new Error('Obsolete load failed'); } return h.reply(method, params); }); const play = audio.transport('play'); await load.ready; const next = nextRevision(); await audio.synchronizeProject(next); const status = audio.status(); load.release(); await expect(play).resolves.toMatchObject({ status: 'playing', graphRevision: next.revision }); expect(audio.status()).toEqual(status); expect(h.fixture.nativePreviewKey).toBe(h.fixture.previewKey(next));
  });

  it('waits for a same-owner commit already in progress before starting the render', async () => {
    const h = attachProtocol(); const commit = deferred(); h.calls.mockImplementation(async (method, params) => { const result = await h.reply(method, params); if (method === 'commit-project') { commit.started(); await commit.gate; } return result; }); const next = nextRevision(); const changed = audio.synchronizeProject(next); await commit.ready; const play = audio.transport('play'); await new Promise<void>(resolve => setImmediate(resolve));
    try { expect(h.builds).not.toHaveBeenCalled(); expect(h.calls.mock.calls.filter(([method]) => method === 'load-playback')).toHaveLength(0); } finally { commit.release(); await changed; } await expect(play).resolves.toMatchObject({ status: 'playing', graphRevision: next.revision }); expect(h.builds.mock.calls.map(([p]) => p.revision)).toEqual([next.revision]);
  });

  it('keeps Stop available while playback waits for the current same-owner commit', async () => {
    const h = attachProtocol(); const commit = deferred(); h.calls.mockImplementation(async (method, params) => { const result = await h.reply(method, params); if (method === 'commit-project') { commit.started(); await commit.gate; } return result; }); const next = nextRevision(); const changed = audio.synchronizeProject(next); await commit.ready; const play = audio.transport('play'); await expect(audio.transport('stop')).resolves.toMatchObject({ status: 'stopped' }); commit.release(); await changed; await expect(play).resolves.toMatchObject({ status: 'stopped', graphRevision: next.revision }); expect(h.builds).not.toHaveBeenCalled(); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')).toHaveLength(0);
  });

});
