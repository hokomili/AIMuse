import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@aimuse/core';
import { IPC } from '../../src/common/contracts';

type Failure = 'permission check' | 'permission request' | 'protocol' | 'constructor' | 'window security';
const instanceId = '11111111-1111-4111-8111-111111111111'; const profileId = 'a'.repeat(64);
function deferred() { let resolve!: () => void; const promise = new Promise<void>(yes => { resolve = yes; }); return { promise, resolve }; }

async function entryFixture(options: { headless?: boolean; failure?: Failure; failures?: number; protocolHold?: ReturnType<typeof deferred>; destroyFailure?: boolean; entryFailure?: 'page' | 'preload' } = {}) {
  vi.resetModules(); const model = createProject('song', 'Retained canonical project'); const before = structuredClone(model); const events: string[] = []; let remaining = options.failures ?? 1; let initialization: Promise<unknown> | undefined;
  const fail = (point: Failure) => { events.push(point); if (point === options.failure && remaining-- > 0) throw new Error('Private injected ' + point + ' failure.'); };
  const contentsList: Contents[] = []; const windows: Window[] = []; const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>(); const acknowledgments: Array<{ id: string; status: string; reason?: string }> = []; const begun = new Set<string>();
  class Contents extends EventEmitter { destroyed = false; mainFrame = { url: 'aimuse://app/index.html' }; isDestroyed() { return this.destroyed; } setWindowOpenHandler = vi.fn(() => fail('window security')); reload = vi.fn(); send = vi.fn(); }
  class Window extends EventEmitter {
    destroyed = false; webContents: Contents; show = vi.fn(); focus = vi.fn(); restore = vi.fn();
    constructor(readonly settings: unknown) { super(); fail('constructor'); this.webContents = new Contents(); contentsList.push(this.webContents); windows.push(this); }
    isDestroyed() { return this.destroyed; } isMinimized() { return false; }
    loadURL = vi.fn(async () => { this.webContents.emit('did-start-loading'); if (options.entryFailure === 'page') { this.webContents.emit('did-fail-load', {}, -6, 'Private page failure.', 'file:///private/path', true); throw new Error('Private page failure.'); } if (options.entryFailure === 'preload') this.webContents.emit('preload-error', {}, '/private/preload.js', new Error('Private preload failure.')); this.webContents.emit('did-finish-load'); this.emit('ready-to-show'); });
    destroy = vi.fn(() => { if (options.destroyFailure) throw new Error('Private destroy failure.'); this.destroyed = true; this.webContents.destroyed = true; this.webContents.emit('destroyed'); this.emit('closed'); });
  }
  const runtime = { start: vi.fn(async () => undefined), stop: vi.fn(async () => undefined), setUiAttached: vi.fn<(attached: boolean) => void>(), projects: { getMcpInfo: () => ({ running: true }), on: vi.fn(), getProjects: () => [], snapshot: () => ({ activeProject: model }) }, mcp: { connection: () => ({ instanceId, profileId }), beginShowAcknowledgement: (id: string) => { if (begun.has(id)) return false; begun.add(id); return true; }, completeShowAcknowledgement: (id: string, status: string, reason?: string) => { acknowledgments.push({ id, status, ...(reason ? { reason } : {}) }); } } };
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getAppPath: () => '/fixture/app', getPath: () => '/fixture/profile', getVersion: () => 'fixture', requestSingleInstanceLock: () => true, disableHardwareAcceleration: vi.fn(), setActivationPolicy: vi.fn(), setName: vi.fn(), setPath: vi.fn(), quit: vi.fn(), exit: vi.fn(), dock: { hide: vi.fn(), show: vi.fn(async () => undefined) }, whenReady: () => ({ then: (callback: () => Promise<void>) => { initialization = Promise.resolve().then(callback); void initialization.catch(() => undefined); return initialization; } }) });
  const clipboard = { readText: vi.fn(() => { throw new Error('Unexpected real clipboard read.'); }), writeText: vi.fn(() => { throw new Error('Unexpected real clipboard write.'); }) }; const showDialog = vi.fn(async () => ({ response: 1 }));
  const protocol = { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn(async () => { fail('protocol'); await options.protocolHold?.promise; }) }; const permissions = { setPermissionCheckHandler: vi.fn(() => fail('permission check')), setPermissionRequestHandler: vi.fn(() => fail('permission request')) };
  vi.doMock('electron', () => ({ app, BrowserWindow: Window, clipboard, dialog: { showMessageBox: showDialog }, ipcMain: { handle: (channel: string, callback: (event: unknown, ...args: unknown[]) => unknown) => { handlers.set(channel, callback); } }, Menu: { buildFromTemplate: vi.fn(value => value), setApplicationMenu: vi.fn() }, protocol, session: { defaultSession: permissions }, net: { fetch: vi.fn(() => { throw new Error('Unexpected native fetch.'); }) } }));
  vi.doMock('../../src/main/engine-runtime', () => ({ EngineRuntime: class { constructor() { return runtime; } } }));
  vi.doMock('../../src/main/mcp-bridge-entry', () => ({ bootstrapMcpBridgeEntry: () => ({ requested: false }), buildMcpBridgeLaunch: () => { throw new Error('Unexpected bridge launch.'); } }));
  vi.doMock('../../src/main/mcp-stdio-bridge', () => ({ runMcpStdioBridge: () => { throw new Error('Unexpected native bridge.'); } }));
  vi.doMock('../../src/main/persistence', () => ({ atomicWriteFile: () => { throw new Error('Unexpected file write.'); }, unpackProjectPack: () => { throw new Error('Unexpected pack access.'); } }));
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined); vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'fixture');
  const originalArguments = process.argv; process.argv = [process.execPath, 'fixture-main', ...(options.headless ? ['--headless'] : [])]; try { await import('../../src/main/main'); } finally { process.argv = originalArguments; }
  expect(initialization).toBeDefined(); let requestNumber = 0;
  const show = (changes: Record<string, unknown> = {}) => { const id = '22222222-2222-4222-8222-' + String(++requestNumber).padStart(12, '0'); app.emit('second-instance', {}, [], '/fixture', { command: 'show', instanceId, profileId, showRequestId: id, ...changes }); return id; };
  const settledShow = async (changes: Record<string, unknown> = {}) => { const id = show(changes); await vi.waitFor(() => expect(acknowledgments.some(ack => ack.id === id)).toBe(true)); return acknowledgments.find(ack => ack.id === id)!; };
  return { model, before, events, windows, contentsList, handlers, runtime, app, clipboard, protocol, permissions, showDialog, initialization: initialization!, acknowledgments, show, settledShow };
}
afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('electron'); vi.doUnmock('../../src/main/engine-runtime'); vi.doUnmock('../../src/main/mcp-bridge-entry'); vi.doUnmock('../../src/main/mcp-stdio-bridge'); vi.doUnmock('../../src/main/persistence'); });

