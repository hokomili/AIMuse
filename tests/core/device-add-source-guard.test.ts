import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HUMAN_ACTOR, applyProjectTransaction, validateTransaction, validateProjectIntegrity, type DeviceSourceReference, type ProjectOperation, createProject } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

const run = process.env.AIMUSE_EFFECT_COPY_RUN_ROOT;
if (!run) throw new Error('Explicit owned effect-copy run root required.');
const root: string = run, files: { path: string; bytes: number; sha256: string }[] = [];
let details: Record<string, unknown> = {};
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
beforeAll(async () => { await mkdir(join(root, 'guard-profiles')); });
beforeEach(() => { details = {}; });
afterEach(async ({ task }) => {
  const path = join(root, 'guard-profiles', sha(task.name).slice(0, 24) + '.json'), bytes = Buffer.from(JSON.stringify({ name: task.name, ...details, qualification: 'Actual strict parsing/pure Core reduction; no Main/native/file/media action except this declared observer.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
});
afterAll(async () => { await writeFile(join(root, 'device-source-guard-subjects.json'), JSON.stringify({ files, qualification: 'Only explicitly named pure Core observer outputs; no old suite or native campaign.' }, null, 2) + '\n', { flag: 'wx' }); });

function fixture() {
  const initial = createProject('song'), trackId = initial.trackOrder[0], otherTrackId = initial.trackOrder[1];
  const source = makeBuiltinDevice(trackId, 'utility'), peer = makeBuiltinDevice(trackId, 'eq'), other = makeBuiltinDevice(otherTrackId, 'delay');
  const project = applyProjectTransaction(initial, transaction(initial, 'Seed current chains', [source, peer, other].map(device => ({ kind: 'device.add', device })))).project;
  const reference: DeviceSourceReference = { deviceId: source.id, revision: project.devices[source.id].revision, createdAt: project.devices[source.id].createdAt };
  const operation: Extract<ProjectOperation, { kind: 'device.add' }> = { kind: 'device.add', device: makeBuiltinDevice(trackId, 'reverb'), index: 1, expectedDestinationOrder: [...project.tracks[trackId].deviceIds], expectedSourceDevice: reference };
  return { project, source: project.devices[source.id], peer: project.devices[peer.id], other: project.devices[other.id], trackId, otherTrackId, reference, operation };
}
const invalid: [string, (reference: DeviceSourceReference) => unknown][] = [
  ['null', () => null], ['array', () => []], ['empty', () => ({})],
  ['blank ID', r => ({ ...r, deviceId: '' })], ['long ID', r => ({ ...r, deviceId: 'x'.repeat(241) })],
  ['missing revision', r => ({ deviceId: r.deviceId, createdAt: r.createdAt })],
  ['negative revision', r => ({ ...r, revision: -1 })], ['fraction revision', r => ({ ...r, revision: 0.5 })],
  ['unsafe revision', r => ({ ...r, revision: Number.MAX_SAFE_INTEGER + 1 })], ['NaN revision', r => ({ ...r, revision: NaN })],
  ['infinite revision', r => ({ ...r, revision: Infinity })], ['text revision', r => ({ ...r, revision: '0' })],
  ['missing creation', r => ({ deviceId: r.deviceId, revision: r.revision })],
  ['invalid creation', r => ({ ...r, createdAt: 'not a UTC date' })], ['offset creation', r => ({ ...r, createdAt: '2026-10-21T00:00:00+08:00' })],
  ['unknown field', r => ({ ...r, extra: 'inert' })],
];
describe('optional device-add source read precondition', () => {
  it('parses the current reference and inserts without changing any source bytes, revision or patch', () => {
    const h = fixture(), before = structuredClone(h.project), tx = validateTransaction(transaction(h.project, 'Guarded addition', [h.operation]));
    expect(tx.operations[0]).toEqual(h.operation);
    const result = applyProjectTransaction(h.project, tx, { authenticatedActor: HUMAN_ACTOR });
    expect(result.project.devices[h.source.id]).toEqual(before.devices[h.source.id]); expect(h.project).toEqual(before);
    expect(result.patches.some(p => p.path[0] === 'devices' && p.path[1] === h.source.id)).toBe(false);
    expect(result.project.tracks[h.trackId].deviceIds).toEqual([h.source.id, h.operation.device.id, h.peer.id]);
    expect(result.project.devices[h.operation.device.id]).toMatchObject({ revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    expect(result.project.tracks[h.trackId].revision).toBe(before.tracks[h.trackId].revision); validateProjectIntegrity(result.project);
    details = { sourceBefore: sha(before.devices[h.source.id]), sourceAfter: sha(result.project.devices[h.source.id]), sourcePatches: 0, chain: result.project.tracks[h.trackId].deviceIds, normalizedOperation: result.transaction.operations[0] };
  });
  it.each(invalid)('rejects %s in both strict parsing and direct Core reduction atomically', (_name, make) => {
    const h = fixture(), operation = { ...h.operation, expectedSourceDevice: make(h.reference) } as ProjectOperation, tx = transaction(h.project, 'Invalid source read', [{ kind: 'project.rename', name: 'Must roll back' }, operation]), before = structuredClone(h.project);
    expect(() => validateTransaction(tx)).toThrow(); expect(() => applyProjectTransaction(h.project, tx)).toThrow(/Invalid source device reference guard/); expect(h.project).toEqual(before); expect(h.project.devices[h.operation.device.id]).toBeUndefined();
    details = { inputUnchanged: sha(h.project) === sha(before), additionAbsent: true };
  });
  it('rejects a changed source parameter after capture and rolls back an earlier operation', () => {
    const h = fixture(), current = applyProjectTransaction(h.project, transaction(h.project, 'Peer source edit', [{ kind: 'device.parameter.set', deviceId: h.source.id, parameterId: 'gain', value: -3, expectedRevision: h.source.revision }])).project, before = structuredClone(current);
    expect(() => applyProjectTransaction(current, validateTransaction(transaction(current, 'Stale derived settings', [{ kind: 'project.rename', name: 'Rollback rename' }, h.operation])))).toThrow(/Source device changed/);
    expect(current).toEqual(before); details = { beforeSha: sha(before), afterSha: sha(current), sourceRevision: current.devices[h.source.id].revision };
  });
  it('rejects a changed valid creation identity even at the same revision', () => {
    const h = fixture(), current = structuredClone(h.project); current.devices[h.source.id].createdAt = '2000-01-01T00:00:00.000Z'; validateProjectIntegrity(current); const before = structuredClone(current);
    expect(() => applyProjectTransaction(current, transaction(current, 'Recreated source', [h.operation]))).toThrow(/Source device creation identity changed/); expect(current).toEqual(before);
  });
  it('requires an existing source even though the new device target is valid', () => {
    const h = fixture(), op = { ...h.operation, expectedSourceDevice: { ...h.reference, deviceId: 'device_missing_copy_source' } }, before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, validateTransaction(transaction(h.project, 'Missing source', [op])))).toThrow(/Source device does not exist/); expect(h.project).toEqual(before);
  });
  it('refuses a current source from a different destination owner', () => {
    const h = fixture(), op = { ...h.operation, device: { ...h.operation.device, trackId: h.otherTrackId }, expectedDestinationOrder: [...h.project.tracks[h.otherTrackId].deviceIds] }, before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, validateTransaction(transaction(h.project, 'Foreign source', [op])))).toThrow(/Source device must belong/); expect(h.project).toEqual(before);
  });
  it('refuses a controlled missing membership before insertion rather than repairing the source chain', () => {
    const h = fixture(), current = structuredClone(h.project); current.tracks[h.trackId].deviceIds = [h.peer.id]; const before = structuredClone(current), op = { ...h.operation, expectedDestinationOrder: [...current.tracks[h.trackId].deviceIds] };
    expect(() => applyProjectTransaction(current, transaction(current, 'Unlisted source', [op]))).toThrow(/Source device must belong/); expect(current).toEqual(before);
    details = { qualification: 'Controlled invalid membership, not a valid persisted project or automatic repair test.', projectUnchanged: true };
  });
  it('keeps source freshness independent from the existing captured chain-order guard', () => {
    const h = fixture(), current = applyProjectTransaction(h.project, transaction(h.project, 'Peer order edit', [{ kind: 'device.move', deviceId: h.peer.id, trackId: h.trackId, index: 0, expectedRevision: h.peer.revision }])).project, before = structuredClone(current);
    expect(current.devices[h.source.id]).toEqual(h.source);
    expect(() => applyProjectTransaction(current, transaction(current, 'Stale chain', [h.operation]))).toThrow(/Device destination order changed/); expect(current).toEqual(before);
    const fresh = { ...h.operation, expectedDestinationOrder: [...current.tracks[h.trackId].deviceIds] }, result = applyProjectTransaction(current, validateTransaction(transaction(current, 'Deliberate fresh chain', [fresh])));
    expect(result.project.devices[h.source.id]).toEqual(h.source); validateProjectIntegrity(result.project);
  });
  it('allows an independent other-track edit without a project-wide revision precondition', () => {
    const h = fixture(), current = applyProjectTransaction(h.project, transaction(h.project, 'Independent peer', [{ kind: 'project.rename', name: 'Independent title' }, { kind: 'device.parameter.set', deviceId: h.other.id, parameterId: 'mix', value: 0.2, expectedRevision: h.other.revision }])).project;
    const result = applyProjectTransaction(current, validateTransaction(transaction(current, 'Current source copy precondition', [h.operation])));
    expect(result.project.name).toBe('Independent title'); expect(result.project.devices[h.other.id]).toEqual(current.devices[h.other.id]); expect(result.project.devices[h.source.id]).toEqual(h.source);
  });
  it('preserves omitted-guard parsing and ordinary addition after a source edit', () => {
    const h = fixture(), operation = { ...h.operation }; delete operation.expectedSourceDevice;
    const current = applyProjectTransaction(h.project, transaction(h.project, 'Ordinary source change', [{ kind: 'device.parameter.set', deviceId: h.source.id, parameterId: 'gain', value: -2 }])).project;
    const tx = validateTransaction(transaction(current, 'Legacy ordinary add', [operation])); expect(tx.operations[0]).not.toHaveProperty('expectedSourceDevice');
    const result = applyProjectTransaction(current, tx); expect(result.project.devices[operation.device.id]).toBeDefined(); expect(result.project.devices[h.source.id]).toEqual(current.devices[h.source.id]);
  });
  it('reads sequential source revisions and rolls back a same-transaction stale derivation', () => {
    const h = fixture(), before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Compound stale source', [{ kind: 'device.parameter.set', deviceId: h.source.id, parameterId: 'gain', value: -4, expectedRevision: h.source.revision }, h.operation]))).toThrow(/Source device changed/);
    expect(h.project).toEqual(before); expect(h.project.devices[h.operation.device.id]).toBeUndefined();
  });
});
