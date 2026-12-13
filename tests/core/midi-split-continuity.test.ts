import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, validateTransaction, type Actor, type MidiClip, type ProjectOperation } from '@aimuse/core';

const AGENT: Actor = { id: 'agent-midi-cut', kind: 'agent', name: 'MIDI editor', color: '#14b8a6' };

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const held = { ...entityBase('note'), startTick: 240, durationTicks: 1440, pitch: 60, velocity: 0.8, releaseVelocity: 0.4, channel: 2, probability: 1 };
  const later = { ...entityBase('note'), startTick: 960, durationTicks: 480, pitch: 67, velocity: 0.7, releaseVelocity: 0.2, channel: 2, probability: 1 };
  const controller = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.4, channel: 2 };
  const bend = { ...entityBase('bend'), tick: 480, value: 0.5, channel: 2 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId: track.id, name: 'Held phrase', color: track.color, startTick: 120, durationTicks: 1920, muted: false, gainDb: -3, fadeIn: { durationTicks: 120, curve: 'linear' }, fadeOut: { durationTicks: 120, curve: 'equal-power' }, loopEnabled: false, notes: { [held.id]: held, [later.id]: later }, noteOrder: [held.id, later.id], controls: { [controller.id]: controller }, controlOrder: [controller.id], pitchBends: { [bend.id]: bend }, pitchBendOrder: [bend.id] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  const right = { ...clip, ...entityBase('clip'), name: 'Right' };
  const operation: ProjectOperation = { kind: 'clip.split', clipId: clip.id, tick: 1080, rightClip: right, preserveMidiState: true, expectedRevision: clip.revision };
  const tx = { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Split MIDI phrase', createdAt: nowIso(), operations: [operation], checkpointPolicy: 'none' as const };
  return { project, clip, held, later, controller, bend, right, tx };
}

describe('MIDI split continuity', () => {
  it('retains held-note tails, carried channel state and outer fades in one reversible edit', () => {
    const { project, clip, held, later, right, tx } = fixture();
    const result = applyProjectTransaction(project, validateTransaction(tx), { authenticatedActor: AGENT });
    const left = result.project.clips[clip.id] as MidiClip; const after = result.project.clips[right.id] as MidiClip;
    expect(left.notes[held.id].durationTicks).toBe(720);
    expect(Object.values(after.notes).find(note => note.pitch === held.pitch)).toMatchObject({ startTick: 0, durationTicks: 720, channel: 2, velocity: 0.8, createdBy: AGENT.id });
    expect(left.notes[held.id].updatedBy).toBe(AGENT.id); expect(after.notes[later.id].updatedBy).toBe(AGENT.id);
    expect(after.notes[later.id]).toMatchObject({ startTick: 0, durationTicks: 480 });
    expect(Object.values(after.controls)).toEqual([expect.objectContaining({ tick: 0, controller: 11, value: 0.4, channel: 2 })]);
    expect(Object.values(after.pitchBends)).toEqual([expect.objectContaining({ tick: 0, value: 0.5, channel: 2 })]);
    expect(left.fadeOut.durationTicks).toBe(0); expect(after.fadeIn.durationTicks).toBe(0); expect(after.fadeOut).toEqual(clip.fadeOut);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo split', 'undo');
    expect(undo.clips[clip.id]).toMatchObject({ notes: clip.notes, controls: clip.controls, pitchBends: clip.pitchBends, durationTicks: clip.durationTicks });
    expect(undo.clips[right.id]).toBeUndefined();
  });

  it('uses the latest prior value per channel and leaves exact-cut events authoritative', () => {
    const { project, clip, right, controller, bend, tx } = fixture();
    const latest = { ...controller, ...entityBase('cc'), tick: 720, value: 0.7 };
    const atCut = { ...controller, ...entityBase('cc'), tick: 960, value: 0.9 };
    const otherChannel = { ...controller, ...entityBase('cc'), channel: 3, value: 0.2 };
    const otherController = { ...controller, ...entityBase('cc'), controller: 7, value: 0.6 };
    for (const event of [latest, atCut, otherChannel, otherController]) { clip.controls[event.id] = event; clip.controlOrder.push(event.id); }
    const atCutBend = { ...bend, ...entityBase('bend'), tick: 960, value: -0.5 }; clip.pitchBends[atCutBend.id] = atCutBend; clip.pitchBendOrder.push(atCutBend.id);
    const result = applyProjectTransaction(project, validateTransaction(tx)); const after = result.project.clips[right.id] as MidiClip;
    expect(Object.values(after.controls).map(event => [event.channel, event.controller, event.value, event.tick]).sort()).toEqual([[2, 7, 0.6, 0], [2, 11, 0.9, 0], [3, 11, 0.2, 0]].sort());
    expect(Object.values(after.pitchBends)).toHaveLength(1); expect(after.pitchBends[atCutBend.id]).toMatchObject({ tick: 0, value: -0.5 });
    delete clip.controls[atCut.id]; clip.controlOrder = clip.controlOrder.filter(id => id !== atCut.id);
    const carried = applyProjectTransaction(project, validateTransaction(tx)).project.clips[right.id] as MidiClip;
    expect(Object.values(carried.controls).find(event => event.channel === 2 && event.controller === 11)?.value).toBe(0.7);
  });

  it('produces stable distinct IDs and inherits sound settings across deterministic replays', () => {
    const { project, clip, held, right, tx } = fixture(); right.gainDb = -20;
    const first = applyProjectTransaction(project, tx).project.clips[right.id] as MidiClip;
    const second = applyProjectTransaction(project, tx).project.clips[right.id] as MidiClip;
    expect(first.noteOrder).toEqual(second.noteOrder); expect(first.controlOrder).toEqual(second.controlOrder); expect(first.pitchBendOrder).toEqual(second.pitchBendOrder);
    expect(first.notes[held.id]).toBeUndefined(); expect(first.gainDb).toBe(clip.gainDb);
    expect(new Set([...Object.keys(clip.notes), ...first.noteOrder]).size).toBe(Object.keys(clip.notes).length + 1);
  });

  it.each(['loop', 'fade', 'flag'])('rejects unsupported %s MIDI-state splits without mutation', mode => {
    const { project, clip, tx } = fixture();
    if (mode === 'loop') { clip.loopEnabled = true; clip.loopLengthTicks = 960; }
    if (mode === 'fade') clip.fadeOut.durationTicks = 1920;
    if (mode === 'flag') Object.assign(tx.operations[0], { preserveMidiState: 'yes' });
    const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, tx)).toThrow(/split|Split/); expect(project).toEqual(before);
    if (mode === 'flag') expect(() => validateTransaction(tx)).toThrow();
  });

  it('retains historical onset-only partitioning when the new flag is omitted', () => {
    const { project, clip, held, right, tx } = fixture(); delete (tx.operations[0] as Extract<ProjectOperation, { kind: 'clip.split' }>).preserveMidiState;
    const after = applyProjectTransaction(project, tx).project;
    expect((after.clips[clip.id] as MidiClip).notes[held.id].durationTicks).toBe(1440);
    expect(Object.values((after.clips[right.id] as MidiClip).notes).some(note => note.pitch === held.pitch)).toBe(false);
    expect((after.clips[right.id] as MidiClip).controlOrder).toEqual([]);
  });
});
