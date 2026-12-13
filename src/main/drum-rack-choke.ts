import { ticksToSamples, type AIMuseProject, type DrumRackPad, type MidiClip } from '@aimuse/core';
import type { SamplerVoiceEnd } from './sampler-renderer';

interface Hit { offset: number; order: number }
interface Pattern { start: number; end: number; period?: number; clipOrder: number; hits: Hit[] }
interface Owner { group: number; offset: number; order: number; clipOrder: number }
export type DrumChokePlan = (clipId: string) => SamplerVoiceEnd | undefined;

/** Track-local authored patterns, without expanding repeated clips into events.
 * At equal ticks, stored clip order followed by noteOrder identifies the winner.
 * The exclusive stop frame can cut an older voice from another clip/channel.
 */
export function createDrumChokePlan(project: AIMuseProject, clips: readonly MidiClip[], pads: readonly DrumRackPad[], endTick: number): DrumChokePlan | undefined {
  const assignments = new Map(pads.filter(pad => (pad.chokeGroup ?? 0) > 0).map(pad => [pad.note, pad.chokeGroup!]));
  if (!assignments.size) return undefined;
  const patterns = new Map<number, Pattern[]>(); const owners = new Map<string, Map<string, Owner>>();
  for (const [clipOrder, clip] of clips.entries()) {
    if (clip.muted || clip.startTick >= endTick) continue;
    const end = Math.min(clip.startTick + clip.durationTicks, endTick);
    if (!Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)) throw new Error(`${clip.name}: invalid clip bounds for Drum Rack choke groups.`);
    const period = clip.loopEnabled ? clip.loopLengthTicks : undefined;
    if (clip.loopEnabled && (!Number.isSafeInteger(period) || period! < 1)) throw new Error(`${clip.name}: enabled clip looping requires a positive safe loopLengthTicks.`);
    if (clip.noteOrder.length !== Object.keys(clip.notes).length || new Set(clip.noteOrder).size !== clip.noteOrder.length) throw new Error(`${clip.name}: invalid MIDI note order for Drum Rack choke groups.`);
    const byGroup = new Map<number, Hit[]>(); const clipOwners = new Map<string, Owner>();
    for (const [order, id] of clip.noteOrder.entries()) {
      const note = clip.notes[id]; if (!note) throw new Error(`${clip.name}: invalid MIDI note order for Drum Rack choke groups.`);
      const group = assignments.get(note.pitch); if (!group || !note.velocity || !note.probability) continue;
      if (!Number.isSafeInteger(note.startTick) || note.startTick < 0) throw new Error(`${clip.name}: invalid note start for Drum Rack choke groups.`);
      if (note.startTick >= (period ?? clip.durationTicks) || clip.startTick + note.startTick >= end) continue;
      const hit = { offset: note.startTick, order }; const hits = byGroup.get(group) ?? []; hits.push(hit); byGroup.set(group, hits);
      clipOwners.set(id, { group, offset: hit.offset, order, clipOrder });
    }
    if (clipOwners.size) owners.set(clip.id, clipOwners);
    for (const [group, hits] of byGroup) {
      hits.sort((a, b) => a.offset - b.offset || a.order - b.order);
      const list = patterns.get(group) ?? []; list.push({ start: clip.startTick, end, period, clipOrder, hits }); patterns.set(group, list);
    }
  }
  if (!owners.size) return undefined;
  return clipId => {
    const clipOwners = owners.get(clipId); if (!clipOwners) return undefined;
    return (noteId, cycleStartTick) => {
      const owner = clipOwners.get(noteId); if (!owner) return undefined;
      const currentTick = cycleStartTick + owner.offset; let nextTick = Infinity;
      for (const pattern of patterns.get(owner.group)!) {
        const cycle = pattern.period === undefined ? 0 : Math.max(0, Math.floor((currentTick - pattern.start) / pattern.period));
        let base = pattern.start + cycle * (pattern.period ?? 0); if (base >= pattern.end) continue;
        let first = 0; let last = pattern.hits.length;
        while (first < last) {
          const middle = Math.floor((first + last) / 2); const hit = pattern.hits[middle]; const tick = base + hit.offset;
          const later = tick > currentTick || (tick === currentTick && (pattern.clipOrder > owner.clipOrder || (pattern.clipOrder === owner.clipOrder && hit.order > owner.order)));
          if (later) last = middle; else first = middle + 1;
        }
        if (first === pattern.hits.length) {
          if (pattern.period === undefined) continue;
          base += pattern.period; first = 0; if (base >= pattern.end) continue;
        }
        const tick = base + pattern.hits[first].offset;
        if (tick < pattern.end && tick < nextTick) nextTick = tick;
      }
      return Number.isFinite(nextTick) ? ticksToSamples(project, nextTick) : undefined;
    };
  };
}
