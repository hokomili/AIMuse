import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, ProjectTransactionSchema, validateProjectIntegrity, type AIMuseProject } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';
import { clipGroupCapture, clipMovementSubject, clipStepSubject, clipTrimSubject, clipTrimStepSubject } from '../../src/renderer/clip-group-edits';
import { clipDeletionSubject } from '../../src/renderer/clip-group-deletion';
import { clipMembersSelection } from '../../src/renderer/clip-selection';

type Mode = 'move' | 'trim' | 'delete';
const max = Number.MAX_SAFE_INTEGER;
const modes: Mode[] = ['move', 'trim', 'delete'];

describe('complete clip group admission at canonical limits', () => {
  const evidence = process.env.AIMUSE_CLIP_GROUP_ADMISSION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let serial = 0, inputs: AIMuseProject[], observations: unknown[];
  beforeEach(() => { inputs = []; observations = []; });
  afterEach(async () => {
    if (!evidence) return;
    const root = join(evidence, 'case-' + serial++); await mkdir(root, { recursive: true });
    const path = join(root, 'input-and-result.json');
    await writeFile(path, JSON.stringify({ inputs, observations }, null, 2) + '\n');
    const bytes = await readFile(path);
    await writeFile(join(root, 'subjects.json'), JSON.stringify({ title: expect.getState().currentTestName, noNativeStart: true, subjects: [{ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }] }, null, 2) + '\n');
    labels.push({ index: labels.length, title: expect.getState().currentTestName!, root });
    await writeFile(join(evidence, 'case-index.json'), JSON.stringify({ cases: labels }, null, 2) + '\n');
  });
  function fixture(count: number) {
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]], other = createTrack('instrument', 'Hidden group members', '#abcdef');
    other.collapsed = true; project.tracks[other.id] = other; project.trackOrder.push(other.id);
    const lane = { ...entityBase('take'), trackId: track.id, name: 'Group source lane', active: true, clipIds: [] as string[] }; project.takeLanes[lane.id] = lane;
    const clips = Array.from({ length: count }, (_, index) => {
      const clip = makeMidiClip(index % 2 ? other.id : track.id, 120 + index * 4, 'Group source ' + index);
      clip.durationTicks = 240 + index % 3 * 10; clip.gainDb = -index % 12;
      if (index % 2 === 0) { clip.takeLaneId = lane.id; lane.clipIds.push(clip.id); }
      const note = makeNote(12, 60 + index % 12, 30); clip.notes[note.id] = note; clip.noteOrder.push(note.id);
      project.clips[clip.id] = clip; project.tracks[clip.trackId].clipIds.push(clip.id); return clip;
    });
    const unselected = makeMidiClip(track.id, 8000, 'Keep this clip'); project.clips[unselected.id] = unselected; track.clipIds.push(unselected.id);
    validateProjectIntegrity(project); inputs.push(project);
    return { project, clips, ids: clips.map(clip => clip.id).reverse(), track, other, lane, unselected };
  }
  function subject(project: AIMuseProject, ids: string[], mode: Mode) {
    const selection = clipMembersSelection(project, ids);
    return mode === 'move' ? clipMovementSubject(project, ids, selection.startTick! + 1)
      : mode === 'trim' ? clipTrimSubject(project, ids, selection.endTick! + 1) : clipDeletionSubject(project, ids);
  }
  function refused(project: AIMuseProject, ids: string[]) {
    const plans = [clipGroupCapture(project, ids), ...modes.map(mode => subject(project, ids, mode)), clipStepSubject(project, ids, 1, 1), clipTrimStepSubject(project, ids, 1, 1)];
    observations.push({ ids, plans }); for (const plan of plans) expect(plan).toBeUndefined();
  }
  it('[664 baseline] refuses all 513 members before constructing an oversized canonical transaction', () => {
    const { project, ids } = fixture(513), raw = transaction(project, 'Oversized source control', ids.map(clipId => ({ kind: 'clip.delete', clipId, expectedRevision: 0 })));
    expect(ProjectTransactionSchema.safeParse(raw).success).toBe(false); expect(() => applyProjectTransaction(project, raw)).toThrow(); refused(project, ids);
  });
  it('[664 baseline] refuses all group edit kinds when the project cannot advance once', () => {
    const { project, ids } = fixture(2); project.revision = max; const before = structuredClone(project); refused(project, ids); expect(project).toEqual(before);
  });
  it('[664 baseline] refuses clip revision overflow for movement and trimming while retaining a canonical deletion of read-only MAX metadata', () => {
    const { project, ids, clips, track, other, lane, unselected } = fixture(2);
    clips[0].revision = max; track.revision = max; other.revision = max; lane.revision = max; const before = structuredClone(project);
    const plans = [clipMovementSubject(project, ids, 121), clipStepSubject(project, ids, 1, 1), clipTrimSubject(project, ids, 300), clipTrimStepSubject(project, ids, 1, 1)]; observations.push({ plans });
    for (const plan of plans) expect(plan).toBeUndefined();
    const plan = clipDeletionSubject(project, ids)!; expect(plan.operations).toHaveLength(2);
    const result = applyProjectTransaction(project, ProjectTransactionSchema.parse(transaction(project, 'Delete MAX read-only sources', plan.operations)));
    observations.push({ plan, result }); expect(result.project.revision).toBe(1);
    expect(ids.every(id => !result.project.clips[id])).toBe(true); expect(result.project.clips[unselected.id]).toEqual(unselected);
    expect(result.project.tracks[track.id].revision).toBe(max); expect(result.project.tracks[other.id].revision).toBe(max); expect(result.project.takeLanes[lane.id]).toEqual({ ...lane, clipIds: [] }); expect(project).toEqual(before);
  });
  it('admits every one of 512 mixed and hidden members in activation order, preserves values and supports ordinary Undo and Redo', () => {
    const { project, ids, clips, unselected } = fixture(512), before = structuredClone(project);
    expect(clipGroupCapture(project, ids)!.members.map(member => member.clipId)).toEqual(ids);
    for (const mode of modes) {
      const plan = subject(project, ids, mode)!; expect(plan.operations).toHaveLength(512); expect(plan.request.entityIds).toEqual(ids); expect(plan.members.map(member => member.clipId)).toEqual(ids);
      expect(plan.operations.map(operation => 'clipId' in operation ? operation.clipId : undefined)).toEqual(ids);
      const result = applyProjectTransaction(project, ProjectTransactionSchema.parse(transaction(project, 'Complete 512 ' + mode, plan.operations)));
      observations.push({ mode, plan, result }); expect(result.project.revision).toBe(1); expect(result.project.clips[unselected.id]).toEqual(unselected);
      for (const clip of clips) {
        if (mode === 'delete') expect(result.project.clips[clip.id]).toBeUndefined();
        else { const actual = result.project.clips[clip.id]; expect(actual.revision).toBe(1); expect(actual.startTick).toBe(clip.startTick + (mode === 'move' ? 1 : 0)); expect(actual.durationTicks).toBe(clip.durationTicks + (mode === 'trim' ? 1 : 0)); expect(actual.kind === 'midi' && actual.notes).toEqual(clip.notes); expect(actual.gainDb).toBe(clip.gainDb); }
      }
      const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo complete group', 'undo', result.patches);
      const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo complete group', 'redo', result.inversePatches);
      expect(ids.map(id => undone.clips[id].startTick)).toEqual(ids.map(id => project.clips[id].startTick));
      expect(ids.map(id => undone.clips[id].durationTicks)).toEqual(ids.map(id => project.clips[id].durationTicks));
      expect(ids.map(id => redone.clips[id]?.startTick)).toEqual(ids.map(id => result.project.clips[id]?.startTick));
      for (const track of Object.values(project.tracks)) { expect(undone.tracks[track.id].clipIds).toEqual(track.clipIds); expect(redone.tracks[track.id].clipIds).toEqual(result.project.tracks[track.id].clipIds); }
    }
    expect(project).toEqual(before);
  });
  it('retains the complete 1025-member non-edit range while refusing every group edit without truncation or mutation', () => {
    const { project, ids } = fixture(1025), before = structuredClone(project); refused(project, ids);
    const selection = clipMembersSelection(project, ids); observations.push({ selection });
    expect(selection.clipIds).toEqual(ids); expect(selection.trackIds).toHaveLength(2); expect(selection.startTick).toBe(120); expect(selection.endTick).toBe(Math.max(...ids.map(id => project.clips[id].startTick + project.clips[id].durationTicks))); expect(project).toEqual(before);
  });
  it.each(modes)('admits the final safe project increment for %s without a second metadata charge', mode => {
    const { project, ids } = fixture(2); project.revision = max - 1; const plan = subject(project, ids, mode)!;
    const result = applyProjectTransaction(project, ProjectTransactionSchema.parse(transaction(project, 'Final project capacity', plan.operations))); observations.push({ mode, plan, result });
    expect(result.project.revision).toBe(max); refused(result.project, ids);
  });
  it.each(['move', 'trim'] as const)('admits the final safe selected-clip increment for %s and then refuses a further edit', mode => {
    const { project, ids, clips } = fixture(2); clips[1].revision = max - 1;
    const plan = subject(project, ids, mode)!, result = applyProjectTransaction(project, ProjectTransactionSchema.parse(transaction(project, 'Final clip capacity', plan.operations))); observations.push({ mode, plan, result });
    expect(result.project.clips[clips[1].id].revision).toBe(max); expect(subject(result.project, ids, 'move')).toBeUndefined(); expect(subject(result.project, ids, 'trim')).toBeUndefined(); expect(subject(result.project, ids, 'delete')!.operations).toHaveLength(2);
  });
  it('rejects invalid project or selected-clip revision metadata rather than emitting an unsafe or partial subject', () => {
    for (const revision of [-1, 0.5, NaN, Infinity, max + 1]) {
      const { project, ids, clips } = fixture(2); project.revision = revision; refused(project, ids); project.revision = 0; clips[1].revision = revision; refused(project, ids);
    }
  });
  it('rejects a stale last member atomically even for an otherwise admitted complete 512-member capture', () => {
    const { project, ids } = fixture(512), plan = subject(project, ids, 'move')!, last = ids[511];
    const peer = applyProjectTransaction(project, transaction(project, 'Changed last member', [{ kind: 'clip.update', clipId: last, expectedRevision: 0, changes: { gainDb: -4 } }])).project, before = structuredClone(peer);
    expect(() => applyProjectTransaction(peer, transaction(peer, 'Rejected complete group', plan.operations))).toThrow(/changed from revision/); observations.push({ plan, peer });
    expect(peer).toEqual(before); expect(plan.operations.at(-1)).toMatchObject({ clipId: last, expectedRevision: 0 });
  });
});
