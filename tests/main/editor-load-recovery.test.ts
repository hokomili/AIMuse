import { EventEmitter } from 'node:events';
import type { MessageBoxOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { installEditorProcessRecovery } from '../../src/main/editor-process-recovery';
import { EngineRuntime } from '../../src/main/engine-runtime';

function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
class Contents extends EventEmitter { destroyed = false; isDestroyed() { return this.destroyed; } reload = vi.fn(() => { this.emit('did-start-loading'); }); }
class Window extends EventEmitter { destroyed = false; webContents = new Contents(); isDestroyed() { return this.destroyed; } }
function harness() {
  const window = new Window(); let current = true; let allowed = true; const choices: ReturnType<typeof deferred<{ response: number }>>[] = []; const options: MessageBoxOptions[] = [];
  const dependencies = {
    isCurrent: vi.fn(() => current), canRecover: vi.fn(() => allowed), setRendererAvailable: vi.fn<(value: boolean) => void>(),
    loadEntry: vi.fn(async () => { window.webContents.emit('did-start-loading'); window.webContents.emit('did-finish-load'); }),
    showDialog: vi.fn((value: MessageBoxOptions) => { options.push(value); const choice = deferred<{ response: number }>(); choices.push(choice); return choice.promise; }),
  };
  const recovery = installEditorProcessRecovery(window, dependencies);
  const failed = (code: unknown = -6, main: unknown = true) => window.webContents.emit('did-fail-load', {}, code, 'Private /users/name/project token', 'file:///private/project.aimuse?token=private', main, 12, 34);
  return { window, dependencies, choices, options, recovery, failed, setCurrent: (value: boolean) => { current = value; }, setAllowed: (value: boolean) => { allowed = value; } };
}
async function settled() { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }

describe('main-owned editor page-load recovery', () => {
  it('offers fixed explicit recovery for a main-frame page failure without marking an error document ready', async () => {
    const h = harness(); h.failed(); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false);
    expect(h.options[0]).toMatchObject({ message: 'The editor page did not load.', buttons: ['Reload editor', 'Later'], defaultId: 1, cancelId: 1, noLink: true }); expect(JSON.stringify(h.options[0])).not.toMatch(/private|token|users|12|34/);
    expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); h.window.webContents.emit('did-finish-load'); expect(h.options[0].signal?.aborted).toBe(false); expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalledWith(true);
    h.choices[0].resolve({ response: 1 }); await settled(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.destroyed).toBe(false);
  });
  it('retries only the fixed entry adapter after an explicit choice and restores availability from its successful load event', async () => {
    const h = harness(); h.failed(); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).toHaveBeenCalledExactlyOnceWith(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); expect(h.options[0].signal?.aborted).toBe(true); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it('keeps the fixed entry retry available through the menu after Later dismisses the page-failure prompt', async () => {
    const h = harness(); h.failed(); h.choices[0].resolve({ response: 1 }); await settled(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); await expect(h.recovery.reload()).resolves.toBe(true); expect(h.dependencies.loadEntry).toHaveBeenCalledExactlyOnceWith(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it('retains current-URL manual reload for an ordinary page and contains a native reload error', async () => {
    const h = harness(); await expect(h.recovery.reload()).resolves.toBe(true); expect(h.window.webContents.reload).toHaveBeenCalledOnce(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); h.window.webContents.reload.mockImplementationOnce(() => { throw new Error('private reload'); }); await expect(h.recovery.reload()).resolves.toBe(false); expect(h.dependencies.showDialog).not.toHaveBeenCalled();
  });
  it('contains an initial entry-load rejection and retains the failed window without duplicate prompts', async () => {
    const h = harness(); h.dependencies.loadEntry.mockImplementationOnce(async () => { h.window.webContents.emit('did-start-loading'); h.failed(); throw new Error('Private initial entry failure'); });
    await expect(h.recovery.loadEntry()).resolves.toBe(false); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.window.destroyed).toBe(false); expect(h.window.webContents.destroyed).toBe(false); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('contains a synchronous entry adapter failure before any loading event with the same private fixed recovery', async () => {
    const h = harness(); h.dependencies.loadEntry.mockImplementationOnce(() => { throw new Error('Private synchronous entry failure'); }); await expect(h.recovery.loadEntry()).resolves.toBe(false); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.options[0].message).toBe('The editor page did not load.'); expect(JSON.stringify(h.options[0])).not.toContain('Private'); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('does not let an old rejected entry attempt mark a manually replaced page failed or reopen a prompt', async () => {
    const h = harness(); const entry = deferred<void>(); h.dependencies.loadEntry.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); return entry.promise; }); const load = h.recovery.loadEntry(); h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('did-finish-load'); entry.reject(new Error('Old private failure'));
    await expect(load).resolves.toBe(false); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true); expect(h.dependencies.showDialog).not.toHaveBeenCalled();
  });
  it('does not let an old successful entry promise mark the current failed document available', async () => {
    const h = harness(); const entry = deferred<void>(); h.dependencies.loadEntry.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); return entry.promise; }); const load = h.recovery.loadEntry(); h.window.webContents.emit('did-start-loading'); h.failed(); entry.resolve(); await expect(load).resolves.toBe(true); expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalledWith(true); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('keeps a replacement failure prompt owned when a chosen retry starts and fails before the older recovery completes', async () => {
    const h = harness(); const entry = deferred<void>(); h.dependencies.loadEntry.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); h.failed(-102); return entry.promise; }); h.failed(); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); expect(h.options[0].signal?.aborted).toBe(true); expect(h.options[1].signal?.aborted).toBe(false);
    entry.reject(new Error('Private repeated load failure')); await settled(); h.failed(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); h.choices[1].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).toHaveBeenCalledTimes(2); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it.each([{ code: -3, main: true }, { code: -6, main: false }])('ignores cancelled or child-frame failure $code/$main', ({ code, main }) => {
    const h = harness(); h.window.webContents.emit('did-finish-load'); h.dependencies.setRendererAvailable.mockClear(); h.failed(code, main); expect(h.dependencies.showDialog).not.toHaveBeenCalled(); expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalled(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled();
  });
  it('coalesces process and page faults and uses the fixed entry when the current page has subsequently failed', async () => {
    const h = harness(); h.window.webContents.emit('render-process-gone', {}, { reason: 'crashed' }); h.failed(); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.options[0].message).toBe('The editor process stopped.'); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).toHaveBeenCalledOnce(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
  });
  it.each(['close', 'destroy', 'replacement', 'shutdown'] as const)('ignores a late page retry choice after %s', async kind => {
    const h = harness(); h.failed(); if (kind === 'close') { h.window.destroyed = true; h.window.emit('closed'); } if (kind === 'destroy') { h.window.webContents.destroyed = true; h.window.webContents.emit('destroyed'); } if (kind === 'replacement') h.setCurrent(false); if (kind === 'shutdown') h.setAllowed(false); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
  });
  it('disposes only its owned load listener and excludes further page faults and entry starts', async () => {
    const h = harness(); const unrelated = vi.fn(); h.window.webContents.on('did-fail-load', unrelated); h.failed(); h.recovery.dispose(); expect(h.options[0].signal?.aborted).toBe(true); expect(h.window.webContents.listenerCount('did-fail-load')).toBe(1); h.failed(); await expect(h.recovery.loadEntry()).resolves.toBe(false); expect(unrelated).toHaveBeenCalledTimes(2); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); h.choices[0].resolve({ response: 0 }); await settled();
  });
  it('does not start entry loads for a retired or shutting-down window and contains admission failure', async () => {
    const retired = harness(); retired.setCurrent(false); await expect(retired.recovery.loadEntry()).resolves.toBe(false); expect(retired.dependencies.loadEntry).not.toHaveBeenCalled(); const shutdown = harness(); shutdown.setAllowed(false); await expect(shutdown.recovery.loadEntry()).resolves.toBe(false); expect(shutdown.dependencies.loadEntry).not.toHaveBeenCalled(); const failed = harness(); failed.dependencies.canRecover.mockImplementation(() => { throw new Error('private admission'); }); await expect(failed.recovery.loadEntry()).resolves.toBe(false); expect(failed.dependencies.loadEntry).not.toHaveBeenCalled(); expect(failed.dependencies.showDialog).not.toHaveBeenCalled();
  });
});

