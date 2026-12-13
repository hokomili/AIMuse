import type { MessageBoxOptions } from 'electron';

type ContentEvent = 'render-process-gone' | 'did-start-loading' | 'did-finish-load' | 'did-fail-load' | 'preload-error' | 'destroyed';
type Listener = (...args: unknown[]) => void;
export interface RecoveryWindow {
  isDestroyed(): boolean;
  on(event: 'closed', listener: Listener): unknown;
  removeListener(event: 'closed', listener: Listener): unknown;
  webContents: {
    isDestroyed(): boolean;
    on(event: ContentEvent, listener: Listener): unknown;
    removeListener(event: ContentEvent, listener: Listener): unknown;
    reload(): void;
  };
}
export interface EditorProcessRecoveryDependencies {
  isCurrent(): boolean;
  canRecover(): boolean;
  setRendererAvailable(available: boolean): void;
  /** Always loads the application-owned entry; event/error URLs are never navigation authority. */
  loadEntry(): Promise<void>;
  showDialog(options: MessageBoxOptions): Promise<{ response: number }>;
}
export interface EditorRecoveryHandle {
  dispose(): void;
  loadEntry(): Promise<boolean>;
  reload(): Promise<boolean>;
}

/** Owns explicit editor recovery without engine restart or mutation replay. */
export function installEditorProcessRecovery(window: RecoveryWindow, dependencies: EditorProcessRecoveryDependencies): EditorRecoveryHandle {
  const contents = window.webContents; let disposed = false; let generation = 0; let pending: AbortController | undefined; let loadFailed = false; let preloadFailed = false;
  const present = () => {
    try { return !disposed && dependencies.isCurrent() && !window.isDestroyed() && !contents.isDestroyed(); }
    catch { return false; }
  };
  const available = (value: boolean) => { try { if (!disposed && dependencies.isCurrent() && (!value || present())) dependencies.setRendererAvailable(value); } catch { /* Presentation feedback cannot stop the engine. */ } };
  const invalidate = () => { generation += 1; const previous = pending; pending = undefined; try { previous?.abort(); } catch { /* Generation ownership still rejects obsolete replies. */ } };
  const loadEntry = async (): Promise<boolean> => {
    try { if (!present() || !dependencies.canRecover()) return false; } catch { return false; }
    invalidate(); loadFailed = false; preloadFailed = false; available(false); const subject = generation;
    // HTML can finish even when the privileged bridge failed to initialize.
    // Keep both availability and the initial show acknowledgement honest.
    try { await dependencies.loadEntry(); return !preloadFailed; }
    catch (error) {
      // did-fail-load owns ordinary failures. Only an adapter failure before navigation
      // needs this fallback; a retired attempt cannot affect a replacement page.
      let aborted = false;
      try { aborted = typeof error === 'object' && error !== null && ((error as { code?: unknown }).code === 'ERR_ABORTED' || (error as { errno?: unknown }).errno === -3); } catch { /* Keep unknown errors private. */ }
      if (!aborted && subject === generation && present()) { loadFailed = true; available(false); void recover('page'); }
      return false;
    }
  };
  const reload = async (): Promise<boolean> => {
    try {
      if (!present() || !dependencies.canRecover()) return false;
      if (loadFailed) return await loadEntry();
      contents.reload(); return true;
    } catch { return false; }
  };
  const recover = async (kind: 'process' | 'page' | 'preload') => {
    if (!present() || pending) return;
    const controller = new AbortController(); const subject = generation;
    try {
      if (!dependencies.canRecover()) return;
      pending = controller;
      const choice = await dependencies.showDialog({
        type: 'error', title: 'AIMuse editor', message: kind === 'preload' ? 'The editor bridge did not start.' : kind === 'page' ? 'The editor page did not load.' : 'The editor process stopped.',
        detail: 'Reload the editor to reconnect to current project state. Engine and agent work can continue independently. Local unsent drafts may be lost; edits already sent may still settle.',
        buttons: ['Reload editor', 'Later'], defaultId: 1, cancelId: 1, noLink: true, signal: controller.signal,
      });
      if (choice.response === 0 && !controller.signal.aborted && subject === generation && present() && dependencies.canRecover()) {
        await reload();
      }
    } catch { /* The existing View → Reload command remains available after a dialog/reload failure. */ }
    finally { if (pending === controller) pending = undefined; }
  };
  const gone: Listener = (_event, details) => {
    available(false);
    let clean = false;
    try { clean = typeof details === 'object' && details !== null && (details as { reason?: unknown }).reason === 'clean-exit'; } catch { /* Keep the fixed generic recovery message. */ }
    if (!clean) void recover('process');
  };
  const failed: Listener = (_event, code, _description, _url, isMainFrame) => {
    if (!present() || isMainFrame !== true || typeof code !== 'number' || !Number.isInteger(code) || code >= 0 || code === -3) return;
    loadFailed = true; available(false); void recover('page');
  };
  const preload = () => {
    if (!present()) return;
    // Do not inspect, copy or navigate to the supplied error/path. This window
    // owns the app preload; recovery always retries its captured fixed entry.
    loadFailed = true; preloadFailed = true; available(false); void recover('preload');
  };
  const loading = () => { invalidate(); loadFailed = false; preloadFailed = false; available(false); };
  const loaded = () => { if (!loadFailed) { invalidate(); available(true); } };
  const dispose = () => {
    if (disposed) return;
    available(false); disposed = true; invalidate();
    contents.removeListener('render-process-gone', gone); contents.removeListener('did-start-loading', loading); contents.removeListener('did-finish-load', loaded); contents.removeListener('did-fail-load', failed); contents.removeListener('preload-error', preload); contents.removeListener('destroyed', dispose); window.removeListener('closed', dispose);
  };
  contents.on('render-process-gone', gone); contents.on('did-start-loading', loading); contents.on('did-finish-load', loaded); contents.on('did-fail-load', failed); contents.on('preload-error', preload); contents.on('destroyed', dispose); window.on('closed', dispose);
  return { dispose, loadEntry, reload };
}
