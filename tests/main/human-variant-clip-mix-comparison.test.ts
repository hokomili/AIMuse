import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type Clip, type MidiClip, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type Mix = Pick<Clip, 'gainDb' | 'muted'>;
type Frames = { base: Mix | null; main: Mix | null; variant: Mix | null };
type Comparison = HumanVariantComparison & { clipChanges?: { clipId: string; mix?: Frames }[] };

describe('human comparison captures exact recorded clip gain and mute', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string; let clipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_CLIP_MIX_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-clip-mix-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!; const track = createTrack('midi', 'Clip mix track', '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; trackId = track.id; const clip = newClip('Original clip'); clipId = clip.id;
    expect(await projects.apply(transaction([{ kind: 'track.add', track }, { kind: 'clip.add', clip }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newClip(name: string): MidiClip { return { ...entityBase('clip', HUMAN_ACTOR), kind: 'midi', trackId, name, color: '#8b5cf6', startTick: 1920, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Recorded clip mix fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function request(variantId: string) { const project = projects.getProject(projectId)!; const variant = project.variants[variantId]; return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  async function compare(variantId: string): Promise<Comparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function bytes() { const project = projects.getProject(projectId)!; const values: Record<string, string> = {}; for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  function baseMix(): Mix { const clip = projects.getProject(projectId)!.clips[clipId]; return { gainDb: clip.gainDb, muted: clip.muted }; }
  async function readOnly(variantId: string) { const before = structuredClone(projects.getProject(projectId)); const snapshots = await bytes(); const core = await projects.compareBranch(variantId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId); const { textChanges: _text, orderChanges: _orders, trackChanges: _tracks, clipChanges: _clips, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human; expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(_clips).toBeDefined(); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human; }

  it.each(['branch-only', 'main-only', 'converged', 'conflicting'] as const)('captures exact gain values for %s and preserves whole-clip conflicts', async mode => {
    const base = baseMix(); const a = -8.123456789; const b = -12.987654321; const { variantId } = await projects.createBranch(projectId, 'Numeric clip gain'); if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { gainDb: a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'clip.update', clipId, changes: { gainDb: mode === 'conflicting' ? b : a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const human = await readOnly(variantId); const row = human.clipChanges!.find(value => value.clipId === clipId)!; expect(row.mix).toEqual({ base, main: { ...base, ...(mode === 'branch-only' ? {} : { gainDb: mode === 'conflicting' ? b : a }) }, variant: { ...base, ...(mode === 'main-only' ? {} : { gainDb: a }) } }); expect(human.conflicts.includes(`clips.${clipId}`)).toBe(mode === 'conflicting'); expect(Object.keys(row.mix!.variant!).sort()).toEqual(['gainDb', 'muted'].sort()); expect(JSON.stringify(row.mix)).not.toContain(root);
  });

  it.each(['branch-only', 'main-only', 'converged'] as const)('preserves false and true mute values for %s', async mode => {
    const base = baseMix(); const { variantId } = await projects.createBranch(projectId, 'Clip mute'); if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { muted: true } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'clip.update', clipId, changes: { muted: true } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).clipChanges!.find(value => value.clipId === clipId)!.mix).toEqual({ base, main: { ...base, muted: mode !== 'branch-only' }, variant: { ...base, muted: mode !== 'main-only' } });
  });

  it.each(['branch-only', 'main-only'] as const)('keeps added %s clip mix sides explicitly absent', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Added clip mix'); const clip = newClip('Added'); clip.gainDb = 24; clip.muted = false; const tx = transaction([{ kind: 'clip.add', clip }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const mix = { gainDb: 24, muted: false }; expect((await readOnly(variantId)).clipChanges!.find(value => value.clipId === clip.id)!.mix).toEqual({ base: null, main: mode === 'main-only' ? mix : null, variant: mode === 'branch-only' ? mix : null });
  });

  it.each(['branch-only', 'main-only'] as const)('keeps removed %s clip mix sides absent without rewriting originals', async mode => {
    const base = baseMix(); const { variantId } = await projects.createBranch(projectId, 'Removed clip mix'); const tx = transaction([{ kind: 'clip.delete', clipId }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).clipChanges!.find(value => value.clipId === clipId)!.mix).toEqual({ base, main: mode === 'main-only' ? null : base, variant: mode === 'branch-only' ? null : base });
  });

  it('preserves exact precision, zero, false and schema-limit gains without normalization', async () => {
    const base = baseMix(); const { variantId } = await projects.createBranch(projectId, 'Exact clip mix'); const main = { gainDb: -120, muted: false }; const variant = { gainDb: 24, muted: true }; expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: variant }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction([{ kind: 'clip.update', clipId, changes: main }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).clipChanges!.find(value => value.clipId === clipId)!.mix).toEqual({ base, main, variant });
  });

  it('returns detached mix frames whose mutation cannot change main branch or snapshots', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached clip mix'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { gainDb: -8 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(projects.getProject(projectId)); const branch = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); const mix = human.clipChanges!.find(value => value.clipId === clipId)!.mix; expect(mix).toBeDefined(); const original = structuredClone(mix); mix!.base!.gainDb = 24; mix!.main!.muted = true; mix!.variant!.gainDb = -120; expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).clipChanges!.find(value => value.clipId === clipId)!.mix).toEqual(original);
  });

  it.each(['name', 'startTick'] as const)('omits equal mix frames for a %s-only change while retaining identity detail', async field => {
    const { variantId } = await projects.createBranch(projectId, 'Other clip change'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { [field]: field === 'name' ? 'Another clip' : 0 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).clipChanges!.find(value => value.clipId === clipId)!; expect(row).not.toHaveProperty('mix'); expect(Object.keys(await projects.compareBranch(variantId)).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort());
  });
});
