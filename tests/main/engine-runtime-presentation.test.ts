import { describe, expect, it, vi } from 'vitest';
import { EngineRuntime } from '../../src/main/engine-runtime';

describe('engine presentation status', () => {
  it('forwards current audio degradation diagnostics through the existing editor event route', () => {
    const runtime = new EngineRuntime({ userDataPath: '/private/tmp/aimuse-engine-event-no-write', profileId: 'B'.repeat(64), appVersion: 'test', mode: 'interactive' });
    const observed = vi.fn(); runtime.projects.on('event', observed);
    (runtime.audio as unknown as { degradeNative(message: string): void }).degradeNative('Fixture output became unavailable.');
    expect(observed).toHaveBeenCalledExactlyOnceWith({ type: 'audio-status', status: runtime.audio.status() }); expect(runtime.status().audio).toMatchObject({ mode: 'fallback', connected: true, driver: 'offline' }); expect(runtime.status().audio.message).toContain('Fixture output became unavailable.');
  });
  it('reports current editor attachment instead of retaining the startup presentation mode', () => {
    const runtime = new EngineRuntime({
      userDataPath: '/private/tmp/aimuse-presentation-status-no-write',
      profileId: 'A'.repeat(64),
      appVersion: 'test',
      mode: 'interactive',
    });

    expect(runtime.status()).toMatchObject({ uiAttached: false, mode: 'headless' });
    runtime.setUiAttached(true);
    expect(runtime.status()).toMatchObject({ uiAttached: true, mode: 'interactive' });
    runtime.setUiAttached(false);
    expect(runtime.status()).toMatchObject({ uiAttached: false, mode: 'headless' });
  });
});
