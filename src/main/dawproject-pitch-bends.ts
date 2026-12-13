import type { MidiClip, MidiPitchBendEvent } from '@aimuse/core';
import { orderedMidiBends, orderedMidiControls } from '../common/midi-event-order';

// Any authored parameter/data-entry/reset state withholds the whole track/channel.
const STATE_CONTROLLERS = new Set([6, 38, 96, 97, 98, 99, 100, 101, 121]);
export interface DawMidiBendTransfer {
  kind: 'midi-pitch-bend-positions';
  sourceTrackId: string;
  sourceClipId: string;
  description: string;
  mapping: { authority: 'AIMuse writer inference'; formula: '(value + 1) / 2'; unit: 'normalized'; center: number };
  channels: Array<{ channel: number; disposition: 'mapped-normalized-position' | 'withheld-sequence-state' }>;
  original: Pick<MidiClip, 'pitchBends' | 'pitchBendOrder'>;
}

export function dawMidiBendBlockedChannels(clips: readonly MidiClip[]): Set<number> {
  const channels = new Set<number>();
  for (const clip of clips) for (const event of orderedMidiControls(clip)) if (STATE_CONTROLLERS.has(event.controller)) channels.add(event.channel);
  return channels;
}

/** Transfer positions only. The center conversion is an adopted writer inference,
 * not a specification claim or a guarantee about instrument pitch sensitivity.
 */
export function dawMidiBends(clip: MidiClip, ppq: number, id: () => string, blocked: ReadonlySet<number> = dawMidiBendBlockedChannels([clip])) {
  const events = orderedMidiBends(clip);
  const groups = new Map<number, MidiPitchBendEvent[]>();
  for (const event of events) {
    if (!Number.isInteger(event.tick) || event.tick < 0 || !Number.isInteger(event.channel) || event.channel < 0 || event.channel > 15 || !Number.isFinite(event.value) || event.value < -1 || event.value > 1) throw new Error(`MIDI clip ${clip.id} has an invalid pitch-bend event ${event.id}.`);
    if (blocked.has(event.channel)) continue;
    const group = groups.get(event.channel) ?? []; group.push(event); groups.set(event.channel, group);
  }
  if (events.length && (!Number.isInteger(ppq) || ppq <= 0)) throw new Error(`MIDI clip ${clip.id} has an invalid pitch-bend timebase.`);
  const points = [...groups].map(([channel, group]) => `<Points timeUnit="beats" unit="normalized" id="${id()}"><Target expression="pitchBend" channel="${channel}"/>${group.map(event => `<RealPoint time="${event.tick / ppq}" value="${(event.value + 1) / 2}" interpolation="hold"/>`).join('')}</Points>`).join('');
  const pitchBends = Object.fromEntries(Object.entries(clip.pitchBends).filter(([, event]) => blocked.has(event.channel)));
  const pitchBendOrder = clip.pitchBendOrder.filter(eventId => Object.hasOwn(pitchBends, eventId));
  let transfer: DawMidiBendTransfer | undefined;
  if (events.length) {
    const positions = groups.size
      ? 'eligible pitch-bend positions are transferred using normalized (value + 1) / 2'
      : 'pitch-bend positions are withheld by the track/channel parameter/state screen; the unused normalization policy is (value + 1) / 2';
    const description = `${clip.name}: ${positions} as an AIMuse writer inference. Complete original mapped/withheld bends and saved order are retained in fallback-report.json. Pitch-bend center/range, receiver, inter-target ordering and loop-reset behavior remain unverified; AIMuse's ±2-semitone sound is not guaranteed. Eligibility does not establish external instrument/MPE state.`;
    transfer = {
      kind: 'midi-pitch-bend-positions', sourceTrackId: clip.trackId, sourceClipId: clip.id, description,
      mapping: { authority: 'AIMuse writer inference', formula: '(value + 1) / 2', unit: 'normalized', center: 0.5 },
      channels: [...new Set(clip.pitchBendOrder.map(eventId => clip.pitchBends[eventId].channel))].map(channel => ({ channel, disposition: blocked.has(channel) ? 'withheld-sequence-state' : 'mapped-normalized-position' })),
      original: structuredClone({ pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder }),
    };
  }
  return { points, pitchBends, pitchBendOrder, transfer };
}
