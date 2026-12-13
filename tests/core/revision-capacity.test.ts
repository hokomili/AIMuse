import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AIMuseProjectSchema, applyHistoryPatches, applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, ProjectTransactionSchema, validateProjectIntegrity, type AIMuseProject } from '@aimuse/core';
import { makeMidiClip, makeNote, transaction } from '../../src/renderer/editor-helpers';

const max = Number.MAX_SAFE_INTEGER;
describe('canonical revision capacity matches the existing project schema', () => {
  const evidence = process.env.AIMUSE_CORE_REVISION_CAPACITY_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let serial = 0, inputs: AIMuseProject[], observations: unknown[];
  beforeEach(() => { inputs = []; observations = []; });
  afterEach(async () => {
    if (!evidence) return;
    const root = join(evidence, 'case-' + serial++); await mkdir(root, { recursive: true });
    const path = join(root, 'input-and-result.json'); await writeFile(path, JSON.stringify({ inputs, observations }, null, 2) + '\n'); const b = await readFile(path);
    await writeFile(join(root, 'subjects.json'), JSON.stringify({ title: expect.getState().currentTestName, noNativeStart: true, subjects: [{ path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }] }, null, 2) + '\n');
    labels.push({ index: labels.length, title: expect.getState().currentTestName!, root }); await writeFile(join(evidence, 'case-index.json'), JSON.stringify({ cases: labels }, null, 2) + '\n');
  });
  function fixture() {
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]], clips = [makeMidiClip(track.id, 120, 'Revision source'), makeMidiClip(track.id, 1440, 'Untouched source')];
    for (const clip of clips) { const note = makeNote(12, 60, 30); clip.notes[note.id] = note; clip.noteOrder.push(note.id); project.clips[clip.id] = clip; track.clipIds.push(clip.id); }
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Read-only source.wav', mimeType: 'audio/wav', sha256: 'b'.repeat(64), byteLength: 172, storage: 'embedded' as const, sampleRate: 48000, channels: 1, durationSamples: 64, source: 'import' as const }; project.assets[asset.id] = asset;
    validateProjectIntegrity(project); expect(AIMuseProjectSchema.safeParse(project).success).toBe(true); inputs.push(project); return { project, track, clips, asset };
  }
  function update(project: AIMuseProject, clipId: string) { return ProjectTransactionSchema.parse(transaction(project, 'Revision capacity edit', [{ kind: 'clip.update', clipId, expectedRevision: project.clips[clipId].revision, changes: { startTick: project.clips[clipId].startTick + 1 } }])); }
  function history() { const h = fixture(), moved = applyProjectTransaction(h.project, update(h.project, h.clips[0].id)), current = structuredClone(moved.project); inputs.push(current); return { ...h, moved, current }; }
  function attempt(project: AIMuseProject, fn: () => AIMuseProject | ReturnType<typeof applyProjectTransaction>) {
    const before = structuredClone(project); let result: AIMuseProject | ReturnType<typeof applyProjectTransaction> | undefined, error: unknown;
    try { result = fn(); } catch (cause) { error = cause; }
    const returned = result && ('project' in result ? result.project : result); observations.push({ before, returned, schemaAccepted: returned ? AIMuseProjectSchema.safeParse(returned).success : undefined, error: error instanceof Error ? error.message : error }); expect(project).toEqual(before); return { returned, error };
  }
  function refuses(project: AIMuseProject, fn: () => AIMuseProject | ReturnType<typeof applyProjectTransaction>) {
    const actual = attempt(project, fn); if (actual.returned) expect(AIMuseProjectSchema.safeParse(actual.returned).success).toBe(false);
    expect(actual.error).toBeInstanceOf(Error); expect((actual.error as Error).message).toMatch(/revision/); expect(actual.returned).toBeUndefined();
  }
  it('[665 baseline] refuses a transaction whose project revision would exceed the schema integer bound', () => {
    const h = fixture(); h.project.revision = max; expect(AIMuseProjectSchema.safeParse(h.project).success).toBe(true); refuses(h.project, () => applyProjectTransaction(h.project, update(h.project, h.clips[0].id)));
  });
  it('[665 baseline] refuses a transaction whose changed clip revision would exceed the schema integer bound', () => {
    const h = fixture(); h.clips[0].revision = max; expect(AIMuseProjectSchema.safeParse(h.project).success).toBe(true); refuses(h.project, () => applyProjectTransaction(h.project, update(h.project, h.clips[0].id)));
  });
  it('[665 baseline] refuses history whose project revision would exceed the schema integer bound', () => {
    const h = history(); h.current.revision = max; expect(AIMuseProjectSchema.safeParse(h.current).success).toBe(true); refuses(h.current, () => applyHistoryPatches(h.current, h.moved.inversePatches, HUMAN_ACTOR, 'Undo at project limit', 'undo', h.moved.patches));
  });
  it('[665 baseline] refuses history whose changed clip revision would exceed the schema integer bound', () => {
    const h = history(); h.current.clips[h.clips[0].id].revision = max; expect(AIMuseProjectSchema.safeParse(h.current).success).toBe(true); refuses(h.current, () => applyHistoryPatches(h.current, h.moved.inversePatches, HUMAN_ACTOR, 'Undo at clip limit', 'undo', h.moved.patches));
  });
  it('retains schema-valid MAX project and entity metadata for read-only integrity validation', () => {
    const h = fixture(); h.project.revision = h.track.revision = h.clips[0].revision = h.asset.revision = max; h.clips[0].notes[h.clips[0].noteOrder[0]].revision = max;
    const before = structuredClone(h.project); expect(() => validateProjectIntegrity(h.project)).not.toThrow(); expect(AIMuseProjectSchema.safeParse(h.project).success).toBe(true); observations.push({ accepted: h.project }); expect(h.project).toEqual(before);
  });
  it('admits the final safe transaction project increment and keeps exact JSON schema round-trip', () => {
    const h = fixture(); h.project.revision = max - 1; const result = applyProjectTransaction(h.project, update(h.project, h.clips[0].id)); observations.push({ result }); expect(result.project.revision).toBe(max); expect(AIMuseProjectSchema.parse(JSON.parse(JSON.stringify(result.project)))).toEqual(result.project);
  });
  it('admits the final safe changed-clip increment while preserving MAX read-only track and source metadata', () => {
    const h = fixture(); h.clips[0].revision = max - 1; h.track.revision = h.asset.revision = max; const result = applyProjectTransaction(h.project, update(h.project, h.clips[0].id)); observations.push({ result });
    expect(result.project.clips[h.clips[0].id].revision).toBe(max); expect(result.project.tracks[h.track.id].revision).toBe(max); expect(result.project.assets[h.asset.id]).toEqual(h.asset); expect(AIMuseProjectSchema.safeParse(result.project).success).toBe(true);
  });
  it('admits the final safe history project increment under ordinary selective Undo', () => {
    const h = history(); h.current.revision = max - 1; const result = applyHistoryPatches(h.current, h.moved.inversePatches, HUMAN_ACTOR, 'Final safe project Undo', 'undo', h.moved.patches); observations.push({ result }); expect(result.revision).toBe(max); expect(result.clips[h.clips[0].id].startTick).toBe(h.clips[0].startTick); expect(AIMuseProjectSchema.safeParse(result).success).toBe(true);
  });
  it('admits the final safe history entity increment without discarding saved peer values', () => {
    const h = history(); h.current.clips[h.clips[0].id].revision = max - 1; h.current.clips[h.clips[1].id].gainDb = -7; const result = applyHistoryPatches(h.current, h.moved.inversePatches, HUMAN_ACTOR, 'Final safe clip Undo', 'undo', h.moved.patches); observations.push({ result }); expect(result.clips[h.clips[0].id].revision).toBe(max); expect(result.clips[h.clips[1].id].gainDb).toBe(-7); expect(AIMuseProjectSchema.safeParse(result).success).toBe(true);
  });
  it('refuses a later overflowing entity without installing earlier members of the same transaction', () => {
    const h = fixture(); h.clips[1].revision = max; const edit = transaction(h.project, 'Atomic later overflow', h.clips.map(clip => ({ kind: 'clip.update', clipId: clip.id, expectedRevision: clip.revision, changes: { gainDb: -3 } }))); refuses(h.project, () => applyProjectTransaction(h.project, edit));
  });
  it('counts both ordinary touches when a compound transaction advances the same entity twice', () => {
    const h = fixture(); h.clips[0].revision = max - 1; const edit = transaction(h.project, 'Two touches at final capacity', [{ kind: 'clip.update', clipId: h.clips[0].id, expectedRevision: max - 1, changes: { gainDb: -3 } }, { kind: 'clip.update', clipId: h.clips[0].id, expectedRevision: max, changes: { muted: true } }]); refuses(h.project, () => applyProjectTransaction(h.project, edit));
  });
  it('does not charge untouched MAX clip or note metadata for an independent clip edit', () => {
    const h = fixture(); h.clips[1].revision = max; h.clips[0].notes[h.clips[0].noteOrder[0]].revision = max; const result = applyProjectTransaction(h.project, update(h.project, h.clips[0].id)); observations.push({ result }); expect(result.project.clips[h.clips[1].id]).toEqual(h.clips[1]); expect(AIMuseProjectSchema.safeParse(result.project).success).toBe(true);
  });
  it('retains complete deletion of MAX read-only source metadata without inventing track or asset increments', () => {
    const h = fixture(); h.clips[0].revision = h.track.revision = h.asset.revision = max; const result = applyProjectTransaction(h.project, transaction(h.project, 'Delete MAX read-only source', [{ kind: 'clip.delete', clipId: h.clips[0].id, expectedRevision: max }])); observations.push({ result }); expect(result.project.clips[h.clips[0].id]).toBeUndefined(); expect(result.project.tracks[h.track.id].revision).toBe(max); expect(result.project.assets[h.asset.id]).toEqual(h.asset); expect(AIMuseProjectSchema.safeParse(result.project).success).toBe(true);
  });
  it('refuses restoring a deleted MAX entity when ordinary history metadata would overflow', () => {
    const h = fixture(); h.clips[0].revision = max; const deleted = applyProjectTransaction(h.project, transaction(h.project, 'Delete final entity', [{ kind: 'clip.delete', clipId: h.clips[0].id, expectedRevision: max }]));
    inputs.push(deleted.project); refuses(deleted.project, () => applyHistoryPatches(deleted.project, deleted.inversePatches, HUMAN_ACTOR, 'Cannot advance restored MAX entity', 'undo', deleted.patches));
  });
  it('can add a fresh clip to a MAX read-only destination track without advancing that track revision', () => {
    const h = fixture(); h.track.revision = max; const clip = makeMidiClip(h.track.id, 8000, 'Fresh identity'), result = applyProjectTransaction(h.project, transaction(h.project, 'Add to MAX read-only target', [{ kind: 'clip.add', clip, expectedTrackReference: { revision: max, kind: h.track.kind, createdAt: h.track.createdAt, createdBy: h.track.createdBy } }])); observations.push({ result }); expect(result.project.clips[clip.id].revision).toBe(0); expect(result.project.tracks[h.track.id].revision).toBe(max); expect(AIMuseProjectSchema.safeParse(result.project).success).toBe(true);
  });
  it.each(['project', 'clip'] as const)('rejects already-unsafe %s revision metadata consistently with the schema', target => {
    const h = fixture(); if (target === 'project') h.project.revision = max + 1; else h.clips[0].revision = max + 1;
    expect(AIMuseProjectSchema.safeParse(h.project).success).toBe(false); const before = structuredClone(h.project); expect(() => validateProjectIntegrity(h.project)).toThrow(/revision/); expect(h.project).toEqual(before);
  });
});
