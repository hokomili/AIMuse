import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type AIMuseProject, type ProjectOperation } from '@aimuse/core';
import { transaction } from '../../src/renderer/editor-helpers';

const rename = (name: string, expectedName?: string) => ({ kind: 'project.rename', name, ...(expectedName === undefined ? {} : { expectedName }) }) as ProjectOperation;
const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, transaction(project, 'Rename project', operations));

describe('project name editing', () => {
  it('guards only the exact name, preserving unrelated edits and attributed undo', () => {
    let project = createProject('song', 'Original title');
    project = apply(project, [{ kind: 'track.update', trackId: project.trackOrder[0], changes: { pan: 0.25 }, expectedRevision: 0 }]).project;
    const result = apply(project, [rename('  New title 雪  ', 'Original title')]);
    expect(result.project.name).toBe('New title 雪'); expect(result.project.tracks[project.trackOrder[0]].pan).toBe(0.25);
    expect(result.project.activity.at(-1)?.actor.id).toBe(HUMAN_ACTOR.id);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo title', 'undo');
    expect(undone.name).toBe('Original title'); expect(undone.tracks).toEqual(project.tracks);
  });

  it('rejects a stale or whitespace-different guard before retaining any batch changes', () => {
    const project = createProject('sfx', 'Peer title'); const before = structuredClone(project);
    for (const expectedName of ['Original title', ' Peer title ', '']) {
      expect(() => apply(project, [{ kind: 'track.update', trackId: project.trackOrder[0], changes: { pan: 0.75 }, expectedRevision: 0 }, rename('Local draft', expectedName)])).toThrow(/Project name changed/);
      expect(project).toEqual(before);
    }
  });

  it('checks sequential names in a batch and preserves unguarded rename compatibility', () => {
    const project = createProject('song', 'Original');
    expect(apply(project, [rename('One', 'Original'), rename('Two', 'One')]).project.name).toBe('Two');
    expect(() => apply(project, [rename('One', 'Original'), rename('Two', 'Original')])).toThrow(/Project name changed/);
    expect(project.name).toBe('Original'); expect(apply(project, [rename('  Direct caller  ')]).project.name).toBe('Direct caller');
  });

  it('admits optional expected name through the public strict operation schema', () => {
    const project = createProject('song', 'a'.repeat(200)); const edit = transaction(project, 'Rename', [rename('New', project.name)]);
    expect(validateTransaction(edit).operations[0]).toMatchObject({ expectedName: project.name });
    expect(apply(project, [rename('New', project.name)]).project.name).toBe('New');
    expect(() => validateTransaction({ ...edit, operations: [{ ...edit.operations[0], surprise: true }] })).toThrow();
  });

  it.each([42, null, 'x'.repeat(201)])('rejects malformed expected name %j in schema and direct reducer use', (expectedName) => {
    const project = createProject('song', 'Original'); const operation = { kind: 'project.rename', name: 'New', expectedName } as unknown as ProjectOperation;
    expect(() => validateTransaction(transaction(project, 'Invalid rename', [operation]))).toThrow();
    expect(() => apply(project, [operation])).toThrow(/Expected project name/); expect(project.name).toBe('Original');
  });
});
