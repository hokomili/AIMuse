import { writeMidi, type MidiEvent } from 'midi-file';
import { sortedMeterEvents, type AIMuseProject, type Id, type MidiClip, type MidiNote, type MidiControlEvent, type MidiPitchBendEvent } from '@aimuse/core';
import { midiTempoEvents } from './midi-tempo';
import { orderedMidiBends, orderedMidiControls } from '../common/midi-event-order';

export const MIDI_EXPORT_EVENT_LIMIT = 200_000;
// A conservative absolute-tick limit also keeps every SMF delta within four bytes.
const MAX_MIDI_TICK = 0x0fff_ffff;
interface NoteEvent { ticks: number; durationTicks: number; note: MidiNote }
interface ControlEvent { ticks: number; event: MidiControlEvent }
interface BendEvent { ticks: number; event: MidiPitchBendEvent }
interface ChannelEvents { notes: NoteEvent[]; controls: ControlEvent[]; bends: BendEvent[] }
interface TimedEvent { ticks: number; event: MidiEvent }

function eventPriority(event: MidiEvent): number {
  if (event.type === 'controller') return 1;
  if (event.type === 'pitchBend') return 2;
  if (event.type === 'noteOff') return 3;
  if (event.type === 'noteOn') return 4;
  return 0; // Track metadata precedes channel state at tick zero.
}

function encodeTrack(events: TimedEvent[]): MidiEvent[] {
  events.sort((a, b) => a.ticks - b.ticks || eventPriority(a.event) - eventPriority(b.event));
  let previous = 0;
  const encoded = events.map(({ ticks, event }) => { const deltaTime = ticks - previous; previous = ticks; return { ...event, deltaTime }; });
  encoded.push({ deltaTime: 0, meta: true, type: 'endOfTrack' });
  return encoded;
}

