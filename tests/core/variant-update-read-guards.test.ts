import { describe, expect, it } from 'vitest';
import {
  applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso,
  TransactionConflictError, validateTransaction, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Variant,
} from '@aimuse/core';

type ReadGuards = { expectedCreatedAt?: string; expectedStatus?: Variant['status'] };

function transaction(projectId: string, operations: ProjectOperation[]): ProjectTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Guarded variant fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations };
}

function fixture() {
  const initial = createProject('song', 'Retained variant sources');
  const asset = { ...entityBase('asset', HUMAN_ACTOR), kind: 'checkpoint' as const, name: 'Stored snapshot', mimeType: 'application/json', sha256: 'd'.repeat(64), byteLength: 64, storage: 'embedded' as const, source: 'system' as const };
  const checkpoint = { ...entityBase('checkpoint', HUMAN_ACTOR), name: 'Retained base', snapshotAssetId: asset.id, automatic: false, projectRevision: initial.revision };
  const variant: Variant = { ...entityBase('variant', HUMAN_ACTOR), name: 'Retained alternate', baseCheckpointId: checkpoint.id, snapshotAssetId: asset.id, status: 'active', projectRevision: initial.revision };
  const project = applyProjectTransaction(initial, transaction(initial.id, [
    { kind: 'asset.add', asset }, { kind: 'checkpoint.register', checkpoint }, { kind: 'variant.register', variant },
  ]), { authenticatedActor: HUMAN_ACTOR }).project;
  function update(guards: ReadGuards = {}): ProjectOperation & ReadGuards {
    const current = project.variants[variant.id];
    return { kind: 'variant.update', variantId: current.id, changes: { name: 'Guarded rename' }, expectedRevision: current.revision, ...guards };
  }
  return { project, variant: project.variants[variant.id], assetId: asset.id, checkpointId: checkpoint.id, update };
}

function semanticProject(project: AIMuseProject): unknown {
  return JSON.parse(JSON.stringify(project, (key, value) => ['activity', 'dirty', 'revision', 'updatedAt', 'updatedBy'].includes(key) ? undefined : value));
}

describe('optional variant metadata read guards', () => {
  it.each(['active', 'merged', 'discarded'] as const)('accepts schema-preserved guards matching an observed %s variant', status => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.variant.id].status = status;
    const operation = h.update({ expectedCreatedAt: h.variant.createdAt, expectedStatus: status });
    const validated = validateTransaction(transaction(project.id, [operation]));
    expect(validated.operations[0]).toEqual(operation);
    const result = applyProjectTransaction(project, validated, { authenticatedActor: HUMAN_ACTOR });
    expect(result.project.variants[h.variant.id]).toMatchObject({ name: 'Guarded rename', status, createdAt: h.variant.createdAt, baseCheckpointId: h.checkpointId, snapshotAssetId: h.assetId });
    expect(Object.hasOwn(result.project.variants[h.variant.id], 'expectedCreatedAt')).toBe(false);
    expect(Object.hasOwn(result.project.variants[h.variant.id], 'expectedStatus')).toBe(false);
  });

  it.each([
    ['active', 'merged'], ['active', 'discarded'], ['merged', 'active'], ['discarded', 'active'],
  ] as const)('rejects expected %s against current %s even with matching entity revision', (expectedStatus, status) => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.variant.id].status = status;
    const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project.id, [h.update({ expectedStatus })]), { authenticatedActor: HUMAN_ACTOR })).toThrow('Variant status changed. Observe current state and retry.');
    expect(project).toEqual(before);
  });

  it('rejects a replaced creation identity under the same ID and revision', () => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.variant.id].createdAt = '2026-09-01T00:00:00.000Z';
    const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project.id, [h.update({ expectedCreatedAt: h.variant.createdAt, expectedStatus: 'active' })]), { authenticatedActor: HUMAN_ACTOR })).toThrow('Variant creation identity changed. Observe current state and retry.');
    expect(project).toEqual(before);
  });

  it.each([
    { expectedCreatedAt: 'invalid timestamp' }, { expectedStatus: 'archived' },
  ])('rejects malformed raw read guards before mutation: %j', invalid => {
    const h = fixture(); const before = structuredClone(h.project);
    const operation = h.update(invalid as ReadGuards);
    expect(() => applyProjectTransaction(h.project, transaction(h.project.id, [operation]), { authenticatedActor: HUMAN_ACTOR })).toThrow(/Variant (creation identity|status) changed/);
    expect(h.project).toEqual(before);
  });

  it('keeps guarded status edits attributed, reversible and source preserving', () => {
    const h = fixture(); const operation = { ...h.update({ expectedCreatedAt: h.variant.createdAt, expectedStatus: 'active' }), changes: { status: 'discarded' as const } } as ProjectOperation;
    const result = applyProjectTransaction(h.project, validateTransaction(transaction(h.project.id, [operation])), { authenticatedActor: HUMAN_ACTOR });
    expect(result.project.variants[h.variant.id]).toMatchObject({ status: 'discarded', updatedBy: HUMAN_ACTOR.id, createdAt: h.variant.createdAt, createdBy: h.variant.createdBy, snapshotAssetId: h.assetId, baseCheckpointId: h.checkpointId, projectRevision: h.variant.projectRevision });
    expect(result.project.assets).toEqual(h.project.assets); expect(result.project.checkpoints).toEqual(h.project.checkpoints);
    const undo = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo guarded discard', 'undo');
    expect(semanticProject(undo)).toEqual(semanticProject(h.project));
  });

  it('attributes a stale guard conflict to its operation and leaves earlier operations uncommitted', () => {
    const h = fixture(); const before = structuredClone(h.project);
    const tx = transaction(h.project.id, [{ kind: 'lyrics.set', lyrics: 'Must not commit' }, h.update({ expectedStatus: 'merged' })]);
    let failure: unknown;
    try { applyProjectTransaction(h.project, tx, { authenticatedActor: HUMAN_ACTOR }); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(TransactionConflictError);
    expect((failure as TransactionConflictError).conflict).toMatchObject({ operationIndex: 1, entityId: h.variant.id, expectedRevision: h.variant.revision, actualRevision: h.variant.revision, retryable: true });
    expect(h.project).toEqual(before);
  });

  it('preserves all nine legacy status transitions when both guards are omitted', () => {
    const h = fixture();
    for (const status of ['active', 'merged', 'discarded'] as const) {
      for (const next of ['active', 'merged', 'discarded'] as const) {
        const project = structuredClone(h.project); project.variants[h.variant.id].status = status;
        const operation: ProjectOperation = { kind: 'variant.update', variantId: h.variant.id, expectedRevision: h.variant.revision, changes: { status: next } };
        const result = applyProjectTransaction(project, validateTransaction(transaction(project.id, [operation])), { authenticatedActor: HUMAN_ACTOR });
        expect(result.project.variants[h.variant.id].status).toBe(next);
      }
    }
  });

  it('rejects malformed or unknown optional guard fields at the canonical schema boundary', () => {
    const h = fixture();
    for (const invalid of [{ expectedCreatedAt: '' }, { expectedCreatedAt: 42 }, { expectedStatus: '' }, { expectedStatus: 'archived' }, { expectedVariantStatus: 'active' }]) {
      expect(() => validateTransaction(transaction(h.project.id, [{ ...h.update(), ...invalid } as ProjectOperation]))).toThrow();
    }
  });
});
