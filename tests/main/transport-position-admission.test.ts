import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';

interface ProtocolFixture { nativeCall(method: string, params: { action?: string }): Promise<unknown>; ensureNativePlayback(): Promise<void>; schedulePreviewRefresh(): void }
function deferred() { let started!: () => void; let release!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; }); return { started, release, ready, gate }; }

describe('native Pause position admission', () => {
  let audio: AudioEngineController;
  beforeEach(async () => { audio = new AudioEngineController(); await audio.synchronizeProject(createProject('song', 'Pause cursor fixture')); });
  afterEach(async () => { Object.assign(audio, { native: undefined }); vi.restoreAllMocks(); await audio.stop(); });
  function attachProtocol() {
    const fixture = audio as unknown as ProtocolFixture;
    // Reply-only marker; decoded JSON below is data, never an actual native run.
    Object.assign(audio, { native: { killed: false, exitCode: null, kill: vi.fn(() => true) }, statusValue: { ...audio.status(), driver: 'simulated' } });
    vi.spyOn(fixture, 'ensureNativePlayback').mockResolvedValue(undefined); vi.spyOn(fixture, 'schedulePreviewRefresh').mockImplementation(() => undefined);
    const calls = vi.spyOn(fixture, 'nativeCall').mockResolvedValue({ sample: 0 }); return { calls };
  }

  it.each(['{}', '{"sample":null}', '{"sample":"wrong"}', '{"sample":1e309}', 'null'])('keeps captured Pause position finite when cursor reply is %s', async json => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0); const h = attachProtocol(); await audio.transport('seek', { tick: 960 }); await audio.transport('play'); now.mockReturnValue(500); h.calls.mockResolvedValueOnce(JSON.parse(json));
    const published: Array<{ tick: number; sample: number }> = []; audio.on('transport', state => published.push(state)); await expect(audio.transport('pause')).resolves.toMatchObject({ status: 'paused', tick: 1920, sample: 48000 }); expect(audio.status().driver).toBe('offline'); expect(audio.status().message).toContain('finite sample position'); expect(published.every(state => Number.isFinite(state.tick) && Number.isFinite(state.sample))).toBe(true);
  });

  it.each([{ received: 24000.4, sample: 24000, tick: 960 }, { received: -1, sample: 0, tick: 0 }, { received: 0, sample: 0, tick: 0 }])('preserves valid cursor rounding and clamping for $received', async expected => {
    const h = attachProtocol(); h.calls.mockResolvedValueOnce({ sample: expected.received }); await expect(audio.transport('pause')).resolves.toMatchObject({ status: 'paused', tick: expected.tick, sample: expected.sample }); expect(audio.status().driver).toBe('simulated');
  });

  it.each(['seek', 'stop', 'play'] as const)('does not apply or diagnose an obsolete malformed Pause cursor after %s', async action => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'pause') { wait.started(); await wait.gate; return { sample: JSON.parse('1e309') }; } return { sample: 0 }; }); const older = audio.transport('pause'); await wait.ready; await audio.transport(action, action === 'seek' ? { tick: 960 } : {}); const current = audio.snapshot(); const status = audio.status(); wait.release(); await expect(older).resolves.toEqual(current); expect(audio.status()).toEqual(status);
  });

  it('preserves closed-project diagnostic precedence for malformed Pause cursor', async () => {
    const h = attachProtocol(); const wait = deferred(); h.calls.mockImplementation(async (method, params) => { if (method === 'transport' && params.action === 'pause') { wait.started(); await wait.gate; return {}; } return { sample: 0 }; }); const older = audio.transport('pause').then(() => 'unexpected', cause => cause instanceof Error ? cause.message : String(cause)); await wait.ready; await audio.clearProject(); const current = audio.snapshot(); const status = audio.status(); wait.release(); expect(await older).toBe('The project was closed while audio work was pending.'); expect(audio.snapshot()).toEqual(current); expect(audio.status()).toEqual(status);
  });
});
