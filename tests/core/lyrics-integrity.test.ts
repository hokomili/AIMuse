import { describe, expect, it } from 'vitest';
import {
  applyHistoryPatches,
  applyProjectTransaction,
  createId,
  createProject,
  nowIso,
  validateProjectIntegrity,
  validateTransaction,
  type Actor,
  type AIMuseProject,
  type ProjectOperation,
  type ProjectTransaction,
} from '@aimuse/core';

const AGENT: Actor = { id: 'agent-lyrics', kind: 'agent', name: 'Lyrics Agent', color: '#22d3ee', client: { product: 'vitest', model: 'fixture' } };
const REVIEWER: Actor = { id: 'agent-lyrics-reviewer', kind: 'agent', name: 'Lyrics Reviewer', color: '#a78bfa', client: { product: 'vitest', model: 'fixture-review' } };

function transaction(projectId: string, lyrics: string, actor: Actor): ProjectTransaction {
  return {
    id: createId('tx'), clientOperationId: createId('op'), projectId, actor, label: 'Lyrics integrity', createdAt: nowIso(),
    operations: [{ kind: 'lyrics.set', lyrics }],
  };
}

function semanticProject(project: unknown): unknown {
  return JSON.parse(JSON.stringify(project, (key, value) => ['activity', 'dirty', 'revision', 'updatedAt', 'updatedBy'].includes(key) ? undefined : value));
}

function setAndVerifyInverse(project: AIMuseProject, lyrics: string, actor: Actor): AIMuseProject {
  const committed = applyProjectTransaction(project, transaction(project.id, lyrics, actor), { authenticatedActor: actor });
  const undone = applyHistoryPatches(committed.project, committed.inversePatches, actor, 'Undo lyrics edit', 'undo');
  expect(semanticProject(undone)).toEqual(semanticProject(project));
  expect(committed.project.activity.at(-1)?.actor.id).toBe(actor.id);
  validateProjectIntegrity(committed.project);
  return committed.project;
}

