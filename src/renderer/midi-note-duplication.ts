import type { MidiClip, ProjectOperation } from '@aimuse/core';
import { entity } from './editor-helpers';
import { selectedNotes } from './midi-note-group';
import { musicalNoteValues, validateMidiNoteClipboard, type MidiNoteValues } from '../common/midi-note-clipboard';

export interface NotePhrase { notes: MidiNoteValues[]; startTick: number; endTick: number }

/** Capture a detached musical draft; later source changes cannot silently alter it. */
export function captureNotePhrase(clip: MidiClip, ids: string[]): NotePhrase {
  const notes = selectedNotes(clip, ids);
  if (notes.length > 512) throw new Error('Phrase actions support up to 512 notes per edit. Select fewer notes.');
  for (const note of notes) if (!Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)) throw new Error('These notes exceed exact timing bounds. Correct them before copying or duplicating.');
  return { notes: notes.map(musicalNoteValues), startTick: Math.min(...notes.map(note => note.startTick)), endTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)) };
}

export function clipboardFromPhrase(phrase: NotePhrase) {
  return validateMidiNoteClipboard({ format: 'aimuse-midi-notes', version: 1, ppq: 960, notes: phrase.notes.map(note => ({ ...musicalNoteValues(note), startTick: note.startTick - phrase.startTick })) });
}

export function phraseFromClipboard(value: unknown): NotePhrase {
  const { notes } = validateMidiNoteClipboard(value);
  return { notes, startTick: 0, endTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)) };
}

export function duplicateNotePhrase(clip: MidiClip, phrase: NotePhrase, destination: string) {
  const startTick = Number(destination); const maximum = Number.MAX_SAFE_INTEGER - (phrase.endTick - phrase.startTick);
  if (!destination.trim() || !Number.isSafeInteger(startTick) || startTick < 0 || startTick > maximum) throw new Error(`Start tick must be a whole number from 0 to ${maximum}.`);
  const notes = phrase.notes.map(note => ({
    ...entity('note'), startTick: startTick + (note.startTick - phrase.startTick), durationTicks: note.durationTicks,
    pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability,
  }));
  const operations: Array<Extract<ProjectOperation, { kind: 'midi.note.add' }>> = notes.map((note, index) => ({ kind: 'midi.note.add', clipId: clip.id, note, expectedRevision: clip.revision + index }));
  return { notes, operations };
}
