import { parseMidiNoteClipboard, serializeMidiNoteClipboard } from '../common/midi-note-clipboard';

/** Injectable adapter: maintainer tests never read or replace the user's clipboard. */
export function createMidiNoteClipboardAccess(clipboard: { readText(): string; writeText(text: string): void }) {
  return {
    read() {
      let text: string; try { text = clipboard.readText(); } catch { throw new Error('Cannot read the system clipboard. Try copying the notes again.'); }
      return parseMidiNoteClipboard(text);
    },
    write(value: unknown) {
      const text = serializeMidiNoteClipboard(value);
      try { clipboard.writeText(text); } catch { throw new Error('Cannot write to the system clipboard. Try again.'); }
    },
  };
}
