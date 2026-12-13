import { describe, expect, it } from 'vitest';
import {
  applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso,
  TransactionConflictError, validateTransaction, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Variant,
} from '@aimuse/core';
import { OPERATION_SCHEMAS, PUBLIC_OPERATION_KINDS } from '../../src/main/composition-help';

function transaction(projectId: string, operations: ProjectOperation[]): ProjectTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Remove one inactive variant, retain sources', createdAt: nowIso(), checkpointPolicy: 'none', operations };
}

function fixture(status: Variant['status'] = 'discarded', snapshotMode: 'none' | 'base' | 'separate' = 'separate') {
  const initial = createProject('song', 'Main remains intact');
  const snapshot = (name: string) => ({ ...entityBase('asset', HUMAN_ACTOR), kind: 'checkpoint' as const, name, mimeType: 'application/json', sha256: 'd'.repeat(64), byteLength: 64, storage: 'embedded' as const, source: 'system' as const });
  const base = snapshot('Retained base'); const current = snapshot('Retained proposal'); const other = snapshot('Other retained source');
  const checkpoint = { ...entityBase('checkpoint', HUMAN_ACTOR), name: 'Base checkpoint', snapshotAssetId: base.id, automatic: false, projectRevision: initial.revision };
  const otherCheckpoint = { ...entityBase('checkpoint', HUMAN_ACTOR), name: 'Other checkpoint', snapshotAssetId: other.id, automatic: false, projectRevision: initial.revision };
  const variant: Variant = { ...entityBase('variant', HUMAN_ACTOR), name: 'Closed <script> &🙂 variant', baseCheckpointId: checkpoint.id, ...(snapshotMode === 'none' ? {} : { snapshotAssetId: snapshotMode === 'base' ? base.id : current.id }), status, projectRevision: initial.revision };
  const peer: Variant = { ...entityBase('variant', HUMAN_ACTOR), name: 'Same base, independent active peer', baseCheckpointId: checkpoint.id, snapshotAssetId: current.id, status: 'active', projectRevision: initial.revision };
  const project = applyProjectTransaction(initial, transaction(initial.id, [
    { kind: 'asset.add', asset: base }, { kind: 'asset.add', asset: current }, { kind: 'asset.add', asset: other },
    { kind: 'checkpoint.register', checkpoint }, { kind: 'checkpoint.register', checkpoint: otherCheckpoint },
    { kind: 'variant.register', variant }, { kind: 'variant.register', variant: peer },
  ]), { authenticatedActor: HUMAN_ACTOR }).project;
  const target = project.variants[variant.id];
  function remove(extra: Record<string, unknown> = {}): ProjectOperation {
    return { kind: 'variant.delete', variantId: target.id, expectedRevision: target.revision, expectedCreatedAt: target.createdAt, expectedStatus: target.status, retention: 'preserve-snapshots', ...extra } as unknown as ProjectOperation;
  }
  return { project, target, peerId: peer.id, baseId: base.id, currentId: current.id, checkpointId: checkpoint.id, remove };
}

function semanticProject(project: AIMuseProject): unknown {
  return JSON.parse(JSON.stringify(project, (key, value) => ['activity', 'dirty', 'revision', 'updatedAt', 'updatedBy'].includes(key) ? undefined : value));
}
function rejected(project: AIMuseProject, operations: ProjectOperation[], message: RegExp | string) {
  const before = structuredClone(project);
  expect(() => applyProjectTransaction(project, transaction(project.id, operations), { authenticatedActor: HUMAN_ACTOR })).toThrow(message);
  expect(project).toEqual(before);
}
function assertOnlyTargetRemoved(before: AIMuseProject, after: AIMuseProject, id: string) {
  const expected = structuredClone(before); delete expected.variants[id];
  expect(semanticProject(after)).toEqual(semanticProject(expected));
  expect(after.assets).toEqual(before.assets); expect(after.checkpoints).toEqual(before.checkpoints);
  expect(after.variants).toEqual(expected.variants);
}

