import { IPC, type WorkspaceEvent } from '../common/contracts';

export interface EditorEventWindow {
  isDestroyed(): boolean;
  webContents: { isDestroyed(): boolean; send(channel: string, event: WorkspaceEvent): void };
}

/** Editor delivery cannot change a canonical operation's outcome or stop its other observers. */
export function sendEditorEvent(window: EditorEventWindow | undefined, event: WorkspaceEvent): boolean {
  try {
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false;
    window.webContents.send(IPC.event, event);
    return true;
  } catch { return false; } // A frame can disappear between the liveness check and send.
}