/** Flatten authored MIDI timing. This is musical interchange, not an audio bounce. */
export function encodeMidi(project: AIMuseProject, selectedTrackIds?: Id[]): { data: Uint8Array; warnings: string[] } {
  const selected = selectedTrackIds ? new Set(selectedTrackIds) : undefined;
  for (const id of selected ?? []) if (!project.tracks[id]) throw new Error(`MIDI export track ${id} is missing.`);
  const warnings = new Set<string>(); let eventCount = 0;
  const reserve = (count: number): void => {
    eventCount += count;
    if (!Number.isSafeInteger(eventCount) || eventCount > MIDI_EXPORT_EVENT_LIMIT) throw new Error(`MIDI export exceeds the ${MIDI_EXPORT_EVENT_LIMIT.toLocaleString('en-US')} event limit. Shorten loops or export fewer tracks.`);
  };
  const tick = (value: number): number => {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MIDI_TICK) throw new Error(`MIDI export ticks must be between 0 and ${MAX_MIDI_TICK}.`);
    return value;
  };
  const meters = sortedMeterEvents(project).filter((event, index, all) => all[index + 1]?.tick !== event.tick);
  const tempos = midiTempoEvents(project);
  reserve(2 + tempos.length + meters.length + project.markerOrder.length); // Name and end-of-track count too.
  const conductor: TimedEvent[] = [{ ticks: 0, event: { deltaTime: 0, meta: true, type: 'trackName', text: project.name } }];
  for (const id of project.markerOrder) conductor.push({ ticks: tick(project.markers[id].tick), event: { deltaTime: 0, meta: true, type: 'marker', text: project.markers[id].name } });
  for (const event of tempos) conductor.push({ ticks: tick(event.ticks), event: { deltaTime: 0, meta: true, type: 'setTempo', microsecondsPerBeat: Math.floor(60_000_000 / event.bpm) } });
  for (const event of meters) conductor.push({ ticks: tick(event.tick), event: { deltaTime: 0, meta: true, type: 'timeSignature', numerator: event.numerator, denominator: event.denominator, metronome: 24, thirtyseconds: 8 } });
  const tracks = [encodeTrack(conductor)];
  if (Object.values(project.tempoEvents).some(event => event.curve === 'linear')) warnings.add('Standard MIDI represents tempo ramps as step events with at most 0.5 ms midpoint approximation error per segment, plus MIDI microsecond rounding.');
  for (const sourceTrack of Object.values(project.tracks)) {
    if (selected && !selected.has(sourceTrack.id)) continue;
    const clips = sourceTrack.clipIds.map(id => project.clips[id]).filter((clip): clip is MidiClip => clip?.kind === 'midi' && !clip.muted);
    if (!clips.length) continue;
    if (sourceTrack.mute || sourceTrack.solo || sourceTrack.gainDb || sourceTrack.pan || sourceTrack.automationLaneIds.length || sourceTrack.deviceIds.length) warnings.add(`${sourceTrack.name}: MIDI contains authored events; track mute/solo, mixer automation and instrument/effect sound are not rendered or embedded.`);
    if (clips.length > 1 || clips.some(clip => clip.loopEnabled)) warnings.add(`${sourceTrack.name}: MIDI channels retain controller state across clips and loop boundaries; independent clip voices, resets and release tails are not reproduced.`);
    const channels = new Map<number, ChannelEvents>();
    const channel = (index: number): ChannelEvents => {
      let result = channels.get(index);
      if (!result) { result = { notes: [], controls: [], bends: [] }; channels.set(index, result); }
      return result;
    };
    for (const clip of clips) {
      const length = clip.loopEnabled ? clip.loopLengthTicks : clip.durationTicks;
      if (!length || !Number.isSafeInteger(length) || length < 0) throw new Error(`${clip.name}: MIDI export requires a positive loop length.`);
      if (clip.gainDb || clip.fadeIn.durationTicks || clip.fadeOut.durationTicks) warnings.add(`${clip.name}: clip gain and audio fades are not represented in MIDI.`);
      const repetitions = (start: number): number => start >= length || start >= clip.durationTicks ? 0 : Math.ceil((clip.durationTicks - start) / length);
      const notes = Object.values(clip.notes).filter(note => note.velocity > 0 && note.probability > 0 && repetitions(note.startTick) > 0);
      const controls = orderedMidiControls(clip).filter(event => repetitions(event.tick) > 0);
      const bends = orderedMidiBends(clip).filter(event => repetitions(event.tick) > 0);
      if (notes.some(note => note.probability !== 1)) throw new Error(`${clip.name}: fractional note probability cannot be exported as a deterministic MIDI performance.`);
      reserve(notes.reduce((sum, note) => sum + 2 * repetitions(note.startTick), 0) + [...controls, ...bends].reduce((sum, event) => sum + repetitions(event.tick), 0));
      // Iterate populated events, not every empty loop in a long clip.
      for (const note of notes) for (let index = 0, count = repetitions(note.startTick); index < count; index++) {
        const base = clip.startTick + index * length; const start = tick(base + note.startTick);
        const end = tick(Math.min(base + length, clip.startTick + clip.durationTicks, base + note.startTick + note.durationTicks));
        channel(note.channel).notes.push({ ticks: start, durationTicks: end - start, note });
      }
      for (const event of controls) for (let index = 0, count = repetitions(event.tick); index < count; index++) channel(event.channel).controls.push({ ticks: tick(clip.startTick + index * length + event.tick), event });
      for (const event of bends) for (let index = 0, count = repetitions(event.tick); index < count; index++) channel(event.channel).bends.push({ ticks: tick(clip.startTick + index * length + event.tick), event });
    }
    for (const [index, events] of [...channels].sort((a, b) => a[0] - b[0])) {
      reserve(3); // Track name, default program and end-of-track.
      const timeline: TimedEvent[] = [
        { ticks: 0, event: { deltaTime: 0, meta: true, type: 'trackName', text: `${sourceTrack.name}${index ? ` ch ${index + 1}` : ''}` } },
        { ticks: 0, event: { deltaTime: 0, type: 'programChange', channel: index, programNumber: 0 } },
      ];
      for (const { ticks, durationTicks, note } of events.notes) {
        timeline.push({ ticks, event: { deltaTime: 0, type: 'noteOn', channel: index, noteNumber: note.pitch, velocity: Math.max(1, Math.round(note.velocity * 127)) } },
          { ticks: ticks + durationTicks, event: { deltaTime: 0, type: 'noteOff', channel: index, noteNumber: note.pitch, velocity: Math.floor(note.releaseVelocity * 127) } });
      }
      // Keep the authored sequence across controller numbers (e.g. RPN selector,
      // data entry, reset), including CC127. Grouping by number changes its meaning.
      for (const { ticks, event } of events.controls) timeline.push({ ticks, event: { deltaTime: 0, type: 'controller', channel: index, controllerType: event.controller, value: Math.floor(event.value * 127) } });
      for (const { ticks, event } of events.bends) timeline.push({ ticks, event: { deltaTime: 0, type: 'pitchBend', channel: index, value: Math.max(-8192, Math.min(8191, Math.round(event.value * 8192))) } });
      tracks.push(encodeTrack(timeline));
    }
  }
  return { data: new Uint8Array(writeMidi({ header: { format: 1, numTracks: tracks.length, ticksPerBeat: project.settings.ppq }, tracks })), warnings: [...warnings] };
}
