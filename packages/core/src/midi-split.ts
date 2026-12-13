import { createHash } from 'node:crypto';
import type { Actor, EntityBase, MidiClip, MidiNote } from './model';

/** Partition editable MIDI data; new clips retrigger voices rather than preserving synth phase. */
export function splitMidiContent(clip: MidiClip, rightId: string, offset: number, actor: Actor, timestamp: string) {
  const used = new Set([...Object.keys(clip.notes), ...Object.keys(clip.controls), ...Object.keys(clip.pitchBends)]);
  const fresh = <T extends EntityBase>(value: T, kind: string): T => {
    let id: string; let nonce = 0;
    do { id = `${kind}_${createHash('sha256').update(JSON.stringify([rightId, value.id, kind, nonce++])).digest('hex').slice(0, 24)}`; } while (used.has(id));
    used.add(id);
    return { ...value, id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: actor.id, updatedBy: actor.id };
  };
  const moved = <T extends EntityBase>(value: T): T => ({ ...value, revision: value.revision + 1, updatedAt: timestamp, updatedBy: actor.id });
  const leftNotes: Record<string, MidiNote> = {}; const rightNotes: Record<string, MidiNote> = {}; const rightNoteIds = new Map<string, string>();
  for (const note of Object.values(clip.notes)) {
    if (note.startTick < offset) {
      const beforeCut = offset - note.startTick;
      leftNotes[note.id] = note.durationTicks > beforeCut ? { ...moved(note), durationTicks: beforeCut } : note;
      if (note.durationTicks > beforeCut) {
        const tail = { ...fresh(note, 'note'), startTick: 0, durationTicks: note.durationTicks - beforeCut };
        rightNotes[tail.id] = tail; rightNoteIds.set(note.id, tail.id);
      }
    } else {
      rightNotes[note.id] = { ...moved(note), startTick: note.startTick - offset }; rightNoteIds.set(note.id, note.id);
    }
  }
  const events = <T extends EntityBase & { tick: number }>(values: Record<string, T>, order: string[], key: (value: T) => string, kind: string) => {
    const left: Record<string, T> = {}; const right: Record<string, T> = {}; const carry: Record<string, T> = {};
    const last = new Map<string, T>(); const atCut = new Set(Object.values(values).filter(value => value.tick === offset).map(key));
    for (const value of Object.values(values).sort((a, b) => a.tick - b.tick)) if (value.tick < offset) last.set(key(value), value);
    for (const [channelKey, value] of last) if (!atCut.has(channelKey)) { const event = { ...fresh(value, kind), tick: 0 }; carry[event.id] = event; }
    for (const value of Object.values(values)) {
      if (value.tick < offset) left[value.id] = value;
      else right[value.id] = { ...moved(value), tick: value.tick - offset };
    }
    return { left, leftOrder: order.filter(id => left[id]), right: { ...carry, ...right }, rightOrder: [...Object.keys(carry), ...order.filter(id => right[id])] };
  };
  const controls = events(clip.controls, clip.controlOrder, event => `${event.channel}:${event.controller}`, 'cc');
  const bends = events(clip.pitchBends, clip.pitchBendOrder, event => String(event.channel), 'bend');
  return {
    left: { notes: leftNotes, noteOrder: clip.noteOrder.filter(id => leftNotes[id]), controls: controls.left, controlOrder: controls.leftOrder, pitchBends: bends.left, pitchBendOrder: bends.leftOrder },
    right: { notes: rightNotes, noteOrder: clip.noteOrder.flatMap(id => rightNoteIds.has(id) ? [rightNoteIds.get(id)!] : []), controls: controls.right, controlOrder: controls.rightOrder, pitchBends: bends.right, pitchBendOrder: bends.rightOrder },
  };
}
