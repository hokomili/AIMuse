import { comparisonModes } from '../fixtures/comparison-modes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, HUMAN_ACTOR, nowIso, type Track, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type Mix = Pick<Track, 'gainDb' | 'pan' | 'mute' | 'solo'>;
type MixFrames = { base: Mix | null; main: Mix | null; variant: Mix | null };
type MixComparison = HumanVariantComparison & { trackChanges?: { trackId: string; mix?: MixFrames }[] };
const cases = comparisonModes((['gainDb', 'pan'] as const), (['branch-only', 'main-only', 'converged', 'conflicting'] as const));
const booleanCases = (['mute', 'solo'] as const).flatMap(field => (['branch-only', 'main-only', 'converged'] as const).map(mode => [field, mode] as const));

describe('human comparison captures exact recorded track mix values', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_MIX_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-track-mix-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!; const track = newTrack('Mix track'); trackId = track.id; expect(await projects.apply(transaction([{ kind: 'track.add', track }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(name: string) { const track = createTrack('audio', name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; return track; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Recorded track mix fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function request(variantId: string) { const project = projects.getProject(projectId)!; const variant = project.variants[variantId]; return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  async function compare(variantId: string): Promise<MixComparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function bytes() { const project = projects.getProject(projectId)!; const values: Record<string, string> = {}; for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  async function readOnly(variantId: string) { const before = projects.getProject(projectId); const snapshots = await bytes(); const core = await projects.compareBranch(variantId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId); const { textChanges: _text, orderChanges: _orders, trackChanges: _tracks, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human; expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks).toBeDefined(); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human; }
  function baseMix(): Mix { const track = projects.getProject(projectId)!.tracks[trackId]; return { gainDb: track.gainDb, pan: track.pan, mute: track.mute, solo: track.solo }; }

  it.each(cases)('captures exact %s values for %s and retains core whole-track conflicts', async (field, mode) => {
    const base = baseMix(); const a = field === 'gainDb' ? -8.123456789 : -0.23456789; const b = field === 'gainDb' ? -12.987654321 : 0.7654321; const { variantId } = await projects.createBranch(projectId, 'Numeric mix');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { [field]: a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'track.update', trackId, changes: { [field]: mode === 'conflicting' ? b : a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId); const row = human.trackChanges!.find(value => value.trackId === trackId)!; expect(row.mix).toEqual({ base, main: { ...base, ...(mode === 'branch-only' ? {} : { [field]: mode === 'conflicting' ? b : a }) }, variant: { ...base, ...(mode === 'main-only' ? {} : { [field]: a }) } }); expect(human.conflicts.includes(`tracks.${trackId}`)).toBe(mode === 'conflicting'); expect(Object.keys(row.mix!.variant!).sort()).toEqual(['gainDb', 'pan', 'mute', 'solo'].sort()); expect(JSON.stringify(row.mix)).not.toContain(root);
  });

  it.each(booleanCases)('preserves false and true %s for %s without rewriting other fields', async (field, mode) => {
    const base = baseMix(); const value = !base[field]; const { variantId } = await projects.createBranch(projectId, 'Boolean mix'); if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { [field]: value } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'track.update', trackId, changes: { [field]: value } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).trackChanges!.find(value => value.trackId === trackId)!;
    expect(row.mix).toEqual({ base, main: { ...base, ...(mode === 'branch-only' ? {} : { [field]: value }) }, variant: { ...base, ...(mode === 'main-only' ? {} : { [field]: value }) } });
  });

  it.each(['branch-only', 'main-only'] as const)('keeps an added %s track’s absent mix sides explicit', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Added mix'); const track = newTrack('New mix'); track.gainDb = 24; track.pan = 1; track.mute = false; track.solo = false; const tx = transaction([{ kind: 'track.add', track }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).trackChanges!.find(value => value.trackId === track.id)!; const mix = { gainDb: 24, pan: 1, mute: false, solo: false }; expect(row.mix).toEqual({ base: null, main: mode === 'main-only' ? mix : null, variant: mode === 'branch-only' ? mix : null });
  });

  it.each(['branch-only', 'main-only'] as const)('keeps a removed %s track’s mix side absent and originals unchanged', async mode => {
    const base = baseMix(); const { variantId } = await projects.createBranch(projectId, 'Removed mix'); const tx = transaction([{ kind: 'track.delete', trackId, cascade: false }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).trackChanges!.find(value => value.trackId === trackId)!; expect(row.mix).toEqual({ base, main: mode === 'main-only' ? null : base, variant: mode === 'branch-only' ? null : base });
  });

  it('preserves exact precision, zero, false and schema-limit values without normalization', async () => {
    const base = baseMix(); const { variantId } = await projects.createBranch(projectId, 'Exact mix'); const main = { gainDb: -120, pan: 0, mute: false, solo: false }; const variant = { gainDb: -7.123456789, pan: 0.123456789, mute: true, solo: true }; expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: variant }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction([{ kind: 'track.update', trackId, changes: main }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).trackChanges!.find(value => value.trackId === trackId)!.mix).toEqual({ base, main, variant });
  });

  it('returns detached mix frames whose mutation cannot change main, branch or captured originals', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached mix'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { gainDb: -8 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = projects.getProject(projectId); const branch = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); const mix = human.trackChanges!.find(value => value.trackId === trackId)!.mix; expect(mix).toBeDefined(); const original = structuredClone(mix); mix!.base!.gainDb = 24; mix!.main!.pan = 1; mix!.variant!.mute = true; expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).trackChanges!.find(value => value.trackId === trackId)!.mix).toEqual(original);
  });

  it('omits equal mix frames for a name-only change, keeping identity details and core shape', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Name only'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { name: 'Another name' } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).trackChanges!.find(value => value.trackId === trackId)!; expect(row).not.toHaveProperty('mix'); expect(Object.keys(await projects.compareBranch(variantId)).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort());
  });
});
