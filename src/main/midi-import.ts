import ToneMidi, { type Midi } from '@tonejs/midi';
import { parseMidi, type MidiControllerEvent, type MidiPitchBendEvent } from 'midi-file';

interface ImportedControl { ticks: number; number: number; value: number }
type ImportedTrack = Midi['tracks'][number] & { orderedControls: ImportedControl[] };
interface HeldNote { track: ImportedTrack; ticks: number; velocity: number }
export const MAX_MIDI_IMPORT_BYTES = 16 * 1024 * 1024;
export const MAX_MIDI_IMPORT_EVENTS = 200_000;
interface Channel {
  program: number;
  groups: Map<number, ImportedTrack>;
  held: Map<number, { notes: HeldNote[]; next: number }>;
  controls: Array<{ ticks: number; event: MidiControllerEvent }>;
  bends: Array<{ ticks: number; event: MidiPitchBendEvent }>;
}

/** Match note lifetimes on their original channel before grouping by program.
 * Channel controllers affect every program's voices, including held old notes. */
export function decodeMidiImport(bytes: Uint8Array): { ppq: number; tracks: ImportedTrack[] } {
  if (bytes.byteLength > MAX_MIDI_IMPORT_BYTES) throw new Error('MIDI import exceeds the 16 MiB file limit.');
  const raw = parseMidi(bytes); const ppq = raw.header.ticksPerBeat;
  if (!ppq || raw.header.framesPerSecond !== undefined) throw new Error('SMPTE-timed MIDI import is unavailable; use a file with ticks per quarter note.');
  if (raw.header.format !== 0 && raw.header.format !== 1) throw new Error('MIDI import supports format 0 and 1; independent format-2 sequences must be imported separately.');
  if (raw.tracks.reduce((count, track) => count + track.length, 0) > MAX_MIDI_IMPORT_EVENTS) throw new Error('MIDI import exceeds the 200,000 source event limit.');
  let importedEvents = 0;
  const reserve = (count: number): void => { importedEvents += count; if (importedEvents > MAX_MIDI_IMPORT_EVENTS) throw new Error('MIDI import exceeds the 200,000 event limit after program/controller expansion.'); };
  const midi = new ToneMidi.Midi();
  const tracks: ImportedTrack[] = [];
  midi.header.fromJSON({ name: '', ppq, tempos: [], timeSignatures: [], keySignatures: [], meta: [] });
  for (const source of raw.tracks) {
    const name = source.find(event => event.type === 'trackName')?.text ?? '';
    const channels = new Map<number, Channel>(); let ticks = 0;
    const group = (channel: Channel, number: number): ImportedTrack => {
      let track = channel.groups.get(channel.program);
      if (!track) {
        if (midi.tracks.length >= 170) throw new Error('MIDI file has too many populated tracks for one validated import transaction.');
        track = Object.assign(midi.addTrack(), { orderedControls: [] as ImportedControl[] }); tracks.push(track);
        track.name = name; track.channel = number; track.instrument.number = channel.program;
        channel.groups.set(channel.program, track);
      }
      return track;
    };
    const release = (channel: Channel, pitch: number, velocity: number): void => {
      const held = channel.held.get(pitch); const note = held ? held.notes[held.next++] : undefined;
      if (held && held.next >= held.notes.length) channel.held.delete(pitch);
      if (note) { reserve(1); note.track.addNote({ ticks: note.ticks, durationTicks: ticks - note.ticks, midi: pitch, velocity: note.velocity / 127, noteOffVelocity: velocity / 127 }); }
    };
    for (const event of source) {
      ticks += event.deltaTime;
      if (!Number.isSafeInteger(ticks) || ticks < 0) throw new Error('MIDI event time exceeds the supported tick range.');
      if (!('channel' in event)) continue;
      let channel = channels.get(event.channel);
      if (!channel) { channel = { program: 0, groups: new Map(), held: new Map(), controls: [], bends: [] }; channels.set(event.channel, channel); }
      if (event.type === 'programChange') channel.program = event.programNumber;
      else if (event.type === 'noteOn' && event.velocity > 0) {
        const held = channel.held.get(event.noteNumber) ?? { notes: [], next: 0 };
        held.notes.push({ track: group(channel, event.channel), ticks, velocity: event.velocity }); channel.held.set(event.noteNumber, held);
      } else if (event.type === 'noteOff' || event.type === 'noteOn') release(channel, event.noteNumber, event.velocity);
      else if (event.type === 'controller') {
        group(channel, event.channel); channel.controls.push({ ticks, event });
        if (event.controllerType === 120 || event.controllerType === 123) for (const pitch of [...channel.held.keys()]) while (channel.held.has(pitch)) release(channel, pitch, 0);
      } else if (event.type === 'pitchBend') { group(channel, event.channel); channel.bends.push({ ticks, event }); }
    }
    for (const channel of channels.values()) {
      if (channel.held.size) throw new Error(`${name || 'MIDI track'} contains notes without a note-off or all-notes-off event.`);
      reserve(channel.groups.size * (channel.controls.length + channel.bends.length));
      for (const track of channel.groups.values()) {
        // Tone's per-number buckets cannot carry the original cross-controller
        // sequence. Retain it explicitly for canonical clip import.
        for (const { ticks, event } of channel.controls) {
          const control = { ticks, number: event.controllerType, value: event.value / 127 };
          track.orderedControls.push(control); track.addCC({ ...control }); // addCC deletes its input's number.
        }
        for (const { ticks, event } of channel.bends) track.addPitchBend({ ticks, value: event.value / 8192 });
        track.endOfTrackTicks = ticks;
      }
    }
  }
  return { ppq, tracks };
}
