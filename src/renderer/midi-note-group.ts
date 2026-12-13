import type { MidiClip, MidiNote, ProjectOperation } from '@aimuse/core';

export type NoteTiming = Pick<MidiNote, 'startTick' | 'durationTicks' | 'pitch'>;
export type NotePreview = Record<string, NoteTiming & Partial<Pick<MidiNote, 'velocity'>>>;
export type NoteProperty = 'startTick' | 'durationTicks' | 'pitch' | 'velocity' | 'channel';

export function selectedNotes(clip: MidiClip, ids: string[]): MidiNote[] {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !clip.notes[id])) throw new Error('Select existing MIDI notes before editing.');
  return ids.map(id => clip.notes[id]);
}

function editableNotes(notes: MidiNote[]) {
  if (!notes.length || notes.length > 512) throw new Error('Group note edits support up to 512 notes per edit. Select fewer notes.');
  for (const note of notes) if (!Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('These notes exceed exact timing or pitch bounds. Correct their values before a group edit.');
}

/** Bound one shared delta so relative timing, intervals and length differences survive. */
export function previewNoteGroup(notes: MidiNote[], mode: 'move' | 'resize', ticks: number, pitch = 0): NotePreview {
  editableNotes(notes);
  if (!Number.isSafeInteger(ticks) || !Number.isSafeInteger(pitch)) throw new Error('Note edits require integer tick and pitch changes.');
  let minimumTicks = -Number.MAX_SAFE_INTEGER; let maximumTicks = Number.MAX_SAFE_INTEGER;
  let minimumPitch = -127; let maximumPitch = 127;
  for (const note of notes) {
    minimumTicks = Math.max(minimumTicks, mode === 'move' ? -note.startTick : 1 - note.durationTicks);
    maximumTicks = Math.min(maximumTicks, Number.MAX_SAFE_INTEGER - note.startTick - note.durationTicks);
    minimumPitch = Math.max(minimumPitch, -note.pitch); maximumPitch = Math.min(maximumPitch, 127 - note.pitch);
  }
  const deltaTicks = Math.max(minimumTicks, Math.min(maximumTicks, ticks));
  const deltaPitch = Math.max(minimumPitch, Math.min(maximumPitch, pitch));
  return Object.fromEntries(notes.map(note => [note.id, { startTick: note.startTick + (mode === 'move' ? deltaTicks : 0), durationTicks: note.durationTicks + (mode === 'resize' ? deltaTicks : 0), pitch: note.pitch + (mode === 'move' ? deltaPitch : 0) }]));
}

export function noteGroupUpdates(clip: MidiClip, preview: NotePreview): ProjectOperation[] {
  const notes = selectedNotes(clip, Object.keys(preview)); editableNotes(notes);
  const operations: ProjectOperation[] = [];
  for (const note of notes) {
    const next = preview[note.id];
    const changes: Partial<NoteTiming & Pick<MidiNote, 'velocity'>> = {};
    for (const key of ['startTick', 'durationTicks', 'pitch', 'velocity'] as const) if (next[key] !== undefined && note[key] !== next[key]) changes[key] = next[key];
    if (!Object.keys(changes).length) continue;
    operations.push({ kind: 'midi.note.update', clipId: clip.id, noteId: note.id, changes, expectedRevision: clip.revision + operations.length });
  }
  return operations;
}

/** Preserve normalized dynamics with a shared delta bounded by every group member. */
export function previewNoteVelocities(notes: MidiNote[], delta: number): NotePreview {
  editableNotes(notes);
  if (!Number.isFinite(delta)) throw new Error('Velocity changes must be finite.');
  for (const note of notes) if (!Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) throw new Error('Invalid MIDI velocity. Correct the note before editing.');
  const bounded = Math.max(-Math.min(...notes.map(note => note.velocity)), Math.min(1 - Math.max(...notes.map(note => note.velocity)), delta));
  return Object.fromEntries(notes.map(note => [note.id, { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: Math.max(0, Math.min(1, note.velocity + bounded)) }]));
}

export function noteGroupProperty(clip: MidiClip, ids: string[], primaryId: string, property: NoteProperty, value: number): ProjectOperation[] {
  const notes = selectedNotes(clip, ids); editableNotes(notes);
  const primary = notes.find(note => note.id === primaryId);
  if (!primary || !Number.isFinite(value)) throw new Error('Choose an active MIDI note and a finite value.');
  if (property === 'startTick' || property === 'durationTicks' || property === 'pitch') {
    const delta = Math.round(value) - primary[property];
    return noteGroupUpdates(clip, previewNoteGroup(notes, property === 'durationTicks' ? 'resize' : 'move', property === 'pitch' ? 0 : delta, property === 'pitch' ? delta : 0));
  }
  if ((property === 'velocity' && (value < 0 || value > 1)) || (property === 'channel' && (!Number.isInteger(value) || value < 0 || value > 15))) throw new Error('Invalid MIDI velocity or channel.');
  return notes.filter(note => note[property] !== value).map((note, index) => ({ kind: 'midi.note.update', clipId: clip.id, noteId: note.id, changes: { [property]: value }, expectedRevision: clip.revision + index }));
}

export function deleteNoteGroup(clip: MidiClip, ids: string[]): ProjectOperation[] {
  const notes = selectedNotes(clip, ids);
  if (notes.length > 512) throw new Error('Deletion supports up to 512 notes per edit. Select fewer notes.');
  return notes.map((note, index) => ({ kind: 'midi.note.delete', clipId: clip.id, noteId: note.id, expectedRevision: clip.revision + index }));
}
