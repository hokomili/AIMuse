import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, validateTransaction, type MidiClip, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';

type Semantic = Extract<ProjectOperation, { kind: 'midi.semantic' }>;
function content(value: unknown): unknown { return JSON.parse(JSON.stringify(value, (key, item) => ['revision', 'createdAt', 'updatedAt', 'updatedBy'].includes(key) ? undefined : item)); }
function tx(projectId: string, operations: ProjectOperation[]): ProjectTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Transform notes', createdAt: nowIso(), operations };
}
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const notes = [61, 65, 68].map((pitch, i) => ({ ...entityBase('note'), startTick: 137 + i * 360, durationTicks: 200, pitch, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 }));
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  const operation: Semantic = { kind: 'midi.semantic', clipId: clip.id, action: 'transpose', semitones: 12, expectedRevision: 0 };
  return { project, clip, notes, operation };
}

describe('MIDI transformation admission and inverse behavior', () => {
  it.each(['empty', 'repeated', 'missing'] as const)('rejects %s explicit selections atomically instead of changing unintended notes', kind => {
    const { project, notes, operation } = fixture(); const before = structuredClone(project);
    operation.noteIds = kind === 'empty' ? [] : kind === 'repeated' ? [notes[0].id, notes[0].id] : [notes[0].id, 'missing-note'];
    const edit = tx(project.id, [{ kind: 'project.rename', name: 'Must not commit' }, operation]);
    if (kind !== 'missing') expect(() => validateTransaction(edit)).toThrow();
    expect(() => applyProjectTransaction(project, edit)).toThrow(); expect(project).toEqual(before);
  });
  it.each([
    { action: 'unknown' }, { seed: 1.5 }, { timingTicks: -1 }, { timingTicks: 0.1 }, { velocityAmount: 1.1 },
    { semitones: 128 }, { semitones: 0.1 }, { gapTicks: 0.5 }, { offsetTicks: 0.5 }, { stepTicks: 0 },
    { gridTicks: 0.5 }, { strength: Infinity }, { seed: Number.MAX_SAFE_INTEGER + 1 }, { timingTicks: null },
  ])('rejects malformed declared parameters %j through wire and direct reducer', changes => {
    const { project, operation } = fixture(); const before = structuredClone(project);
    const edit = tx(project.id, [{ ...operation, ...changes } as Semantic]);
    expect(() => validateTransaction(edit)).toThrow(); expect(() => applyProjectTransaction(project, edit)).toThrow(); expect(project).toEqual(before);
  });
  it('rejects unsafe transformed timing and negative duplicates without a partial commit', () => {
    const { project, notes, operation } = fixture(); const before = structuredClone(project);
    for (const offsetTicks of [-200, Number.MAX_SAFE_INTEGER]) {
      const edit = tx(project.id, [{ ...operation, action: 'duplicate', noteIds: [notes[0].id], offsetTicks }]);
      expect(() => applyProjectTransaction(project, edit)).toThrow(); expect(project).toEqual(before);
    }
  });
  it.each(['quantize', 'legato', 'arpeggiate'] as const)('rejects computed %s overflow without committing the transaction', action => {
    const { project, notes, operation } = fixture();
    if (action === 'quantize') { notes[0].startTick = Number.MAX_SAFE_INTEGER - 100; notes[0].durationTicks = 50; }
    const before = structuredClone(project);
    const edit = tx(project.id, [{ ...operation, action, gridTicks: 1024, gapTicks: -Number.MAX_SAFE_INTEGER, stepTicks: Number.MAX_SAFE_INTEGER }]);
    validateTransaction(edit);
    expect(() => applyProjectTransaction(project, edit)).toThrow('safe note timing'); expect(project).toEqual(before);
  });
  it.each(['quantize', 'humanize', 'transpose', 'legato', 'duplicate', 'arpeggiate'] as const)('keeps valid %s transformations deterministic, selected and reversible', action => {
    const { project, clip, notes, operation } = fixture();
    const edit = tx(project.id, [{ ...operation, action, noteIds: [notes[0].id, notes[1].id], gridTicks: 240, strength: 1, seed: 42, timingTicks: 18, velocityAmount: 0.08, gapTicks: 10, offsetTicks: 960, stepTicks: 120 }]);
    validateTransaction(edit);
    const result = applyProjectTransaction(project, edit); const changed = result.project.clips[clip.id] as MidiClip;
    expect(changed.notes[notes[2].id]).toEqual(notes[2]);
    expect(content(changed)).toEqual(content(applyProjectTransaction(project, edit).project.clips[clip.id]));
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo transform', 'undo').clips[clip.id] as MidiClip;
    expect(content(undone.notes)).toEqual(content(clip.notes)); expect(undone.noteOrder).toEqual(clip.noteOrder);
    if (action === 'quantize') expect(changed.notes[notes[0].id].startTick).toBe(240);
    if (action === 'transpose') expect(changed.notes[notes[0].id].pitch).toBe(73);
    if (action === 'duplicate') { expect(changed.noteOrder).toHaveLength(5); expect(changed.notes[changed.noteOrder[3]].startTick).toBe(1097); }
    if (action === 'legato') expect(changed.notes[notes[0].id].durationTicks).toBe(350);
    if (action === 'arpeggiate') expect(changed.notes[notes[1].id]).toMatchObject({ startTick: 257, durationTicks: 120 });
  });
  it('uses omission for all notes and rejects a stale clip revision', () => {
    const { project, clip, notes, operation } = fixture(); const edit = tx(project.id, [operation]);
    const result = applyProjectTransaction(project, edit); const changed = result.project.clips[clip.id] as MidiClip;
    expect(notes.map(note => changed.notes[note.id].pitch)).toEqual([73, 77, 80]);
    expect(() => applyProjectTransaction(result.project, tx(project.id, [operation]))).toThrow(/revision/);
  });
});
