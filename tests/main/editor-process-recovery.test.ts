import { EventEmitter } from 'node:events';
import type { MessageBoxOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { installEditorProcessRecovery, type EditorProcessRecoveryDependencies } from '../../src/main/editor-process-recovery';

function deferred() { let resolve!: (value: { response: number }) => void; let reject!: (error: unknown) => void; const promise = new Promise<{ response: number }>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
class Contents extends EventEmitter { destroyed = false; isDestroyed() { return this.destroyed; } reload = vi.fn(() => { this.emit('did-start-loading'); }); }
class Window extends EventEmitter { destroyed = false; webContents = new Contents(); isDestroyed() { return this.destroyed; } }
function harness() {
  const window = new Window(); let current = true; let allowed = true; const choices: ReturnType<typeof deferred>[] = []; const options: MessageBoxOptions[] = [];
  const dependencies = {
    isCurrent: vi.fn(() => current), canRecover: vi.fn(() => allowed), setRendererAvailable: vi.fn<(value: boolean) => void>(),
    loadEntry: vi.fn(async () => undefined),
    showDialog: vi.fn((value: MessageBoxOptions) => { options.push(value); const choice = deferred(); choices.push(choice); return choice.promise; }),
  } satisfies EditorProcessRecoveryDependencies;
  const { dispose } = installEditorProcessRecovery(window, dependencies);
  return { window, dependencies, choices, options, dispose, setCurrent: (value: boolean) => { current = value; }, setAllowed: (value: boolean) => { allowed = value; }, gone: (details: unknown = { reason: 'crashed', exitCode: 1 }) => { window.webContents.emit('render-process-gone', {}, details); } };
}
async function settled() { await Promise.resolve(); await Promise.resolve(); }

describe('main-owned editor process recovery', () => {
  it('offers fixed explicit recovery and reloads once only after the human choice', async () => {
    const h = harness(); h.gone({ reason: 'crashed', exitCode: 123, privatePath: '/private/project.aimuse', message: 'private token' });
    expect(h.dependencies.setRendererAvailable).toHaveBeenCalledWith(false); expect(h.window.webContents.reload).not.toHaveBeenCalled();
    expect(h.options[0]).toMatchObject({ type: 'error', title: 'AIMuse editor', message: 'The editor process stopped.', buttons: ['Reload editor', 'Later'], defaultId: 1, cancelId: 1, noLink: true });
    expect(h.options[0].detail).toContain('current project state'); expect(h.options[0].detail).toContain('Engine and agent work can continue independently'); expect(JSON.stringify(h.options[0])).not.toMatch(/private token|privatePath|project\.aimuse|123/);
    h.choices[0].resolve({ response: 0 }); await settled(); expect(h.window.webContents.reload).toHaveBeenCalledOnce(); expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalledWith(true);
    h.window.webContents.emit('did-finish-load'); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(true);
  });
  it.each([1, 2, -1])('keeps the engine-only presentation without reload for response %i', async response => {
    const h = harness(); h.gone(); h.choices[0].resolve({ response }); await settled(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false);
  });
  it('coalesces faults during one prompt and permits a fresh fault after explicit reload', async () => {
    const h = harness(); h.gone(); h.gone({ reason: 'oom', privateData: 'must not appear' }); expect(h.dependencies.showDialog).toHaveBeenCalledOnce();
    h.choices[0].resolve({ response: 0 }); await settled(); h.window.webContents.emit('did-finish-load'); h.gone(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); h.choices[1].resolve({ response: 1 }); await settled(); expect(h.window.webContents.reload).toHaveBeenCalledOnce();
  });
  it('keeps a reentrant replacement prompt owned when reload emits a new fault before the old choice settles', async () => {
    const h = harness(); h.gone(); h.window.webContents.reload.mockImplementationOnce(() => { h.window.webContents.emit('did-start-loading'); h.gone({ reason: 'launch-failed' }); });
    h.choices[0].resolve({ response: 0 }); await settled(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); expect(h.options[0].signal?.aborted).toBe(true); expect(h.options[1].signal?.aborted).toBe(false);
    h.gone(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(2); h.choices[1].resolve({ response: 0 }); await settled(); expect(h.window.webContents.reload).toHaveBeenCalledTimes(2);
  });
  it.each(['did-start-loading', 'did-finish-load'] as const)('retires a prompt after %s so an old choice cannot reload a current page', async event => {
    const h = harness(); h.gone(); h.window.webContents.emit(event); expect(h.options[0].signal?.aborted).toBe(true); h.choices[0].resolve({ response: 0 }); await settled(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
    expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(event === 'did-finish-load');
  });
  it.each(['closed', 'destroyed'] as const)('aborts a prompt and removes its listeners on %s', async event => {
    const h = harness(); h.gone(); if (event === 'closed') { h.window.destroyed = true; h.window.emit(event); } else { h.window.webContents.destroyed = true; h.window.webContents.emit(event); }
    expect(h.options[0].signal?.aborted).toBe(true); expect(h.window.listenerCount('closed')).toBe(0); for (const name of ['render-process-gone', 'did-start-loading', 'did-finish-load', 'destroyed']) expect(h.window.webContents.listenerCount(name)).toBe(0);
    expect(h.dependencies.setRendererAvailable).toHaveBeenLastCalledWith(false);
    h.choices[0].resolve({ response: 0 }); await settled(); h.gone(); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(h.window.webContents.reload).not.toHaveBeenCalled(); h.dispose();
  });
  it.each(['shutdown', 'replacement', 'window destroyed', 'contents destroyed'] as const)('ignores a late Reload choice after %s', async kind => {
    const h = harness(); h.gone(); if (kind === 'shutdown') h.setAllowed(false); if (kind === 'replacement') h.setCurrent(false); if (kind === 'window destroyed') h.window.destroyed = true; if (kind === 'contents destroyed') h.window.webContents.destroyed = true;
    h.choices[0].resolve({ response: 0 }); await settled(); expect(h.window.webContents.reload).not.toHaveBeenCalled();
  });
  it('never starts a recovery prompt for a retired, destroyed or shutting-down window', () => {
    for (const kind of ['retired', 'window', 'contents', 'shutdown']) {
      const h = harness(); if (kind === 'retired') h.setCurrent(false); if (kind === 'window') h.window.destroyed = true; if (kind === 'contents') h.window.webContents.destroyed = true; if (kind === 'shutdown') h.setAllowed(false); h.gone(); expect(h.dependencies.showDialog).not.toHaveBeenCalled(); if (kind === 'retired') expect(h.dependencies.setRendererAvailable).not.toHaveBeenCalled();
    }
  });
  it('treats a clean exit as unavailable without offering crash recovery', () => {
    const h = harness(); h.gone({ reason: 'clean-exit' }); expect(h.dependencies.showDialog).not.toHaveBeenCalled(); expect(h.dependencies.setRendererAvailable).toHaveBeenCalledWith(false); expect(h.window.webContents.reload).not.toHaveBeenCalled();
  });
  it.each([null, undefined, 'private reason', { get reason() { throw new Error('private reason getter'); } }])('contains unknown/hostile details without using them in the dialog', async details => {
    const h = harness(); // Emit explicitly so undefined is not replaced by the harness default.
    h.window.webContents.emit('render-process-gone', {}, details); expect(h.dependencies.showDialog).toHaveBeenCalledOnce(); expect(JSON.stringify(h.options[0])).not.toContain('private reason'); h.choices[0].resolve({ response: 1 }); await settled();
  });
  it('contains dialog rejection and a reload throw, retaining a later explicit attempt', async () => {
    const h = harness(); h.gone(); h.choices[0].reject(new Error('Private native dialog error')); await settled(); h.gone(); h.window.webContents.reload.mockImplementationOnce(() => { throw new Error('Private reload error'); }); h.choices[1].resolve({ response: 0 }); await settled(); h.gone(); expect(h.dependencies.showDialog).toHaveBeenCalledTimes(3); h.choices[2].resolve({ response: 1 }); await settled(); expect(h.window.webContents.reload).toHaveBeenCalledOnce();
  });
  it('contains presentation/admission adapter failures and makes disposal idempotent', async () => {
    const h = harness(); h.dependencies.setRendererAvailable.mockImplementation(() => { throw new Error('private presentation failure'); }); h.dependencies.canRecover.mockImplementation(() => { throw new Error('private admission failure'); }); expect(() => h.gone()).not.toThrow(); await settled(); expect(h.dependencies.showDialog).not.toHaveBeenCalled(); expect(() => h.dispose()).not.toThrow(); h.dispose();
  });
  it('keeps listeners owned across repeated installation/disposal without touching other window listeners', () => {
    const window = new Window(); const unrelated = vi.fn(); window.webContents.on('did-finish-load', unrelated);
    for (let i = 0; i < 3; i += 1) {
      const { dispose } = installEditorProcessRecovery(window, { isCurrent: () => true, canRecover: () => true, setRendererAvailable: () => undefined, loadEntry: async () => undefined, showDialog: async () => ({ response: 1 }) }); expect(window.webContents.listenerCount('render-process-gone')).toBe(1); dispose(); expect(window.webContents.listenerCount('render-process-gone')).toBe(0); expect(window.webContents.listenerCount('did-finish-load')).toBe(1);
    }
    window.webContents.emit('did-finish-load'); expect(unrelated).toHaveBeenCalledOnce();
  });
});
