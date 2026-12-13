import { parseMidiEventClipboard, serializeMidiEventClipboard } from '../common/midi-event-clipboard';

/** Injectable storage keeps maintainer tests away from the user's clipboard. */
export function createMidiEventClipboardAccess(clipboard: { readText(): string; writeText(text: string): void }) {
  return {
    read() {
      let text: string; try { text = clipboard.readText(); } catch { throw new Error('Cannot read the system clipboard. Try copying the MIDI events again.'); }
      return parseMidiEventClipboard(text);
    },
    write(value: unknown) {
      const text = serializeMidiEventClipboard(value);
      try { clipboard.writeText(text); } catch { throw new Error('Cannot write to the system clipboard. Try again.'); }
    },
  };
}
