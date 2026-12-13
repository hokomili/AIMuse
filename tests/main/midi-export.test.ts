import { describe, expect, it } from 'vitest';
import { Midi } from '@tonejs/midi';
import { parseMidi } from 'midi-file';
import { createProject, entityBase, type MidiClip, type MidiNote } from '@aimuse/core';
import { encodeMidi, MIDI_EXPORT_EVENT_LIMIT } from '../../src/main/midi-export';

function fixture(values: Array<Partial<MidiNote>> = [{}]) {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const notes = values.map(value => ({ ...entityBase('note'), startTick: 120, durationTicks: 960, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1, ...value }));
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Phrase', trackId: track.id, color: track.color, startTick: 480, durationTicks: 1600, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: true, loopLengthTicks: 480, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  return { project, track, clip, notes };
}

describe('Standard MIDI arrangement export', () => {
  it('exports controller 127 along with every other controller number', () => {
    const { project, clip } = fixture([]); clip.loopEnabled = false;
    const controls = Array.from({ length: 128 }, (_, controller) => ({ ...entityBase('cc'), tick: controller, controller, value: controller / 127, channel: 15 }));
    clip.controls = Object.fromEntries(controls.map(event => [event.id, event])); clip.controlOrder = controls.map(event => event.id);
    const events = parseMidi(encodeMidi(project).data).tracks.flat().filter(event => event.type === 'controller');
    expect(events.map(event => event.controllerType)).toEqual(Array.from({ length: 128 }, (_, i) => i));
    expect(events.at(-1)).toMatchObject({ channel: 15, controllerType: 127, value: 127 });
  });

  it('preserves same-tick controller sequences across controller numbers and complete or partial loops', () => {
    const { project, clip } = fixture([]);
    const controls = [[101, 0], [100, 0], [6, 2], [38, 0], [101, 127], [100, 127]].map(([controller, value]) => ({ ...entityBase('cc'), tick: 0, controller, value: value / 127, channel: 2 }));
    clip.controls = Object.fromEntries([...controls].reverse().map(event => [event.id, event])); clip.controlOrder = controls.map(event => event.id);
    let tick = 0;
    const events = parseMidi(encodeMidi(project).data).tracks[1].map(event => ({ tick: tick += event.deltaTime, event })).filter(({ event }) => event.type === 'controller');
    expect(events.map(({ tick, event }) => [tick, event.type === 'controller' ? event.controllerType : -1, event.type === 'controller' ? event.value : -1])).toEqual([480, 960, 1440, 1920].flatMap(tick => controls.map(event => [tick, event.controller, Math.round(event.value * 127)])));
  });

  it('places same-tick channel state before note-off and retriggered note-on', () => {
    const { project, clip } = fixture([{ startTick: 0 }]); clip.durationTicks = 960;
    const control = { ...entityBase('cc'), tick: 0, controller: 11, value: 0.5, channel: 0 };
    const bend = { ...entityBase('bend'), tick: 0, value: 0.5, channel: 0 };
    clip.controls = { [control.id]: control }; clip.controlOrder = [control.id]; clip.pitchBends = { [bend.id]: bend }; clip.pitchBendOrder = [bend.id];
    let tick = 0;
    const events = parseMidi(encodeMidi(project).data).tracks[1].map(event => ({ tick: tick += event.deltaTime, event }));
    expect(events.filter(event => event.tick === 480).map(({ event }) => event.type)).toEqual(['controller', 'pitchBend', 'noteOn']);
    expect(events.filter(event => event.tick === 960).map(({ event }) => event.type)).toEqual(['controller', 'pitchBend', 'noteOff', 'noteOn']);
  });

  it('includes conductor, channel metadata and end markers in its event budget', () => {
    const { project, clip } = fixture([{ startTick: 0, durationTicks: 1 }]); clip.startTick = 0; clip.loopLengthTicks = 1;
    clip.durationTicks = 99_996;
    const parsed = parseMidi(encodeMidi(project).data);
    expect(parsed.tracks.flat().length).toBe(MIDI_EXPORT_EVENT_LIMIT - 1);
    clip.durationTicks++;
    expect(() => encodeMidi(project)).toThrow(/200,000 event limit/);
  });

  it('writes deterministic nonnegative deltas and exactly one final marker per track', () => {
    const { project } = fixture([{ startTick: 240 }, { startTick: 0, pitch: 64, channel: 15 }]);
    const first = encodeMidi(project).data; expect(encodeMidi(project).data).toEqual(first);
    const decoded = parseMidi(first); expect(decoded.header).toMatchObject({ format: 1, numTracks: 3, ticksPerBeat: 960 });
    for (const track of decoded.tracks) {
      expect(track.every(event => Number.isInteger(event.deltaTime) && event.deltaTime >= 0 && event.deltaTime <= 0x0fff_ffff)).toBe(true);
      expect(track.filter(event => event.type === 'endOfTrack')).toHaveLength(1); expect(track.at(-1)?.type).toBe('endOfTrack');
    }
  });

  it('expands complete and partial loops, clips held notes, and omits inaudible stored notes', () => {
    const { project } = fixture([{}, { startTick: 480, pitch: 61 }, { probability: 0, pitch: 62 }, { velocity: 0, pitch: 63 }]);
    const before = structuredClone(project); const decoded = new Midi(encodeMidi(project).data);
    expect(decoded.tracks[0].notes.map(note => [note.ticks, note.durationTicks, note.midi])).toEqual([[600, 360, 60], [1080, 360, 60], [1560, 360, 60], [2040, 40, 60]]);
    expect(project).toEqual(before);
  });

  it('bounds non-loop notes and leaves muted clips out', () => {
    const { project, clip } = fixture([{ startTick: 1500, durationTicks: 500 }, { startTick: 1600 }]); clip.loopEnabled = false;
    expect(new Midi(encodeMidi(project).data).tracks[0].notes.map(note => [note.ticks, note.durationTicks])).toEqual([[1980, 100]]);
    clip.muted = true; expect(new Midi(encodeMidi(project).data).tracks).toHaveLength(0);
  });

  it('repeats CC and bend events by channel and excludes each cycle endpoint', () => {
    const { project, clip } = fixture([]);
    const controls = [0, 159, 160, 480].map(tick => ({ ...entityBase('cc'), tick, controller: 11, value: 0.5, channel: 15 }));
    clip.controls = Object.fromEntries(controls.map(event => [event.id, event])); clip.controlOrder = controls.map(event => event.id);
    const bends = [-1, 0, 1].map((value, index) => ({ ...entityBase('bend'), tick: index * 80, value, channel: 15 }));
    clip.pitchBends = Object.fromEntries(bends.map(event => [event.id, event])); clip.pitchBendOrder = bends.map(event => event.id);
    const decoded = new Midi(encodeMidi(project).data); const track = decoded.tracks[0];
    const raw = parseMidi(encodeMidi(project).data);
    const channelEvents = raw.tracks.flat().filter(event => 'channel' in event);
    expect(channelEvents.length).toBeGreaterThan(0); expect(channelEvents.every(event => 'channel' in event && event.channel === 15)).toBe(true);
    expect(track.controlChanges[11].map(event => event.ticks)).toEqual([480, 639, 640, 960, 1119, 1120, 1440, 1599, 1600, 1920, 2079]);
    expect(track.pitchBends.map(event => event.ticks)).toEqual([480, 560, 640, 960, 1040, 1120, 1440, 1520, 1600, 1920, 2000]);
    expect(track.pitchBends.slice(0, 3).map(event => event.value)).toEqual([-1, 0, 8191 / 8192]);
  });

  it('rejects missing loop length and fractional probability without fabricating a performance', () => {
    const { project, clip, notes } = fixture(); clip.loopLengthTicks = undefined;
    expect(() => encodeMidi(project)).toThrow(/loop length/i);
    clip.loopEnabled = false; notes[0].probability = 0.5;
    expect(() => encodeMidi(project)).toThrow(/probability/i);
  });

  it('fails oversized loop expansion promptly and skips an unselected invalid clip', () => {
    const { project, clip } = fixture([{ startTick: 0, durationTicks: 1 }]); clip.loopLengthTicks = 1; clip.durationTicks = Number.MAX_SAFE_INTEGER - clip.startTick;
    expect(() => encodeMidi(project)).toThrow(/event limit/i);
    expect(new Midi(encodeMidi(project, []).data).tracks).toHaveLength(0);
  });

  it('keeps note channels and minimum nonzero velocity, and orders simultaneous retriggers', () => {
    const { project, clip } = fixture([{ startTick: 0, channel: 2, velocity: 0.00001 }, { startTick: 0, pitch: 36, channel: 9 }]);
    clip.durationTicks = 960;
    const decoded = new Midi(encodeMidi(project).data);
    expect(decoded.tracks.map(track => track.channel)).toEqual([2, 9]);
    for (const track of decoded.tracks) expect(track.notes.map(note => [note.ticks, note.durationTicks])).toEqual([[480, 480], [960, 480]]);
    expect(decoded.tracks[0].notes[0].velocity).toBe(1 / 127);
  });

  it('uses the active meter at duplicate ticks and preserves later changes and markers', () => {
    const { project } = fixture(); const initial = project.timeSignatureOrder[0];
    const meters = [
      { ...entityBase('meter'), tick: 960, numerator: 6, denominator: 8 as const },
      { ...entityBase('meter'), tick: 0, numerator: 3, denominator: 4 as const },
    ];
    for (const event of meters) project.timeSignatureEvents[event.id] = event;
    project.timeSignatureOrder = [initial, ...meters.map(event => event.id)];
    const marker = { ...entityBase('marker'), kind: 'marker' as const, tick: 1920, name: 'Chorus', color: '#fff' }; project.markers[marker.id] = marker; project.markerOrder = [marker.id];
    const decoded = new Midi(encodeMidi(project).data);
    expect(decoded.header.timeSignatures.map(event => [event.ticks, event.timeSignature])).toEqual([[0, [3, 4]], [960, [6, 8]]]);
    expect(decoded.header.meta).toContainEqual(expect.objectContaining({ ticks: 1920, text: 'Chorus', type: 'marker' }));
  });

  it('discloses clip and mixer sound losses without silently discarding muted-track authoring', () => {
    const { project, clip, track } = fixture(); track.mute = true; clip.gainDb = -6; clip.fadeIn.durationTicks = 120;
    const result = encodeMidi(project);
    expect(new Midi(result.data).tracks[0].notes).toHaveLength(4);
    expect(result.warnings.join(' ')).toContain('track mute/solo');
    expect(result.warnings.join(' ')).toContain('clip gain and audio fades');
    expect(result.warnings.join(' ')).toContain('retain controller state');
    expect(() => encodeMidi(project, ['missing'])).toThrow(/track missing is missing/);
  });

  it('skips huge empty loop spans and rejects timestamps beyond supported MIDI ticks', () => {
    const { project, clip } = fixture([]); clip.loopLengthTicks = 1; clip.durationTicks = Number.MAX_SAFE_INTEGER - 480;
    expect(new Midi(encodeMidi(project).data).tracks).toHaveLength(0);
    const event = { ...entityBase('bend'), tick: 0, channel: 0, value: 0.5 };
    clip.pitchBends[event.id] = event; clip.pitchBendOrder.push(event.id); clip.durationTicks = 1; clip.startTick = 0x1000_0000;
    expect(() => encodeMidi(project)).toThrow(/ticks must be between/);
  });
});