describe('lyrics integrity', () => {
  it('guards exact text independently from unrelated project revisions and remains invertible', () => {
    let project = createProject('song'); project.lyrics = '  Verse\n雪  ';
    project = applyProjectTransaction(project, { ...transaction(project.id, '', AGENT), operations: [{ kind: 'track.update', trackId: project.trackOrder[0], changes: { gainDb: -3 }, expectedRevision: 0 }] }).project;
    const result = applyProjectTransaction(project, { ...transaction(project.id, '', AGENT), operations: [{ kind: 'lyrics.set', lyrics: '  Refrain\n雪  ', expectedLyrics: project.lyrics }] });
    expect(result.project.lyrics).toBe('  Refrain\n雪  '); expect(result.project.tracks[project.trackOrder[0]].gainDb).toBe(-3);
    expect(semanticProject(applyHistoryPatches(result.project, result.inversePatches, AGENT, 'Undo guarded lyrics', 'undo'))).toEqual(semanticProject(project));
  });

  it('rejects stale or whitespace-different text and rolls back earlier operations atomically', () => {
    const original = createProject('song'); const project = applyProjectTransaction(original, transaction(original.id, 'Peer lyrics\n', REVIEWER)).project; const before = structuredClone(project);
    for (const expectedLyrics of ['', 'Peer lyrics']) expect(() => applyProjectTransaction(project, { ...transaction(project.id, 'Overwrite', AGENT), operations: [{ kind: 'track.update', trackId: project.trackOrder[0], changes: { gainDb: -9 }, expectedRevision: 0 }, { kind: 'lyrics.set', lyrics: 'Overwrite', expectedLyrics }] })).toThrow(/Shared lyrics changed/);
    expect(project).toEqual(before);
  });

  it('checks sequential text within the same batch while preserving legacy unguarded sets', () => {
    const project = createProject('song'); const edit = { ...transaction(project.id, '', AGENT), operations: [{ kind: 'lyrics.set', lyrics: 'One', expectedLyrics: '' }, { kind: 'lyrics.set', lyrics: 'Two', expectedLyrics: 'One' }] as ProjectOperation[] };
    const result = applyProjectTransaction(project, edit); expect(result.project.lyrics).toBe('Two');
    expect(() => applyProjectTransaction(project, { ...edit, operations: [edit.operations[0], { kind: 'lyrics.set', lyrics: 'Wrong', expectedLyrics: '' }] })).toThrow(/Shared lyrics changed/); expect(project.lyrics).toBe('');
    expect(applyProjectTransaction(result.project, transaction(project.id, 'Legacy replacement', REVIEWER)).project.lyrics).toBe('Legacy replacement');
  });

  it('bounds and validates optional expected text in schemas and direct reducer calls', () => {
    const project = createProject('song'); const maximum = 'a'.repeat(200_000); project.lyrics = maximum;
    const validate = (operation: unknown) => validateTransaction({ ...transaction(project.id, '', AGENT), operations: [operation] }).operations[0];
    expect(validate({ kind: 'lyrics.set', lyrics: '', expectedLyrics: maximum })).toMatchObject({ expectedLyrics: maximum });
    expect(applyProjectTransaction(project, { ...transaction(project.id, '', AGENT), operations: [{ kind: 'lyrics.set', lyrics: '', expectedLyrics: maximum }] }).project.lyrics).toBe('');
    for (const expectedLyrics of ['b'.repeat(200_001), 42, null]) {
      const operation = { kind: 'lyrics.set', lyrics: '', expectedLyrics };
      expect(() => validate(operation)).toThrow(); expect(() => applyProjectTransaction(project, { ...transaction(project.id, '', AGENT), operations: [operation as ProjectOperation] })).toThrow(/Expected lyrics/); expect(project.lyrics).toBe(maximum);
    }
    expect(() => validate({ kind: 'lyrics.set', lyrics: '', expectedLyrics: '', surprise: true })).toThrow();
  });

  it('keeps exact set, replace and clear lifecycles semantically invertible', () => {
    let project = createProject('song', 'Lyrics lifecycle');
    const draft = '  First line\nSecond line  ';
    project = setAndVerifyInverse(project, draft, AGENT);
    expect(project.lyrics).toBe(draft);

    const revision = 'Revised verse\n\nFinal line';
    project = setAndVerifyInverse(project, revision, REVIEWER);
    expect(project.lyrics).toBe(revision);

    project = setAndVerifyInverse(project, '', REVIEWER);
    expect(project.lyrics).toBe('');
  });

  it('accepts the declared maximum and rejects longer or non-string lyrics without truncation', () => {
    const project = createProject('song', 'Lyrics limits');
    const maximum = 'a'.repeat(200_000);
    const accepted = applyProjectTransaction(project, transaction(project.id, maximum, AGENT), { authenticatedActor: AGENT }).project;
    expect(accepted.lyrics).toBe(maximum);
    expect(project.lyrics).toBe('');
    validateProjectIntegrity(accepted);

    const overlong = 'b'.repeat(200_001);
    expect(() => applyProjectTransaction(project, transaction(project.id, overlong, AGENT), { authenticatedActor: AGENT })).toThrow(/200,000/);
    expect(project.lyrics).toBe('');

    const invalidProject = structuredClone(project);
    invalidProject.lyrics = overlong;
    expect(() => validateProjectIntegrity(invalidProject)).toThrow(/200,000/);

    const nonStringProject = structuredClone(project);
    (nonStringProject as unknown as Record<string, unknown>).lyrics = 42;
    expect(() => validateProjectIntegrity(nonStringProject)).toThrow(/200,000/);
    const invalidOperation = { kind: 'lyrics.set', lyrics: 42 } as unknown as ProjectOperation;
    expect(() => applyProjectTransaction(project, {
      ...transaction(project.id, '', AGENT), operations: [invalidOperation],
    }, { authenticatedActor: AGENT })).toThrow(/200,000/);
  });
});
