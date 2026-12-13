import { comparisonCore } from '../fixtures/comparison-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type Actor, type AIMuseProject, type Device, type DeviceParameter, type MidiClip, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

const keys = ['revision', 'updatedAt', 'updatedBy'] as const;
const mapKeys = ['id', 'createdAt', 'createdBy', ...keys, 'ordinary'] as const;
const deviceModes = ['branch-only', 'main-only', 'converged', 'different', 'disjoint'] as const;
const noteModes = ['branch-only', 'main-only', 'converged', 'different'] as const;
const AGENT: Actor = { id: 'map-key-agent', kind: 'agent', name: 'Map key fixture', color: '#22d3ee' };
const OTHER_HUMAN: Actor = { id: 'map-key-human', kind: 'human', name: 'Metadata fixture', color: '#22d3ee' };

describe('content comparison retains admitted map keys that match metadata field names', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService;
  let projectId: string; let midiTrackId: string; let audioTrackId: string; let deviceId: string; let clipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_METADATA_MAP_KEYS_EVIDENCE_DIR;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-06T00:00:00.000Z'));
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-metadata-keys-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!; midiTrackId = projects.getProject(projectId)!.trackOrder[0];
    const track = createTrack('audio', 'Parameter track', '#22d3ee', HUMAN_ACTOR);
    track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(t => t.kind === 'master')!.id;
    audioTrackId = track.id; await apply([{ kind: 'track.add', track }]);
    const device: Device = { ...entityBase('device', HUMAN_ACTOR), trackId: audioTrackId, name: 'Literal keys', format: 'builtin', builtinKind: 'utility', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(mapKeys.map(key => [key, parameter(key)])) };
    deviceId = device.id; await addDevice(device);
    const notes = keys.map(id => ({ ...entityBase('note', HUMAN_ACTOR), id, startTick: 0, durationTicks: 240, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 }));
    const clip: MidiClip = { ...entityBase('clip', HUMAN_ACTOR), kind: 'midi', trackId: midiTrackId, name: 'Literal note IDs', color: '#22d3ee', startTick: 1920, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: [...keys], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    clipId = clip.id; await apply([{ kind: 'clip.add', clip }]);
  });
  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled(); for (const lock of projects.snapshot().locks) projects.releaseLock(lock.id);
    await audio.stop(); vi.restoreAllMocks(); vi.useRealTimers(); if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });
  function parameter(id: string): DeviceParameter { return { id, name: id, value: 0, defaultValue: 0, min: -48, max: 24, automatable: true }; }
  async function subject(variantId?: string): Promise<AIMuseProject> {
    if (!variantId) return projects.getProject(projectId)!;
    const p = await projects.getBranch(variantId); if (!p) throw new Error('Expected owned branch.'); return p;
  }
  function transaction(operations: ProjectOperation[], actor = HUMAN_ACTOR): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor, label: 'Literal map key fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  async function apply(operations: ProjectOperation[], variantId?: string, actor = HUMAN_ACTOR) {
    const tx = transaction(operations, actor); expect(await (variantId ? projects.applyBranch(variantId, tx, actor) : projects.apply(tx, actor))).toMatchObject({ status: 'committed' });
  }
  async function addDevice(device: Device, variantId?: string) { const p = await subject(variantId); await apply([{ kind: 'device.add', device, expectedDestinationOrder: [...p.tracks[audioTrackId].deviceIds] }], variantId); }
  async function replaceParameters(parameters: Record<string, DeviceParameter>, variantId?: string) {
    const p = await subject(variantId); const device = { ...p.devices[deviceId], parameters };
    await apply([{ kind: 'device.delete', deviceId, expectedRevision: p.devices[deviceId].revision }], variantId); await addDevice(device, variantId);
  }
  async function setParameter(parameterId: string, value: number, variantId?: string, actor = HUMAN_ACTOR) {
    const p = await subject(variantId); await apply([{ kind: 'device.parameter.set', deviceId, parameterId, value, expectedRevision: p.devices[deviceId].revision }], variantId, actor);
  }
  async function setPitch(noteId: string, pitch: number, variantId?: string, actor = HUMAN_ACTOR) {
    const p = await subject(variantId); await apply([{ kind: 'midi.note.update', clipId, noteId, changes: { pitch }, expectedRevision: p.clips[clipId].revision }], variantId, actor);
  }
  function note(p: AIMuseProject, id: string) { const c = p.clips[clipId]; if (c.kind !== 'midi') throw new Error('Expected MIDI.'); return c.notes[id]; }
  async function snapshots() {
    const result: Record<string, string> = {};
    for (const asset of Object.values(projects.getProject(projectId)!.assets)) if (asset.kind === 'checkpoint') result[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex');
    return result;
  }
  async function readOnly(variantId: string): Promise<HumanVariantComparison> {
    const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const bytes = await snapshots(); const core = await projects.compareBranch(variantId);
    const prepare = vi.spyOn(audio, 'prepareProject').mockClear(); const append = vi.spyOn(journal, 'appendTransaction').mockClear();
    const p = projects.getProject(projectId)!; const v = p.variants[variantId];
    const result = await projects.manageHumanVariants({ action: 'compare', expectedProject: { projectId, createdAt: p.createdAt, revision: p.revision }, expectedVariant: { variantId, createdAt: v.createdAt, revision: v.revision, status: 'active', baseCheckpointId: v.baseCheckpointId, snapshotAssetId: v.snapshotAssetId, projectRevision: v.projectRevision } });
    expect(result.kind).toBe('comparison'); if (result.kind !== 'comparison') throw new Error('Expected human comparison.');
    const h = result.comparison;
    const { textChanges: _text } = h;
    expect(comparisonCore(h)).toEqual(core); expect(_text).toEqual({});
    expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await snapshots()).toEqual(bytes);
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return h;
  }
  async function history(variantId: string, before: AIMuseProject, expectedValue: () => number, value: number) {
    expect(expectedValue()).toBe(value); expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    const undone = projects.getProject(projectId)!; expect(undone.devices).toEqual(before.devices); expect(undone.clips).toEqual(before.clips); expect(undone.variants[variantId].status).toBe('active');
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(expectedValue()).toBe(value);
  }
  it.each(keys.flatMap(key => deviceModes.map(mode => [key, mode] as const)))('compares and merges parameter %s %s without discarding literal keys', async (key, mode) => {
    const { variantId } = await projects.createBranch(projectId, 'Parameter content');
    if (mode !== 'main-only') await setParameter(key, -6, variantId);
    if (mode !== 'branch-only') await setParameter(mode === 'disjoint' ? 'ordinary' : key, mode === 'different' ? -12 : -6);
    const h = await readOnly(variantId); const before = structuredClone(projects.getProject(projectId)!); const bytes = await snapshots(); const conflict = mode === 'different' || mode === 'disjoint';
    const result = await projects.mergeBranch(variantId, HUMAN_ACTOR, h.comparisonCapture);
    if (conflict) { expect(result).toMatchObject({ status: 'conflict', conflicts: expect.arrayContaining([`devices.${deviceId}`]) }); expect(projects.getProject(projectId)).toEqual(before); expect(await snapshots()).toEqual(bytes); }
    else { expect(result).toMatchObject({ status: 'committed' }); await history(variantId, before, () => projects.getProject(projectId)!.devices[deviceId].parameters[key].value, -6); }
    const row = h.deviceChanges?.find(row => row.deviceId === deviceId);
    expect(row).toMatchObject({ branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict });
    expect(h.changes.devices.changed).toBe(mode === 'main-only' ? 0 : 1); expect(h.conflicts.includes(`devices.${deviceId}`)).toBe(conflict);
    const captured = row!.parameters!.rows.find(row => row.parameterId === key)!;
    expect(captured.parameterId).toBe(key); expect(captured.values.base).toEqual(parameter(key));
    expect(captured.values.main).toEqual({ ...parameter(key), value: mode === 'branch-only' || mode === 'disjoint' ? 0 : mode === 'different' ? -12 : -6 });
    expect(captured.values.variant).toEqual({ ...parameter(key), value: mode === 'main-only' ? 0 : -6 });
  });
  it.each(keys.flatMap(key => noteModes.map(mode => [key, mode] as const)))('compares and merges nested note %s %s without discarding literal IDs', async (key, mode) => {
    const { variantId } = await projects.createBranch(projectId, 'Note content');
    if (mode !== 'main-only') await setPitch(key, 64, variantId); if (mode !== 'branch-only') await setPitch(key, mode === 'different' ? 67 : 64);
    const h = await readOnly(variantId); const before = structuredClone(projects.getProject(projectId)!); const bytes = await snapshots(); const conflict = mode === 'different';
    const result = await projects.mergeBranch(variantId, HUMAN_ACTOR, h.comparisonCapture);
    if (conflict) { expect(result).toMatchObject({ status: 'conflict', conflicts: expect.arrayContaining([`clips.${clipId}`]) }); expect(projects.getProject(projectId)).toEqual(before); expect(await snapshots()).toEqual(bytes); }
    else { expect(result).toMatchObject({ status: 'committed' }); await history(variantId, before, () => note(projects.getProject(projectId)!, key).pitch, 64); }
    const row = h.clipChanges?.find(row => row.clipId === clipId);
    expect(row).toMatchObject({ branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict });
    expect(h.changes.clips.changed).toBe(mode === 'main-only' ? 0 : 1); expect(h.conflicts.includes(`clips.${clipId}`)).toBe(conflict);
    expect(row!.midiNotes!.notes.find(row => row.noteId === key)?.values).toMatchObject({ base: { pitch: 60 }, main: { pitch: mode === 'branch-only' ? 60 : mode === 'different' ? 67 : 64 }, variant: { pitch: mode === 'main-only' ? 60 : 64 } });
  });
  it.each(keys.flatMap(key => ['parameter', 'note'].map(subject => [key, subject] as const)))('ignores actual entity update metadata while retaining %s %s', async (key, kind) => {
    const { variantId } = await projects.createBranch(projectId, 'Metadata'); const original = await subject(variantId);
    vi.setSystemTime(new Date('2026-10-06T00:00:01.000Z'));
    if (kind === 'parameter') await setParameter(key, 0, variantId, OTHER_HUMAN); else await setPitch(key, 60, variantId, OTHER_HUMAN);
    const after = await subject(variantId); const entityBefore = kind === 'parameter' ? original.devices[deviceId] : note(original, key); const entityAfter = kind === 'parameter' ? after.devices[deviceId] : note(after, key);
    expect(entityAfter.revision).toBeGreaterThan(entityBefore.revision); expect(entityAfter.updatedAt).not.toBe(entityBefore.updatedAt); expect(entityAfter.updatedBy).toBe(OTHER_HUMAN.id);
    const h = await readOnly(variantId); expect(h.deviceChanges).toBeUndefined(); expect(h.clipChanges).toBeUndefined(); expect(h.changes.devices.changed).toBe(0); expect(h.changes.clips.changed).toBe(0); expect(h.conflicts).toEqual([]);
  });
  it.each(keys.flatMap(key => ['added', 'removed'].map(change => [key, change] as const)))('retains parameter %s %s with explicit absence', async (key, change) => {
    if (change === 'added') { const parameters = { ...projects.getProject(projectId)!.devices[deviceId].parameters }; delete parameters[key]; await replaceParameters(parameters); }
    const { variantId } = await projects.createBranch(projectId, 'Parameter presence'); const parameters = { ...(await subject(variantId)).devices[deviceId].parameters };
    if (change === 'added') parameters[key] = parameter(key); else delete parameters[key]; await replaceParameters(parameters, variantId);
    const h = await readOnly(variantId); const row = h.deviceChanges?.find(row => row.deviceId === deviceId);
    expect(row).toMatchObject({ branchChange: 'changed', mainChange: 'unchanged', conflict: false });
    expect(row!.parameters!.rows.find(row => row.parameterId === key)?.values).toEqual({ base: change === 'added' ? null : parameter(key), main: change === 'added' ? null : parameter(key), variant: change === 'added' ? parameter(key) : null });
  });
  it.each(keys.flatMap(key => ['entity', 'parameter'].map(lock => [key, lock] as const)))('protects human %s parameter content under %s lock', async (key, lock) => {
    const { variantId } = await projects.createBranch(projectId, 'Protected parameter'); await setParameter(key, -6, variantId); const h = await readOnly(variantId);
    expect(projects.acquireLock(lock === 'entity' ? { projectId, entityIds: [deviceId] } : { projectId, parameter: { deviceId, parameterId: key } }).acquired).toBe(true);
    const before = structuredClone(projects.getProject(projectId)); const bytes = await snapshots();
    expect(await projects.mergeBranch(variantId, AGENT, h.comparisonCapture)).toMatchObject({ status: 'locked' }); expect(projects.getProject(projectId)).toEqual(before); expect(await snapshots()).toEqual(bytes);
  });
  it.each(keys.flatMap(key => ['entity', 'range'].map(lock => [key, lock] as const)))('protects human nested note %s content under %s lock', async (key, lock) => {
    const { variantId } = await projects.createBranch(projectId, 'Protected note'); await setPitch(key, 64, variantId); const h = await readOnly(variantId);
    expect(projects.acquireLock(lock === 'entity' ? { projectId, entityIds: [clipId] } : { projectId, range: { trackId: midiTrackId, startTick: 1920, endTick: 2880 } }).acquired).toBe(true);
    const before = structuredClone(projects.getProject(projectId)); const bytes = await snapshots();
    expect(await projects.mergeBranch(variantId, AGENT, h.comparisonCapture)).toMatchObject({ status: 'locked' }); expect(projects.getProject(projectId)).toEqual(before); expect(await snapshots()).toEqual(bytes);
  });
  it('retains the full raw comparison capture after a metadata-only current mutation', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Stale'); await setParameter('revision', -6, variantId); const h = await readOnly(variantId);
    vi.setSystemTime(new Date('2026-10-06T00:00:01.000Z')); await setParameter('revision', 0);
    const before = structuredClone(projects.getProject(projectId)); const bytes = await snapshots();
    expect(await projects.mergeBranch(variantId, HUMAN_ACTOR, h.comparisonCapture)).toMatchObject({ status: 'conflict', message: expect.stringContaining('stale') }); expect(projects.getProject(projectId)).toEqual(before); expect(await snapshots()).toEqual(bytes);
  });
});