describe('actual main entry with inert desktop/runtime adapters', () => {
  it('initial protocol rejection retains engine readiness for a later admitted retry', async () => {
    const h = await entryFixture({ failure: 'protocol' }); await expect(h.initialization).resolves.toBeUndefined(); expect(h.runtime.start).toHaveBeenCalledOnce(); expect(h.windows).toEqual([]); expect(h.runtime.stop).not.toHaveBeenCalled();
    expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.windows).toHaveLength(1); expect(h.protocol.handle).toHaveBeenCalledTimes(2); expect(h.model).toEqual(h.before); expect(h.showDialog).not.toHaveBeenCalled();
  });

  it('a later explicit show retries a rejected surface once without restarting the headless engine', async () => {
    const h = await entryFixture({ headless: true, failure: 'protocol' }); await h.initialization; expect(h.protocol.handle).not.toHaveBeenCalled(); expect(await h.settledShow()).toMatchObject({ status: 'rejected', reason: 'window-error' }); expect(h.windows).toEqual([]);
    expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.windows).toHaveLength(1); expect(h.protocol.handle).toHaveBeenCalledTimes(2); expect(h.runtime.start).toHaveBeenCalledOnce(); expect(h.runtime.stop).not.toHaveBeenCalled(); expect(h.model).toEqual(h.before);
  });

  it.each(['permission check', 'permission request', 'constructor', 'window security'] as const)('contains initial %s failure and keeps the engine available for explicit retry', async failure => {
    const h = await entryFixture({ failure }); await expect(h.initialization).resolves.toBeUndefined(); expect(h.runtime.start).toHaveBeenCalledOnce(); expect(h.runtime.setUiAttached).not.toHaveBeenCalledWith(true); expect(h.windows.every(window => window.destroyed)).toBe(true); expect(h.windows.every(window => !window.loadURL.mock.calls.length)).toBe(true);
    expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.windows.filter(window => !window.destroyed)).toHaveLength(1); expect(h.runtime.setUiAttached).toHaveBeenLastCalledWith(true); expect(h.runtime.stop).not.toHaveBeenCalled(); expect(h.model).toEqual(h.before);
  });

  it('does not publish or trust a partially configured failed window and reuses successful surface setup', async () => {
    const h = await entryFixture({ failure: 'window security' }); await h.initialization; const failed = h.windows[0]; expect(failed.destroy).toHaveBeenCalledOnce(); expect(failed.show).not.toHaveBeenCalled(); expect(failed.focus).not.toHaveBeenCalled(); expect(() => h.handlers.get(IPC.bootstrap)!({ sender: failed.webContents, senderFrame: failed.webContents.mainFrame })).toThrow();
    expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.protocol.handle).toHaveBeenCalledOnce(); const current = h.windows[1]; expect(h.handlers.get(IPC.bootstrap)!({ sender: current.webContents, senderFrame: current.webContents.mainFrame })).toEqual({ activeProject: h.model }); expect(h.clipboard.readText).not.toHaveBeenCalled(); expect(h.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('keeps an unpublished window untrusted even when native destruction also rejects', async () => {
    const h = await entryFixture({ failure: 'window security', destroyFailure: true }); await expect(h.initialization).resolves.toBeUndefined(); const failed = h.windows[0]; expect(failed.destroy).toHaveBeenCalledOnce(); expect(failed.loadURL).not.toHaveBeenCalled(); expect(() => h.handlers.get(IPC.bootstrap)!({ sender: failed.webContents, senderFrame: failed.webContents.mainFrame })).toThrow(); expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.windows).toHaveLength(2); expect(h.model).toEqual(h.before);
  });

  it('requires a new admitted show after repeated failures and does not retry from ordinary activation', async () => {
    const h = await entryFixture({ headless: true, failure: 'protocol', failures: 2 }); await h.initialization; expect(await h.settledShow()).toMatchObject({ status: 'rejected', reason: 'window-error' }); h.app.emit('activate'); await new Promise<void>(resolve => setImmediate(resolve)); expect(h.protocol.handle).toHaveBeenCalledOnce(); expect(h.windows).toEqual([]);
    expect(await h.settledShow()).toMatchObject({ status: 'rejected', reason: 'window-error' }); expect(h.protocol.handle).toHaveBeenCalledTimes(2); expect(await h.settledShow()).toMatchObject({ status: 'accepted' }); expect(h.protocol.handle).toHaveBeenCalledTimes(3); expect(h.runtime.start).toHaveBeenCalledOnce();
  });

  it('keeps failed legacy opens contained and permits the next explicit launch to retry', async () => {
    const h = await entryFixture({ headless: true, failure: 'protocol' }); await h.initialization; h.app.emit('second-instance', {}, [], '/fixture', { command: 'show' }); await vi.waitFor(() => expect(h.protocol.handle).toHaveBeenCalledOnce()); expect(h.windows).toEqual([]); expect(h.acknowledgments).toEqual([]); h.app.emit('second-instance', {}, [], '/fixture', { command: 'show' }); await vi.waitFor(() => expect(h.windows).toHaveLength(1)); expect(h.protocol.handle).toHaveBeenCalledTimes(2); expect(h.runtime.start).toHaveBeenCalledOnce();
  });

  it('serializes concurrent admitted retries into one window and one successful surface', async () => {
    const h = await entryFixture({ headless: true, failure: 'protocol' }); await h.initialization; await h.settledShow(); const first = h.show(); const second = h.show(); await vi.waitFor(() => expect(h.acknowledgments).toHaveLength(3)); expect(h.acknowledgments.filter(ack => ack.id === first || ack.id === second).map(ack => ack.status)).toEqual(['accepted', 'accepted']); expect(h.windows).toHaveLength(1); expect(h.protocol.handle).toHaveBeenCalledTimes(2); expect(h.windows[0].loadURL).toHaveBeenCalledExactlyOnceWith('aimuse://app/index.html');
  });

  it.each([{ instanceId: '33333333-3333-4333-8333-333333333333' }, { profileId: 'b'.repeat(64) }])('does not initialize a surface for a rejected bound show %j', async changes => {
    const h = await entryFixture({ headless: true }); await h.initialization; expect(await h.settledShow(changes)).toMatchObject({ status: 'rejected' }); expect(h.protocol.handle).not.toHaveBeenCalled(); expect(h.windows).toEqual([]); expect(h.runtime.start).toHaveBeenCalledOnce();
  });

  it('does not construct a window when shutdown closes admission during surface setup', async () => {
    const hold = deferred(); const h = await entryFixture({ headless: true, protocolHold: hold }); await h.initialization; const id = h.show(); await vi.waitFor(() => expect(h.protocol.handle).toHaveBeenCalledOnce()); h.app.emit('before-quit', { preventDefault: vi.fn() }); await vi.waitFor(() => expect(h.runtime.stop).toHaveBeenCalledOnce()); hold.resolve(); await vi.waitFor(() => expect(h.acknowledgments.find(ack => ack.id === id)).toMatchObject({ status: 'rejected', reason: 'window-error' })); expect(h.windows).toEqual([]); expect(h.model).toEqual(h.before);
  });

  it.each(['page', 'preload'] as const)('retains the configured %s recovery window with an honest initial show failure', async entryFailure => {
    const h = await entryFixture({ headless: true, entryFailure }); await expect(h.initialization).resolves.toBeUndefined(); expect(await h.settledShow()).toMatchObject({ status: 'rejected', reason: 'window-error' }); expect(h.windows).toHaveLength(1); expect(h.windows[0].destroy).not.toHaveBeenCalled(); expect(h.runtime.setUiAttached).not.toHaveBeenCalledWith(true); expect(h.runtime.start).toHaveBeenCalledOnce(); expect(h.runtime.stop).not.toHaveBeenCalled(); expect(h.model).toEqual(h.before); expect(h.showDialog).toHaveBeenCalledOnce(); expect(JSON.stringify(h.showDialog.mock.calls)).not.toContain('Private');
  });
});
