import { comparisonModes } from '../fixtures/comparison-modes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, validateTransaction, type AIMuseProject, type AutomationLane, type Device, type MidiClip, type Track, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type Field = 'clipIds' | 'deviceIds' | 'automationLaneIds' | 'childTrackIds';
type Frames = { base: string[] | null; main: string[] | null; variant: string[] | null };
type Members = Partial<Record<Field, Frames>>;
const fields = ['clipIds', 'deviceIds', 'automationLaneIds', 'childTrackIds'] as const;
const cases = comparisonModes(fields, (['branch-only', 'main-only', 'converged', 'different'] as const));

describe('human comparison captures detached ordered track member IDs', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string; let folderId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_MEMBER_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-track-members-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    const track = newTrack('instrument', 'Members'); trackId = track.id; const folder = newTrack('folder', 'Children'); folderId = folder.id;
    expect(await projects.apply(transaction([{ kind: 'track.add', track }, { kind: 'track.add', track: folder }, ...fields.flatMap(field => [addition(field), addition(field)])]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(kind: 'instrument' | 'folder', name: string): Track { const track = createTrack(kind, name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(t => t.kind === 'master')!.id; return track; }
  function target(field: Field) { return field === 'childTrackIds' ? folderId : trackId; }
  function addition(field: Field, id?: string): ProjectOperation {
    if (field === 'childTrackIds') { const track = newTrack('instrument', 'Child'); track.parentId = folderId; if (id !== undefined) track.id = id; return { kind: 'track.add', track, parentId: folderId }; }
    if (field === 'clipIds') { const clip: MidiClip = { ...entityBase('clip', HUMAN_ACTOR), ...(id === undefined ? {} : { id }), kind: 'midi', trackId, name: 'Equal clip name', color: '#22d3ee', startTick: 1920, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; return { kind: 'clip.add', clip }; }
    if (field === 'deviceIds') { const device: Device = { ...entityBase('device', HUMAN_ACTOR), ...(id === undefined ? {} : { id }), trackId, format: 'builtin', builtinKind: 'utility', name: 'Equal device name', bypassed: false, degraded: false, latencySamples: 0, parameters: { gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 24, automatable: true }, width: { id: 'width', name: 'Width', value: 1, defaultValue: 1, min: 0, max: 2, automatable: true } } }; return { kind: 'device.add', device }; }
    const lane: AutomationLane = { ...entityBase('lane', HUMAN_ACTOR), ...(id === undefined ? {} : { id }), trackId, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true, points: {}, pointOrder: [] }; return { kind: 'automation.lane.add', lane };
  }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Captured track member fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }); }
  async function subject(variantId?: string): Promise<AIMuseProject> { if (!variantId) return projects.getProject(projectId)!; const branch = await projects.getBranch(variantId); if (!branch) throw new Error('Expected retained branch.'); return branch; }
  function deletion(field: Field, id: string, p: AIMuseProject): ProjectOperation {
    if (field === 'clipIds') return { kind: 'clip.delete', clipId: id, expectedRevision: p.clips[id].revision };
    if (field === 'deviceIds') return { kind: 'device.delete', deviceId: id, expectedRevision: p.devices[id].revision };
    if (field === 'automationLaneIds') return { kind: 'automation.lane.delete', laneId: id, expectedRevision: p.automationLanes[id].revision };
    return { kind: 'track.delete', trackId: id, cascade: false, expectedRevision: p.tracks[id].revision };
  }
  async function change(field: Field, remove: boolean, variantId?: string): Promise<ProjectOperation[]> {
    const p = await subject(variantId); const track = p.tracks[target(field)]; const id = track[field][0];
    if (remove) return [deletion(field, id, p)];
    if (field === 'clipIds') return [{ kind: 'clip.move', clipId: id, trackId, startTick: p.clips[id].startTick, index: 1, expectedRevision: p.clips[id].revision }];
    if (field === 'deviceIds') return [{ kind: 'device.move', deviceId: id, trackId, index: 1, expectedRevision: p.devices[id].revision, expectedDestinationOrder: [...track.deviceIds] }];
    if (field === 'childTrackIds') return [{ kind: 'track.move', trackId: id, parentId: folderId, index: 1, expectedRevision: p.tracks[id].revision, expectedDestinationOrder: [...track.childTrackIds] }];
    return [deletion(field, id, p), { kind: 'automation.lane.add', lane: structuredClone(p.automationLanes[id]) }];
  }
  function request(variantId: string) { const project = projects.getProject(projectId)!; const variant = project.variants[variantId]; return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  async function compare(variantId: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function bytes() { const values: Record<string, string> = {}; for (const asset of Object.values(projects.getProject(projectId)!.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  async function readOnly(variantId: string) { const before = structuredClone(projects.getProject(projectId)); const snapshots = await bytes(); const core = await projects.compareBranch(variantId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId); const { textChanges: _text, orderChanges: _orders, trackChanges: _tracks, clipChanges: _clips, deviceChanges: _devices, automationChanges: _automation, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human as HumanVariantComparison & { deviceChanges?: unknown; automationChanges?: unknown }; expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(_clips === undefined || Array.isArray(_clips)).toBe(true); expect(_devices === undefined || Array.isArray(_devices)).toBe(true); expect(_automation === undefined || Array.isArray(_automation)).toBe(true); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human; }
  function row(human: HumanVariantComparison, id = trackId): { trackId: string; members?: Members } | undefined { return human.trackChanges?.find(value => value.trackId === id); }
  it.each(cases)('captures %s for %s with canonical whole-track flags', async (field, mode) => {
    const id = target(field); const original = structuredClone(projects.getProject(projectId)!.tracks[id]); const base = [...original[field]]; const a = [base[1], base[0]]; const b = [base[1]];
    const { variantId } = await projects.createBranch(projectId, 'Member order');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction(await change(field, false, variantId)), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (mode !== 'branch-only') expect(await projects.apply(transaction(await change(field, mode === 'different')), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId);
    expect(row(human, id)?.members).toEqual({ [field]: { base, main: mode === 'branch-only' ? base : mode === 'different' ? b : a, variant: mode === 'main-only' ? base : a } });
    expect(human.trackChanges?.find(value => value.trackId === id)).toMatchObject({ branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict: mode === 'different' });
    expect(human.conflicts.includes(`tracks.${id}`)).toBe(mode === 'different');
    expect(projects.getProject(projectId)!.tracks[id].revision).toBe(original.revision); expect((await subject(variantId)).tracks[id].revision).toBe(original.revision);
  });
  it.each(['branch-only', 'main-only'] as const)('retains added %s empty track member frames with absent sides', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Added'); const track = newTrack('instrument', 'Empty added'); const tx = transaction([{ kind: 'track.add', track }]); expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, tx, HUMAN_ACTOR) : projects.apply(tx, HUMAN_ACTOR))).toMatchObject({ status: 'committed' });
    expect(row(await readOnly(variantId), track.id)?.members).toEqual(Object.fromEntries(fields.map(field => [field, { base: null, main: mode === 'main-only' ? [] : null, variant: mode === 'branch-only' ? [] : null }])));
  });
  it.each(['branch-only', 'main-only'] as const)('retains removed %s empty track member frames with absent sides', async mode => {
    const track = newTrack('instrument', 'Empty removed'); expect(await projects.apply(transaction([{ kind: 'track.add', track }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const { variantId } = await projects.createBranch(projectId, 'Removed'); const tx = transaction([{ kind: 'track.delete', trackId: track.id, cascade: false }]); expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, tx, HUMAN_ACTOR) : projects.apply(tx, HUMAN_ACTOR))).toMatchObject({ status: 'committed' });
    expect(row(await readOnly(variantId), track.id)?.members).toEqual(Object.fromEntries(fields.map(field => [field, { base: [], main: mode === 'main-only' ? null : [], variant: mode === 'branch-only' ? null : [] }])));
  });
  it('omits metadata-only equal updates', async () => { const { variantId } = await projects.createBranch(projectId, 'Metadata'); const name = projects.getProject(projectId)!.tracks[trackId].name; expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { name } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).trackChanges).toBeUndefined(); });
  it.each(['name', 'gainDb'] as const)('omits equal member sequences for %s-only changes', async field => { const { variantId } = await projects.createBranch(projectId, 'Other values'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: field === 'name' ? { name: 'Other name' } : { gainDb: -8 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(row(await readOnly(variantId))).not.toHaveProperty('members'); });
  it.each(fields)('detaches all three %s arrays without changing live or snapshot subjects', async field => {
    const { variantId } = await projects.createBranch(projectId, 'Detached'); expect(await projects.applyBranch(variantId, transaction(await change(field, false, variantId)), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes();
    const members = row(await compare(variantId), target(field))!.members!; const saved = structuredClone(members); const values = members[field]!; expect(values.base).not.toBe(values.main); expect(values.base).not.toBe(values.variant); values.base!.push('external'); values.main!.reverse(); values.variant![0] = 'outside';
    expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect(row(await compare(variantId), target(field))?.members).toEqual(saved);
  });
  it.each(fields)('retains all125 %s members without truncation or invented labels', async field => {
    const base = [...projects.getProject(projectId)!.tracks[target(field)][field]]; const { variantId } = await projects.createBranch(projectId, 'Complete'); const additions = Array.from({ length: 123 }, () => addition(field)); expect(await projects.applyBranch(variantId, transaction(additions), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const variant = [...(await subject(variantId)).tracks[target(field)][field]];
    expect(variant).toHaveLength(125); expect(row(await readOnly(variantId), target(field))?.members).toEqual({ [field]: { base, main: base, variant } }); expect(variant.slice(0, 2)).toEqual(base);
  });
  it.each(fields)('preserves empty %s separately from an absent track', async field => {
    const base = [...projects.getProject(projectId)!.tracks[target(field)][field]]; const { variantId } = await projects.createBranch(projectId, 'Empty members'); const p = await subject(variantId); expect(await projects.applyBranch(variantId, transaction(base.map(id => deletion(field, id, p))), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(row(await readOnly(variantId), target(field))?.members).toEqual({ [field]: { base, main: base, variant: [] } });
  });
  it.each(fields)('preserves an admitted literal schema-limit ID in %s', async field => {
    const prefix = '<img src=x> &🙂'; const id = prefix + '界'.repeat(240 - prefix.length); expect(id.length).toBe(240); const base = [...projects.getProject(projectId)!.tracks[target(field)][field]]; const { variantId } = await projects.createBranch(projectId, 'Literal member'); expect(await projects.applyBranch(variantId, transaction([addition(field, id)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(row(await readOnly(variantId), target(field))?.members).toEqual({ [field]: { base, main: base, variant: [...base, id] } });
  });
  it('retains a whole-track conflict for disjoint clip and device membership changes', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Disjoint'); expect(await projects.applyBranch(variantId, transaction(await change('clipIds', false, variantId)), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction(await change('deviceIds', false)), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const human = await readOnly(variantId); expect(human.trackChanges?.find(value => value.trackId === trackId)?.conflict).toBe(true); expect(human.conflicts).toContain(`tracks.${trackId}`); expect(Object.keys(row(human)!.members!)).toEqual(['clipIds', 'deviceIds']);
  });
});
