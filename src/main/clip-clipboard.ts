import { parseClipClipboard, serializeClipClipboard } from '../common/clip-clipboard';

/** Injectable access: maintainer checks never read or replace the user's clipboard. */
export function createClipClipboardAccess(clipboard: { readText(): string; writeText(text: string): void }) {
  return {
    read() {
      let text: string; try { text = clipboard.readText(); } catch { throw new Error('Cannot read the system clipboard. Copy the clips again and retry.'); }
      return parseClipClipboard(text);
    },
    write(value: unknown) {
      const text = serializeClipClipboard(value);
      try { clipboard.writeText(text); } catch { throw new Error('Cannot write to the system clipboard. Try again.'); }
    },
  };
}
