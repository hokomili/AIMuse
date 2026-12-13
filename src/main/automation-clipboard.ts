import { parseAutomationClipboard, serializeAutomationClipboard } from '../common/automation-clipboard';

/** Injectable adapter; maintainer tests never access the user's system clipboard. */
export function createAutomationClipboardAccess(clipboard: { readText(): string; writeText(text: string): void }) {
  return {
    read() {
      let text: string; try { text = clipboard.readText(); } catch { throw new Error('Cannot read the system clipboard. Try copying the automation again.'); }
      return parseAutomationClipboard(text);
    },
    write(value: unknown) {
      const text = serializeAutomationClipboard(value);
      try { clipboard.writeText(text); } catch { throw new Error('Cannot write to the system clipboard. Try again.'); }
    },
  };
}
