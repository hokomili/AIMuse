import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface ProtocolFixture {
  nativeCall(method: string, params: { action?: string; tick?: number; sample?: number }): Promise<Record<string, unknown>>;
  ensureNativePlayback(): Promise<void>;
  schedulePreviewRefresh(): void;
  updateClock(): void;
}
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }

describe('pending Pause and Stop position', () => {
  let audio: AudioEngineController;
  beforeEach(async () => { audio = new AudioEngineController(); await audio.synchronizeProject(createProject('song', 'Stop position fixture')); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Controlled replies only; no native process/device or preview paths.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'ensureNativePlayback').mockResolvedValue(undefined); vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockResolvedValue({ sample: 48000, cpuLoad: 0, xruns: 0 }); return { fixture, calls };
  }

  it.each(['pause', 'stop'] as const)('holds logical position while %s acknowledgement waits', async action => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0); const h = attachProtocol(); await audio.transport('seek', { tick: 960 }); await audio.transport('play'); now.mockReturnValue(500);
    const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; } return { sample: 48000 }; });
    const pending = audio.transport(action); await wait.ready; now.mockReturnValue(1500); h.fixture.updateClock(); expect(audio.snapshot()).toMatchObject(action === 'pause' ? { status: 'paused', tick: 1920, sample: 48000 } : { status: 'stopped', tick: 0, sample: 0 }); wait.release(); await pending;
  });

  it('starts from zero after an admitted Stop whose native acknowledgement is pending', async () => {
    const h = attachProtocol(); await audio.transport('seek', { tick: 960 }); await audio.transport('play'); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'stop') { wait.started(); await wait.gate; } return { sample: 0 }; });
    const older = audio.transport('stop'); await wait.ready; await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing', tick: 0, sample: 0 }); expect(h.calls.mock.calls.filter(([method, params]) => method === 'transport' && params.action === 'play')[1][1]).toMatchObject({ tick: 0, sample: 0 }); wait.release(); await expect(older).resolves.toMatchObject({ status: 'playing', tick: 0, sample: 0 });
  });

  it.each(['pause', 'stop'] as const)('publishes admitted %s only after native request dispatch and before acknowledgement', async action => {
    const h = attachProtocol(); await audio.transport('play'); const wait = deferred(); h.calls.mockImplementation(async () => { wait.started(); await wait.gate; return { sample: 0 }; }); const published: string[] = [];
    audio.on('transport', state => { expect(h.calls.mock.calls.at(-1)![1].action).toBe(action); published.push(state.status); }); const pending = audio.transport(action); await wait.ready; expect(published).toEqual([action === 'pause' ? 'paused' : 'stopped']); wait.release(); await pending; expect(published).toEqual([action === 'pause' ? 'paused' : 'stopped', action === 'pause' ? 'paused' : 'stopped']);
  });

  it.each(['pause', 'stop'] as const)('keeps a newer Seek and Play across a pending %s reply', async action => {
    const h = attachProtocol(); await audio.transport('play'); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === action) { wait.started(); await wait.gate; } return { sample: 0 }; }); const older = audio.transport(action); await wait.ready; await audio.transport('seek', { tick: 960 }); await expect(audio.transport('play')).resolves.toMatchObject({ status: 'playing', tick: 960, sample: 24000 }); wait.release(); await expect(older).resolves.toMatchObject({ status: 'playing', tick: 960, sample: 24000 });
  });

  it.each(['pause', 'stop'] as const)('retains current %s intent and fallback after native failure', async action => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0); const h = attachProtocol(); await audio.transport('seek', { tick: 960 }); await audio.transport('play'); now.mockReturnValue(500); h.calls.mockRejectedValueOnce(new Error('Current control could not acknowledge'));
    await expect(audio.transport(action)).resolves.toMatchObject(action === 'pause' ? { status: 'paused', tick: 1920, sample: 48000 } : { status: 'stopped', tick: 0, sample: 0 }); expect(audio.status().driver).toBe('offline'); expect(audio.status().message).toContain('Current control could not acknowledge');
  });

  it('keeps invalid Stop admission from changing playback position or events', async () => {
    attachProtocol(); await audio.transport('seek', { tick: 960 }); await audio.transport('play'); const before = audio.snapshot(); const published = vi.fn(); audio.on('transport', published); await expect(audio.transport('stop', { tick: -1 })).rejects.toThrow('safe integers'); expect(audio.snapshot()).toEqual(before); expect(published).not.toHaveBeenCalled();
  });
});
