import { describe, expect, it } from 'vitest';
import { writeMidi, type MidiData } from 'midi-file';
import { decodeMidiImport, MAX_MIDI_IMPORT_BYTES, MAX_MIDI_IMPORT_EVENTS } from '../../src/main/midi-import';

function bytes(tracks: MidiData['tracks'], header: Partial<MidiData['header']> = {}) {
  return Uint8Array.from(writeMidi({ header: { format: 1, ticksPerBeat: 480, numTracks: tracks.length, ...header }, tracks }, { running: true }));
}

describe('channel-preserving MIDI import decoding', () => {
  it('retains cross-controller order and values independently for each program group', () => {
    const sequence = [[101, 0], [100, 0], [6, 2], [38, 0], [101, 127], [100, 127], [127, 0]];
    const controls = sequence.map(([controllerType, value]) => ({ deltaTime: 0, type: 'controller' as const, channel: 3, controllerType, value }));
    const result = decodeMidiImport(bytes([[...controls, { deltaTime: 100, type: 'programChange', channel: 3, programNumber: 48 }, ...controls, { deltaTime: 0, type: 'endOfTrack' }]]));
    expect(result.tracks).toHaveLength(2);
    for (const track of result.tracks) expect(track.orderedControls).toEqual([0, 100].flatMap(ticks => sequence.map(([number, value]) => ({ ticks, number, value: value / 127 }))));
    result.tracks[0].orderedControls[0].number = 9;
    expect(result.tracks[1].orderedControls[0].number).toBe(101);
  });

  it('retains mixed-channel note and controller timing across interleaved running-status events', () => {
    const data = bytes([[{ deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 500000 }, { deltaTime: 0, type: 'endOfTrack' }], [
      { deltaTime: 0, type: 'trackName', text: 'Mixed' },
      { deltaTime: 10, type: 'programChange', channel: 2, programNumber: 48 },
      { deltaTime: 10, type: 'noteOn', channel: 2, noteNumber: 64, velocity: 100 },
      { deltaTime: 20, type: 'controller', channel: 15, controllerType: 11, value: 127 },
      { deltaTime: 10, type: 'controller', channel: 15, controllerType: 11, value: 64 },
      { deltaTime: 30, type: 'pitchBend', channel: 15, value: -4096 },
      { deltaTime: 20, type: 'noteOff', channel: 2, noteNumber: 64, velocity: 64 },
      { deltaTime: 20, type: 'endOfTrack' },
    ]]);
    const original = data.slice(); const result = decodeMidiImport(data);
    expect(result.ppq).toBe(480); expect(result.tracks.map(track => [track.channel, track.name])).toEqual([[2, 'Mixed'], [15, 'Mixed']]);
    expect(result.tracks[0].instrument.number).toBe(48);
    expect(result.tracks[0].notes[0]).toMatchObject({ ticks: 20, durationTicks: 80, midi: 64 });
    expect(result.tracks[1].controlChanges[11].map(event => event.ticks)).toEqual([40, 50]);
    expect(result.tracks[1].pitchBends[0]).toMatchObject({ ticks: 80, value: -0.5 });
    expect(data).toEqual(original);
  });

  it('retains program-separated controller groups and percussion channel identity', () => {
    const result = decodeMidiImport(bytes([[
      { deltaTime: 0, type: 'trackName', text: 'Drum control' },
      { deltaTime: 0, type: 'controller', channel: 9, controllerType: 7, value: 127 },
      { deltaTime: 120, type: 'programChange', channel: 9, programNumber: 8 },
      { deltaTime: 60, type: 'controller', channel: 9, controllerType: 11, value: 64 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]]));
    expect(result.tracks.map(track => [track.channel, track.instrument.number, track.instrument.percussion])).toEqual([[9, 0, true], [9, 8, true]]);
    expect(result.tracks[1].controlChanges[11][0].ticks).toBe(180);
  });

  it('keeps two physical source tracks on the same channel separate', () => {
    const tracks: MidiData['tracks'] = ['Left', 'Right'].map((text, index) => [
      { deltaTime: 0, type: 'trackName', text },
      { deltaTime: index * 240, type: 'controller', channel: 4, controllerType: 10, value: index * 127 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]);
    const result = decodeMidiImport(bytes(tracks));
    expect(result.tracks.map(track => [track.name, track.channel, track.controlChanges[10][0].ticks])).toEqual([['Left', 4, 0], ['Right', 4, 240]]);
  });

  it('rejects unsupported time division and independent sequence format explicitly', () => {
    const empty: MidiData['tracks'] = [[{ deltaTime: 0, type: 'endOfTrack' }]];
    expect(() => decodeMidiImport(bytes(empty, { ticksPerBeat: undefined, framesPerSecond: 25, ticksPerFrame: 40 }))).toThrow(/SMPTE/);
    expect(() => decodeMidiImport(bytes(empty, { format: 2 }))).toThrow(/format-2/);
  });

  it('bounds populated source tracks before building a canonical import transaction', () => {
    const tracks: MidiData['tracks'] = Array.from({ length: 171 }, () => [{ deltaTime: 0, type: 'controller', channel: 0, controllerType: 11, value: 127 }, { deltaTime: 0, type: 'endOfTrack' }]);
    expect(() => decodeMidiImport(bytes(tracks))).toThrow(/too many populated tracks/);
  });

  it('keeps a held note in its starting program when its note-off follows a program change', () => {
    const result = decodeMidiImport(bytes([[
      { deltaTime: 0, type: 'programChange', channel: 2, programNumber: 48 },
      { deltaTime: 0, type: 'controller', channel: 2, controllerType: 11, value: 64 },
      { deltaTime: 120, type: 'noteOn', channel: 2, noteNumber: 60, velocity: 100 },
      { deltaTime: 120, type: 'programChange', channel: 2, programNumber: 73 },
      { deltaTime: 0, type: 'noteOn', channel: 2, noteNumber: 67, velocity: 90 },
      { deltaTime: 120, type: 'pitchBend', channel: 2, value: 2048 },
      { deltaTime: 120, type: 'noteOff', channel: 2, noteNumber: 60, velocity: 50 },
      { deltaTime: 120, type: 'noteOff', channel: 2, noteNumber: 67, velocity: 60 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]]));
    expect(result.tracks.map(track => track.instrument.number)).toEqual([48, 73]);
    expect(result.tracks[0].notes[0]).toMatchObject({ ticks: 120, durationTicks: 360, midi: 60 });
    expect(result.tracks[1].notes[0]).toMatchObject({ ticks: 240, durationTicks: 360, midi: 67 });
    for (const track of result.tracks) {
      expect(track.controlChanges[11][0]).toMatchObject({ ticks: 0, value: 64 / 127 });
      expect(track.pitchBends[0]).toMatchObject({ ticks: 360, value: 0.25 });
    }
  });

  it('pairs overlapping same-pitch notes in onset order across programs and honors zero-velocity releases', () => {
    const result = decodeMidiImport(bytes([[
      { deltaTime: 0, type: 'noteOn', channel: 1, noteNumber: 60, velocity: 100 },
      { deltaTime: 120, type: 'programChange', channel: 1, programNumber: 48 },
      { deltaTime: 0, type: 'noteOn', channel: 1, noteNumber: 60, velocity: 80 },
      { deltaTime: 120, type: 'noteOn', channel: 1, noteNumber: 60, velocity: 0 },
      { deltaTime: 120, type: 'noteOff', channel: 1, noteNumber: 60, velocity: 32 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]]));
    expect(result.tracks.map(track => track.notes.map(note => [note.ticks, note.durationTicks, note.noteOffVelocity]))).toEqual([[[0, 240, 0]], [[120, 240, 32 / 127]]]);
  });

  it('releases held notes on channel all-notes-off and rejects unterminated notes explicitly', () => {
    const on = { deltaTime: 0, type: 'noteOn' as const, channel: 3, noteNumber: 60, velocity: 100 };
    const result = decodeMidiImport(bytes([[on, { deltaTime: 240, type: 'controller', channel: 3, controllerType: 123, value: 0 }, { deltaTime: 0, type: 'endOfTrack' }]]));
    expect(result.tracks[0].notes[0]).toMatchObject({ ticks: 0, durationTicks: 240 });
    expect(result.tracks[0].controlChanges[123][0].ticks).toBe(240);
    expect(() => decodeMidiImport(bytes([[on, { deltaTime: 240, type: 'endOfTrack' }]]))).toThrow(/without a note-off/);
  });

  it('bounds raw bytes, source events and multiplicative controller/program expansion', () => {
    expect(() => decodeMidiImport(new Uint8Array(MAX_MIDI_IMPORT_BYTES + 1))).toThrow(/16 MiB/);
    const tooMany: MidiData['tracks'][number] = Array.from({ length: MAX_MIDI_IMPORT_EVENTS + 1 }, () => ({ deltaTime: 0, type: 'controller', channel: 0, controllerType: 11, value: 64 }));
    expect(() => decodeMidiImport(bytes([tooMany]))).toThrow(/source event limit/);
    const expanded: MidiData['tracks'][number] = tooMany.slice(0, 1600);
    for (let programNumber = 1; programNumber < 128; programNumber++) expanded.push({ deltaTime: 1, type: 'programChange', channel: 0, programNumber }, { deltaTime: 0, type: 'controller', channel: 0, controllerType: 11, value: 127 });
    expect(() => decodeMidiImport(bytes([expanded]))).toThrow(/after program\/controller expansion/);
  });
});