describe('main-owned editor preload recovery', () => {
  it('updates the real engine presentation status without stopping or replacing the persistent runtime', async () => {
    const runtime = new EngineRuntime({ userDataPath: '/private/tmp/aimuse-preload-status-no-write', profileId: 'C'.repeat(64), appVersion: 'test', mode: 'interactive' }); const h = harness(); h.dependencies.setRendererAvailable.mockImplementation(value => runtime.setUiAttached(value)); runtime.setUiAttached(true); const audio = runtime.audio; const projects = runtime.projects; const project = projects.getActiveProject();
    h.window.webContents.emit('preload-error', {}, null, null); h.window.webContents.emit('did-finish-load'); expect(runtime.status()).toMatchObject({ uiAttached: false, mode: 'headless' }); expect(runtime.audio).toBe(audio); expect(runtime.projects).toBe(projects); expect(projects.getActiveProject()).toBe(project);
    h.choices[0].resolve({ response: 0 }); await settled(); expect(runtime.status()).toMatchObject({ uiAttached: true, mode: 'interactive' }); expect(runtime.audio).toBe(audio); expect(runtime.projects).toBe(projects); expect(projects.getActiveProject()).toBe(project);
  });
  it('keeps a finished page unavailable after a preload exception and offers only private fixed recovery', async () => {
    const h = harness(); h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('preload-error', {}, '/private/users/name/project/preload.js', new Error('private token and project text')); h.window.webContents.emit('did-finish-load');
    expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalledWith(true); expect(h.dependencies.showDialog).toHaveBeenCalledOnce();
    expect(h.options[0]).toMatchObject({ message: 'The editor bridge did not start.', buttons: ['Reload editor', 'Later'], defaultId: 1, cancelId: 1, noLink: true }); expect(JSON.stringify(h.options[0])).not.toMatch(/private|preload\.js|token|project text/); expect(h.options[0].signal?.aborted).toBe(false); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); h.choices[0].resolve({ response: 1 }); await settled(); expect(h.window.destroyed).toBe(false);
  });
  it('returns an unsuccessful entry show when HTML loading resolves but its preload bridge has failed', async () => {
    const h = harness(); h.dependencies.loadEntry.mockImplementationOnce(async () => { h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('preload-error', {}, '/private/preload.js', new Error('private initial bridge failure')); h.window.webContents.emit('did-finish-load'); });
    await expect(h.recovery.loadEntry()).resolves.toBe(false); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.window.destroyed).toBe(false); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it.each(['choice', 'menu'] as const)('retries the fixed entry through %s and restores availability only after the new successful page', async kind => {
    const h = harness(); h.window.webContents.emit('preload-error', {}, 'https://untrusted.invalid/path?token=private', new Error('private')); h.window.webContents.emit('did-finish-load'); expect(h.options[0].signal?.aborted).toBe(false);
    if (kind === 'choice') { h.choices[0].resolve({ response: 0 }); await settled(); } else { h.choices[0].resolve({ response: 1 }); await settled(); await expect(h.recovery.reload()).resolves.toBe(true); }
    expect(h.dependencies.loadEntry).toHaveBeenCalledExactlyOnceWith(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); expect(h.options[0].signal?.aborted).toBe(kind === 'choice'); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true); expect(h.dependencies.showDialog).toHaveBeenCalledOnce();
  });
  it('coalesces repeated bridge, page and process failures while retaining the first prompt and fixed-entry retry', async () => {
    const h = harness(); h.window.webContents.emit('preload-error', {}, '/private/preload.js', new Error('private')); h.failed(); h.window.webContents.emit('render-process-gone', {}, { reason: 'crashed' }); h.window.webContents.emit('preload-error', null, null, null); h.window.webContents.emit('did-finish-load');
    expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.options[0].message).toBe('The editor bridge did not start.'); expect(h.options[0].signal?.aborted).toBe(false); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).toHaveBeenCalledOnce(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it('keeps a new bridge failure prompt owned when an explicit retry fails again before the old prompt finishes', async () => {
    const h = harness(); const entry = deferred<void>(); h.dependencies.loadEntry.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('preload-error', {}, '/private/again.js', new Error('private repeated')); h.window.webContents.emit('did-finish-load'); return entry.promise; });
    h.window.webContents.emit('preload-error', {}, '/private/first.js', new Error('private first')); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); expect(h.options[0].signal?.aborted).toBe(true); expect(h.options[1].signal?.aborted).toBe(false);
    entry.resolve(); await settled(); expect(h.options[1].signal?.aborted).toBe(false); h.window.webContents.emit('preload-error', {}, null, null); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); h.choices[1].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).toHaveBeenCalledTimes(2); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it.each(['close', 'destroy', 'replacement', 'shutdown', 'dispose'] as const)('ignores late bridge retry and later faults after %s', async kind => {
    const h = harness(); h.window.webContents.emit('preload-error', {}, null, null);
    if (kind === 'close') { h.window.destroyed = true; h.window.emit('closed'); } if (kind === 'destroy') { h.window.webContents.destroyed = true; h.window.webContents.emit('destroyed'); } if (kind === 'replacement') h.setCurrent(false); if (kind === 'shutdown') h.setAllowed(false); if (kind === 'dispose') h.recovery.dispose();
    h.choices[0].resolve({ response: 0 }); await settled(); h.window.webContents.emit('preload-error', {}, null, null); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
  });
  it('retires bridge fault ownership on a new navigation and excludes the old retry after repair', async () => {
    const h = harness(); h.window.webContents.emit('preload-error', {}, null, null); h.window.webContents.emit('did-start-loading'); expect(h.options[0].signal?.aborted).toBe(true); h.window.webContents.emit('did-finish-load'); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.loadEntry).not.toHaveBeenCalled(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
    h.window.webContents.emit('preload-error', {}, null, null); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); h.choices[1].resolve({ response: 1 }); await settled();
  });
  it('does not let a retired successful entry promise mark the newer failed bridge available or retire its prompt', async () => {
    const h = harness(); const entry = deferred<void>(); h.dependencies.loadEntry.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); return entry.promise; }); const load = h.recovery.loadEntry(); h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('preload-error', {}, null, null); h.window.webContents.emit('did-finish-load'); entry.resolve(); await load;
    expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalledWith(true); expect(h.options[0].signal?.aborted).toBe(false); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('contains an entry rejection after a preload failure without a second page prompt or raw diagnostic details', async () => {
    const h = harness(); h.dependencies.loadEntry.mockImplementationOnce(async () => { h.window.webContents.emit('did-start-loading'); h.window.webContents.emit('preload-error', {}, '/private/preload.js', new Error('private')); throw new Error('private load failure'); }); await expect(h.recovery.loadEntry()).resolves.toBe(false); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.options[0].message).toBe('The editor bridge did not start.'); expect(JSON.stringify(h.options[0])).not.toContain('private'); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('does not inspect hostile preload payloads and removes only its own preload listener', async () => {
    const h = harness(); const hostile = new Proxy({}, { get() { throw new Error('private getter'); } }); const unrelated = vi.fn(); h.window.webContents.on('preload-error', unrelated); expect(() => h.window.webContents.emit('preload-error', hostile, hostile, hostile)).not.toThrow(); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(JSON.stringify(h.options[0])).not.toContain('private');
    h.recovery.dispose(); expect(h.options[0].signal?.aborted).toBe(true); expect(h.window.webContents.listenerCount('preload-error')).toBe(1); h.window.webContents.emit('preload-error', hostile, hostile, hostile); expect(unrelated).toHaveBeenCalledTimes(2); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); h.choices[0].resolve({ response: 0 }); await settled();
  });
  it('contains rejected bridge prompts while retaining explicit menu recovery and future faults', async () => {
    const h = harness(); h.window.webContents.emit('preload-error', {}, null, null); h.choices[0].reject(new Error('private dialog failure')); await settled(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false); await expect(h.recovery.reload()).resolves.toBe(true); expect(h.dependencies.loadEntry).toHaveBeenCalledOnce(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true); h.window.webContents.emit('preload-error', {}, null, null); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); h.choices[1].resolve({ response: 1 }); await settled();
  });
});
