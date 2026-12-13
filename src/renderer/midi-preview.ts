import type { MidiClip } from '@aimuse/core';

export interface MidiPreviewRect { key: string; left: number; width: number; bottom: number }
export const MIDI_PREVIEW_LIMIT = 256;

/** Bounded note overview in clip-relative percentages, not an audio waveform. */
export function midiPreview(clip: MidiClip): { rectangles: MidiPreviewRect[]; truncated: boolean; emptyLabel: string } {
  const emptyLabel = clip.noteOrder.length ? 'No notes in range' : 'No notes';
  const cycle = clip.loopEnabled ? clip.loopLengthTicks : clip.durationTicks;
  if (cycle === undefined || !Number.isSafeInteger(cycle) || cycle < 1) return { rectangles: [], truncated: false, emptyLabel: 'Set loop length' };
  const notes = clip.noteOrder.map(id => clip.notes[id]).filter(note => note && note.startTick < Math.min(cycle, clip.durationTicks)).sort((a, b) => a.startTick - b.startTick);
  if (!notes.length) return { rectangles: [], truncated: false, emptyLabel };
  const low = Math.max(0, notes.reduce((pitch, note) => Math.min(pitch, note.pitch), 127) - 2);
  const high = Math.min(127, notes.reduce((pitch, note) => Math.max(pitch, note.pitch), 0) + 2);
  const rectangles: MidiPreviewRect[] = [];
  for (let base = 0; base < clip.durationTicks; base += cycle) {
    for (const note of notes) {
      const start = base + note.startTick;
      if (start >= clip.durationTicks) break;
      if (rectangles.length === MIDI_PREVIEW_LIMIT) return { rectangles, truncated: true, emptyLabel };
      const end = Math.min(start + note.durationTicks, base + cycle, clip.durationTicks);
      const left = start / clip.durationTicks * 100;
      rectangles.push({ key: `${note.id}:${base}`, left, width: Math.min(100 - left, Math.max(0.5, (end - start) / clip.durationTicks * 100)), bottom: (note.pitch - low) / Math.max(1, high - low) * 85 });
    }
    if (!clip.loopEnabled) break;
  }
  return { rectangles, truncated: false, emptyLabel };
}