describe('inactive variant removal with retained sources', () => {
  it('admits strict observed inactive removal at the canonical wire boundary [540 baseline]', () => {
    const h = fixture();
    expect(validateTransaction(transaction(h.project.id, [h.remove()])).operations).toEqual([h.remove()]);
  });
  it('removes exactly one inactive descriptor with complete retained Main and sources [540 baseline]', () => {
    const h = fixture(); const before = structuredClone(h.project);
    const result = applyProjectTransaction(h.project, transaction(h.project.id, [h.remove()]), { authenticatedActor: HUMAN_ACTOR });
    expect(result.project.variants[h.target.id]).toBeUndefined();
    assertOnlyTargetRemoved(before, result.project, h.target.id); expect(h.project).toEqual(before);
  });

  for (const status of ['merged', 'discarded'] as const) for (const mode of ['none', 'base', 'separate'] as const) {
    it(`removes one ${status} variant with ${mode} snapshot linkage and keeps all peer/source records`, () => {
      const h = fixture(status, mode); const before = structuredClone(h.project);
      const result = applyProjectTransaction(h.project, validateTransaction(transaction(h.project.id, [h.remove()])), { authenticatedActor: HUMAN_ACTOR });
      assertOnlyTargetRemoved(before, result.project, h.target.id);
      expect(result.project.revision).toBe(before.revision + 1); expect(result.transaction.actor).toEqual(HUMAN_ACTOR);
      expect(result.project.activity.at(-1)).toMatchObject({ actor: HUMAN_ACTOR, status: 'committed', transactionId: result.transaction.id });
      expect(result.project.variants[h.peerId]).toEqual(before.variants[h.peerId]); expect(h.project).toEqual(before);
    });
    it(`undoes and redoes ${status} removal with ${mode} linkage without restoring or deleting media`, () => {
      const h = fixture(status, mode); const result = applyProjectTransaction(h.project, transaction(h.project.id, [h.remove()]), { authenticatedActor: HUMAN_ACTOR });
      const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo inactive variant removal', 'undo');
      expect(semanticProject(undone)).toEqual(semanticProject(h.project));
      expect(undone.variants[h.target.id]).toMatchObject({ id: h.target.id, name: h.target.name, createdAt: h.target.createdAt, createdBy: h.target.createdBy, status, baseCheckpointId: h.target.baseCheckpointId, projectRevision: h.target.projectRevision });
      expect(undone.assets).toEqual(h.project.assets); expect(undone.checkpoints).toEqual(h.project.checkpoints);
      const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo inactive variant removal', 'redo');
      assertOnlyTargetRemoved(h.project, redone, h.target.id);
    });
  }

  it('keeps maximum literal recorded names in the reversible removed original', () => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.target.id].name = '🙂'.repeat(250);
    const result = applyProjectTransaction(project, transaction(project.id, [h.remove()]), { authenticatedActor: HUMAN_ACTOR });
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo literal variant removal', 'undo');
    expect(undone.variants[h.target.id].name).toBe(project.variants[h.target.id].name); assertOnlyTargetRemoved(project, result.project, h.target.id);
  });
  it('normalizes authenticated attribution while retaining the removed creation record for Undo', () => {
    const h = fixture(); const spoofed = { ...transaction(h.project.id, [h.remove()]), actor: { id: 'spoof-agent', kind: 'agent' as const, name: 'Spoof', color: '#000' } };
    const result = applyProjectTransaction(h.project, spoofed, { authenticatedActor: HUMAN_ACTOR });
    expect(result.transaction.actor).toEqual(HUMAN_ACTOR); expect(result.project.activity.at(-1)!.actor).toEqual(HUMAN_ACTOR);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo attributed removal', 'undo');
    expect(undone.variants[h.target.id].createdBy).toBe(h.target.createdBy);
  });

  for (const key of ['variantId', 'expectedRevision', 'expectedCreatedAt', 'expectedStatus', 'retention'] as const) {
    it(`requires ${key} in both validated and direct reducer removal`, () => {
      const h = fixture(); const op = h.remove() as unknown as Record<string, unknown>; delete op[key];
      expect(() => validateTransaction(transaction(h.project.id, [op as unknown as ProjectOperation]))).toThrow();
      rejected(h.project, [op as unknown as ProjectOperation], 'Variant removal requires observed revision, creation identity, inactive status and snapshot retention.');
    });
  }
  for (const [label, extra] of [
    ['negative revision', { expectedRevision: -1 }], ['fractional revision', { expectedRevision: 0.5 }], ['NaN revision', { expectedRevision: Number.NaN }],
    ['invalid creation', { expectedCreatedAt: 'not-a-timestamp' }], ['active expected status', { expectedStatus: 'active' }],
    ['unknown expected status', { expectedStatus: 'archived' }], ['cleanup retention', { retention: 'delete-snapshots' }],
  ] as const) {
    it(`rejects malformed ${label} without mutation`, () => {
      const h = fixture(); expect(() => validateTransaction(transaction(h.project.id, [h.remove(extra)]))).toThrow();
      rejected(h.project, [h.remove(extra)], 'Variant removal requires observed revision, creation identity, inactive status and snapshot retention.');
    });
  }
  for (const extra of [{ actor: HUMAN_ACTOR }, { deleteAssets: true }, { changes: { status: 'active' } }, { expectedProjectRevision: 0 }]) {
    it(`refuses unrecognized removal authority fields ${Object.keys(extra).join(',')}`, () => {
      const h = fixture(); expect(() => validateTransaction(transaction(h.project.id, [h.remove(extra)]))).toThrow(); expect(h.project.variants[h.target.id]).toEqual(h.target);
    });
  }
  it('refuses an active target even when callers supply a valid inactive expected status', () => {
    const h = fixture('active'); rejected(h.project, [h.remove({ expectedStatus: 'discarded' })], 'Only merged or discarded variants can be removed.');
  });
  it('refuses a missing own target without recreating it', () => {
    const h = fixture(); const project = structuredClone(h.project); delete project.variants[h.target.id]; rejected(project, [h.remove()], 'Variant does not exist.');
  });
  it('refuses inherited map properties as removal targets', () => {
    const h = fixture(); rejected(h.project, [h.remove({ variantId: 'constructor' })], 'Variant does not exist.');
  });
  it('refuses a stored target whose record ID differs from its own map key', () => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.target.id].id = h.peerId;
    rejected(project, [h.remove()], 'Variant removal target identity is invalid.');
  });
  it('attributes a stale revision conflict to the selected original without effects', () => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.target.id].revision += 1; let failure: unknown;
    try { applyProjectTransaction(project, transaction(project.id, [h.remove()]), { authenticatedActor: HUMAN_ACTOR }); } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(TransactionConflictError);
    expect((failure as TransactionConflictError).conflict).toMatchObject({ operationIndex: 0, entityId: h.target.id, expectedRevision: h.target.revision, actualRevision: h.target.revision + 1, retryable: true });
    rejected(project, [h.remove()], /changed from revision/);
  });
  it('refuses a replaced creation identity under the same inactive ID and revision', () => {
    const h = fixture(); const project = structuredClone(h.project); project.variants[h.target.id].createdAt = new Date(Date.parse(h.target.createdAt) + 1).toISOString();
    rejected(project, [h.remove()], 'Variant creation identity changed. Observe current state and retry.');
  });
  it('refuses a changed inactive status under the same revision', () => {
    const h = fixture('discarded'); const project = structuredClone(h.project); project.variants[h.target.id].status = 'merged';
    rejected(project, [h.remove()], 'Variant status changed. Observe current state and retry.');
  });
  for (const missing of ['checkpoint', 'base-asset', 'current-asset'] as const) {
    it(`refuses removal when retained ${missing} is already unavailable`, () => {
      const h = fixture(); const project = structuredClone(h.project);
      if (missing === 'checkpoint') delete project.checkpoints[h.checkpointId];
      else delete project.assets[missing === 'base-asset' ? h.baseId : h.currentId];
      rejected(project, [h.remove()], 'Variant retained snapshots are unavailable.');
    });
  }
  for (const ordering of ['prefix-edit', 'suffix-edit', 'source-cleanup', 'two-removals'] as const) {
    it(`refuses compound ${ordering} transactions and leaves the complete input intact`, () => {
      const h = fixture(); const edit: ProjectOperation = { kind: 'lyrics.set', lyrics: 'Must not commit' };
      const operations = ordering === 'prefix-edit' ? [edit, h.remove()] : ordering === 'suffix-edit' ? [h.remove(), edit] : ordering === 'source-cleanup' ? [h.remove(), { kind: 'asset.delete' as const, assetId: h.currentId }] : [h.remove(), h.remove()];
      rejected(h.project, operations, 'Variant removal must be a standalone transaction.');
    });
  }
  it('keeps inactive removal internal and absent from public operation help', () => {
    const h = fixture(); expect(validateTransaction(transaction(h.project.id, [h.remove()])).operations[0].kind).toBe('variant.delete');
    expect(PUBLIC_OPERATION_KINDS).not.toContain('variant.delete'); expect(OPERATION_SCHEMAS).not.toHaveProperty('variant.delete');
    expect(PUBLIC_OPERATION_KINDS).toContain('lyrics.set'); expect(OPERATION_SCHEMAS).toHaveProperty('lyrics.set');
  });
});
