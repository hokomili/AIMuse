import type { MidiClip, MidiControlEvent } from '@aimuse/core';
import { orderedMidiControls } from '../common/midi-event-order';

// Defined standalone controls; bank/data-entry/selectors, prefixes and modes stay reported.
const CONTROLLERS = new Set([1, 2, 4, 5, 7, 8, 10, 11, 12, 13, 16, 17, 18, 19, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 91, 92, 93, 94, 95]);
const targetKey = (event: Pick<MidiControlEvent, 'channel' | 'controller'>) => `${event.channel}:${event.controller}`;

/** Fine-controller evidence withholds the matching coarse target on this track,
 * even across clips/loops. Do not export half a value or infer paired ordering.
 */
export function dawMidiControlPairs(clips: readonly MidiClip[]): Set<string> {
  const pairs = new Set<string>();
  for (const clip of clips) for (const event of orderedMidiControls(clip)) if (event.controller >= 32 && event.controller <= 63) pairs.add(targetKey({ channel: event.channel, controller: event.controller - 32 }));
  return pairs;
}

export function dawMidiControls(clip: MidiClip, ppq: number, id: () => string, pairs: ReadonlySet<string> = dawMidiControlPairs([clip])) {
  const mapped = (event: MidiControlEvent) => CONTROLLERS.has(event.controller) && !pairs.has(targetKey(event));
  const groups = new Map<string, { channel: number; controller: number; events: MidiControlEvent[] }>();
  for (const event of orderedMidiControls(clip)) {
    if (!mapped(event)) continue;
    const key = targetKey(event);
    const group = groups.get(key) ?? { channel: event.channel, controller: event.controller, events: [] };
    group.events.push(event); groups.set(key, group);
  }
  const points = [...groups.values()].map(group => `<Points timeUnit="beats" unit="normalized" id="${id()}"><Target expression="channelController" channel="${group.channel}" controller="${group.controller}"/>${group.events.map(event => `<RealPoint time="${event.tick / ppq}" value="${event.value}" interpolation="hold"/>`).join('')}</Points>`).join('');
  const controls = Object.fromEntries(Object.entries(clip.controls).filter(([, event]) => !mapped(event)));
  const controlOrder = clip.controlOrder.filter(eventId => Object.hasOwn(controls, eventId));
  return { points, controls, controlOrder };
}
