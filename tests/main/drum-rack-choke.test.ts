import { describe, expect, it } from 'vitest';
import { createProject, type DrumRackPad, type MidiClip, type AIMuseProject, ticksToSamples } from '@aimuse/core';
import { makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import { createDrumChokePlan } from '../../src/main/drum-rack-choke';

function phrase(project: AIMuseProject, start: number, duration: number, hits: Array<[number, number, number?, number?]>, period?: number) {
  const clip = makeMidiClip(project.trackOrder[0], start, 'Choke pattern'); clip.durationTicks = duration; clip.loopEnabled = period !== undefined; if (period !== undefined) clip.loopLengthTicks = period;
  const notes = hits.map(([offset, pitch, velocity = 1, probability = 1]) => ({ ...makeNote(offset, pitch, 1, velocity), probability }));
  clip.notes = Object.fromEntries(notes.map(note => [note.id, note])); clip.noteOrder = notes.map(note => note.id); return clip;
}
const pads: DrumRackPad[] = [{ note: 36, assetId: 'a', chokeGroup: 1 }, { note: 38, assetId: 'b', chokeGroup: 1 }, { note: 40, assetId: 'c', chokeGroup: 2 }, { note: 42, assetId: 'd' }];

// An intentionally expanded, small independent event table is the oracle. The
// production plan stores authored patterns and queries repeats arithmetically.
function events(clips: MidiClip[], end: number) {
  const result: Array<{ tick: number; base: number; clip: number; note: number; id: string; group: number }> = [];
  for (const [clipIndex, clip] of clips.entries()) {
    if (clip.muted) continue;
    const period = clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks;
    for (let offset = 0; offset < clip.durationTicks; offset += period) {
      const base = clip.startTick + offset; const cycleEnd = Math.min(base + period, clip.startTick + clip.durationTicks, end);
      for (const [noteIndex, id] of clip.noteOrder.entries()) {
        const note = clip.notes[id]; const group = pads.find(pad => pad.note === note.pitch)?.chokeGroup;
        if (group && note.velocity && note.probability && base + note.startTick < cycleEnd) result.push({ tick: base + note.startTick, base, clip: clipIndex, note: noteIndex, id, group });
      }
    }
  }
  return result.sort((a, b) => a.tick - b.tick || a.clip - b.clip || a.note - b.note);
}

describe('bounded track-local Drum Rack choke patterns', () => {
  it.each([0, 33, 58, 100])('matches an independent repeated event table through exclusive render tick %i', end => {
    const project = createProject('song'); const clips = [phrase(project, 0, 61, [[0, 36], [0, 38], [5, 36], [9, 40], [16, 38], [2, 38, 0], [3, 36, 1, 0], [4, 42], [6, 99]], 16), phrase(project, 5, 53, [[0, 38], [5, 36], [7, 40]], 11), phrase(project, 5, 50, [[0, 36], [17, 38]])];
    const muted = phrase(project, 7, 50, [[0, 38]], 3); muted.muted = true; clips.push(muted);
    const before = structuredClone(clips); const plan = createDrumChokePlan(project, clips, pads, end); const table = events(clips, end);
    for (const [index, event] of table.entries()) {
      const next = table.slice(index + 1).find(candidate => candidate.group === event.group);
      expect(plan?.(clips[event.clip].id)?.(event.id, event.base)).toBe(next ? ticksToSamples(project, next.tick) : undefined);
    }
    expect(clips).toEqual(before); if (!table.length) expect(plan).toBeUndefined();
  });
  it('uses stored note order and clip order to choose simultaneous winners independently of object insertion', () => {
    const project = createProject('song'); const first = phrase(project, 0, 100, [[0, 36], [0, 38]]); first.noteOrder.reverse();
    const second = phrase(project, 0, 100, [[0, 36]]); const plan = createDrumChokePlan(project, [first, second], pads, 100)!;
    for (const id of first.noteOrder) expect(plan(first.id)!(id, 0)).toBe(0);
    expect(plan(second.id)!(second.noteOrder[0], 0)).toBeUndefined();
    const reversed = createDrumChokePlan(project, [second, first], pads, 100)!; expect(reversed(second.id)!(second.noteOrder[0], 0)).toBe(0); expect(reversed(first.id)!(first.noteOrder[0], 0)).toBe(0); expect(reversed(first.id)!(first.noteOrder[1], 0)).toBeUndefined();
  });
  it('keeps nested clip/note identities distinct when a concatenated key would alias', () => {
    const project = createProject('song'); const first = phrase(project, 0, 100, [[0, 36]]); const second = phrase(project, 10, 100, [[0, 38]]);
    const a = first.notes[first.noteOrder[0]]; a.id = 'c'; first.id = 'a:b'; first.notes = { c: a }; first.noteOrder = ['c'];
    const b = second.notes[second.noteOrder[0]]; b.id = 'b:c'; second.id = 'a'; second.notes = { 'b:c': b }; second.noteOrder = ['b:c'];
    const plan = createDrumChokePlan(project, [first, second], pads, 100)!; expect(plan(first.id)!('c', 0)).toBe(250); expect(plan(second.id)!('b:c', 10)).toBeUndefined();
  });
  it('queries extremely long one-tick repeats without allocating a cycle event table', () => {
    const project = createProject('song'); const clip = phrase(project, 0, 1_000_000_000, [[0, 36]], 1); const plan = createDrumChokePlan(project, [clip], pads, clip.durationTicks)!;
    expect(plan(clip.id)!(clip.noteOrder[0], 0)).toBe(25); expect(plan(clip.id)!(clip.noteOrder[0], 999_999_998)).toBe(ticksToSamples(project, 999_999_999)); expect(plan(clip.id)!(clip.noteOrder[0], 999_999_999)).toBeUndefined();
  });
  it('retains independent groups, ordinary notes, missing members and an explicit zero-group fast path', () => {
    const project = createProject('song'); const clip = phrase(project, 0, 100, [[0, 36], [5, 40], [10, 42], [15, 38]]); const plan = createDrumChokePlan(project, [clip], pads, 100)!;
    expect(plan(clip.id)!(clip.noteOrder[0], 0)).toBe(375); expect(plan(clip.id)!(clip.noteOrder[1], 0)).toBeUndefined(); expect(plan(clip.id)!(clip.noteOrder[2], 0)).toBeUndefined(); expect(plan('missing')).toBeUndefined();
    expect(createDrumChokePlan(project, [clip], pads.map(pad => ({ ...pad, chokeGroup: 0 })), 100)).toBeUndefined();
  });
  it.each([undefined, 0, -1, 0.5])('rejects invalid enabled period %j on an active grouped clip', period => {
    const project = createProject('song'); const clip = phrase(project, 0, 100, [[0, 36]]); clip.loopEnabled = true; clip.loopLengthTicks = period;
    expect(() => createDrumChokePlan(project, [clip], pads, 100)).toThrow('positive safe loopLengthTicks');
  });
});
