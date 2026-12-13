import { comparisonModes } from '../fixtures/comparison-modes';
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

type Values = Pick<Clip, 'name' | 'kind' | 'trackId' | 'startTick' | 'durationTicks'>;
type Change = 'unchanged' | 'added' | 'removed' | 'changed';
type Row = { clipId: string; branchChange: Change; mainChange: Change; conflict: boolean; values: { base: Values | null; main: Values | null; variant: Values | null } };
type Comparison = HumanVariantComparison & { clipChanges?: Row[] };
const cases = comparisonModes((['name', 'startTick', 'durationTicks'] as const), (['branch-only', 'main-only', 'converged', 'conflicting'] as const));

describe('human comparison captures clip identities and exact timing', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string; let clipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_CLIP_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-clips-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!; const track = newTrack('MIDI track'); trackId = track.id; const clip = newClip('Original clip'); clipId = clip.id;
    expect(await projects.apply(transaction([{ kind: 'track.add', track }, { kind: 'clip.add', clip }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(name: string) { const track = createTrack('midi', name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; return track; }
  function newClip(name: string): MidiClip { return { ...entityBase('clip', HUMAN_ACTOR), kind: 'midi', trackId, name, color: '#8b5cf6', startTick: 1920, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Captured clip fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function request(variantId: string) { const project = projects.getProject(projectId)!; const variant = project.variants[variantId]; return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  async function compare(variantId: string): Promise<Comparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); const comparison = response.comparison; return { ...comparison, ...(comparison.clipChanges ? { clipChanges: comparison.clipChanges.map(({ mix: _mix, shaping: _shaping, midiCounts: _midiCounts, midiNotes: _midiNotes, midiControls: _midiControls, midiPitchBends: _midiPitchBends, midiOrders: _midiOrders, takeLane: _takeLane, color: _color, warpMarkers: _warpMarkers, ...row }: Row & { mix?: unknown; shaping?: unknown; midiCounts?: unknown; midiNotes?: unknown; midiControls?: unknown; midiPitchBends?: unknown; midiOrders?: unknown; takeLane?: unknown; color?: unknown; warpMarkers?: unknown }) => { expect(_mix === undefined || typeof _mix === 'object').toBe(true); expect(_shaping === undefined || typeof _shaping === 'object').toBe(true); expect(_midiCounts === undefined || typeof _midiCounts === 'object').toBe(true); expect(_midiNotes === undefined || typeof _midiNotes === 'object').toBe(true); expect(_midiControls === undefined || typeof _midiControls === 'object').toBe(true); expect(_midiPitchBends === undefined || typeof _midiPitchBends === 'object').toBe(true); expect(_midiOrders === undefined || typeof _midiOrders === 'object').toBe(true); expect(_takeLane === undefined || typeof _takeLane === 'object').toBe(true); expect(_color === undefined || typeof _color === 'object').toBe(true); expect(_warpMarkers === undefined || typeof _warpMarkers === 'object').toBe(true); return row; }) } : {}) }; }
  async function bytes() { const project = projects.getProject(projectId)!; const values: Record<string, string> = {}; for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  function values(clip: Clip): Values { return { name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks }; }
  function base() { return values(projects.getProject(projectId)!.clips[clipId]); }
  async function readOnly(variantId: string) {
    const before = structuredClone(projects.getProject(projectId)); const snapshots = await bytes(); const core = await projects.compareBranch(variantId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId);
    const { textChanges: _text, orderChanges: _orders, trackChanges: _tracks, clipChanges: _clips, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human;
    expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(_clips === undefined || Array.isArray(_clips)).toBe(true); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human;
  }

  it.each(cases)('captures %s for %s with unchanged whole-clip conflict rules', async (field, mode) => {
    const original = base(); const a = field === 'name' ? 'Proposed clip' : field === 'startTick' ? 0 : 1; const b = field === 'name' ? 'Main clip' : field === 'startTick' ? 1_000_000_001 : 1921; const { variantId } = await projects.createBranch(projectId, 'Clip values');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { [field]: a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'clip.update', clipId, changes: { [field]: mode === 'conflicting' ? b : a } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId); const row = human.clipChanges!.find(value => value.clipId === clipId)!; expect(row).toEqual({ clipId, branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict: mode === 'conflicting', values: { base: original, main: { ...original, ...(mode === 'branch-only' ? {} : { [field]: mode === 'conflicting' ? b : a }) }, variant: { ...original, ...(mode === 'main-only' ? {} : { [field]: a }) } } }); expect(human.conflicts.includes(`clips.${clipId}`)).toBe(mode === 'conflicting'); expect(Object.keys(row.values.variant!).sort()).toEqual(['name', 'kind', 'trackId', 'startTick', 'durationTicks'].sort()); expect(JSON.stringify(row)).not.toContain(root); if (mode === 'main-only') expect(human.changes.clips).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it.each(['branch-only', 'main-only'] as const)('captures an added %s clip with explicit absent sides', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Added clip'); const clip = newClip('Added'); const tx = transaction([{ kind: 'clip.add', clip }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect((await readOnly(variantId)).clipChanges!.find(row => row.clipId === clip.id)).toEqual({ clipId: clip.id, branchChange: mode === 'branch-only' ? 'added' : 'unchanged', mainChange: mode === 'main-only' ? 'added' : 'unchanged', conflict: false, values: { base: null, main: mode === 'main-only' ? values(clip) : null, variant: mode === 'branch-only' ? values(clip) : null } });
  });

  it.each(['branch-only', 'main-only'] as const)('captures a removed %s clip and retains captured originals', async mode => {
    const original = base(); const { variantId } = await projects.createBranch(projectId, 'Removed clip'); const tx = transaction([{ kind: 'clip.delete', clipId }]); expect(mode === 'branch-only' ? await projects.applyBranch(variantId, tx, HUMAN_ACTOR) : await projects.apply(tx, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect((await readOnly(variantId)).clipChanges!.find(row => row.clipId === clipId)).toEqual({ clipId, branchChange: mode === 'branch-only' ? 'removed' : 'unchanged', mainChange: mode === 'main-only' ? 'removed' : 'unchanged', conflict: false, values: { base: original, main: mode === 'main-only' ? null : original, variant: mode === 'branch-only' ? null : original } });
  });

  it('omits unchanged clips and preserves the five-field core packet', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Unchanged'); expect(await readOnly(variantId)).not.toHaveProperty('clipChanges'); expect(Object.keys(await projects.compareBranch(variantId)).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort());
  });

  it('distinguishes equal names by identity and keeps main-only and variant-only rows independent', async () => {
    const second = newClip('Original clip'); expect(await projects.apply(transaction([{ kind: 'clip.add', clip: second }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const { variantId } = await projects.createBranch(projectId, 'Equal labels'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { startTick: 0 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction([{ kind: 'clip.update', clipId: second.id, changes: { durationTicks: 1 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const rows = (await readOnly(variantId)).clipChanges!; expect(rows.map(row => row.clipId)).toEqual([clipId, second.id]); expect(rows.every(row => row.values.base!.name === 'Original clip' && !row.conflict)).toBe(true); expect(rows.map(row => [row.branchChange, row.mainChange])).toEqual([['changed', 'unchanged'], ['unchanged', 'changed']]);
  });

  it('returns detached frames whose mutation cannot rewrite main branch or snapshots', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached clips'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { startTick: 0 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(projects.getProject(projectId)); const branch = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); expect(human.clipChanges).toBeDefined(); const original = structuredClone(human.clipChanges); human.clipChanges![0].values.base!.name = 'Mutated base'; human.clipChanges![0].values.main!.durationTicks = 1; human.clipChanges![0].values.variant!.trackId = 'Mutated track'; human.clipChanges![0].clipId = 'Mutated identity'; expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).clipChanges).toEqual(original);
  });

  it('includes content-only changes while exposing only safe identity and timing fields', async () => {
    const original = base(); const { variantId } = await projects.createBranch(projectId, 'Other clip values'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { gainDb: -3, muted: true } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const row = (await readOnly(variantId)).clipChanges!.find(row => row.clipId === clipId)!; expect(row).toEqual({ clipId, branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: original, main: original, variant: original } }); expect(JSON.stringify(row)).not.toMatch(/notes|assetId|gainDb|muted|createdAt/);
  });

  it('captures the owning track identity and exact ticks after a valid explicit move', async () => {
    const second = newTrack('Destination'); expect(await projects.apply(transaction([{ kind: 'track.add', track: second }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const original = base(); const { variantId } = await projects.createBranch(projectId, 'Moved clip'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.move', clipId, trackId: second.id, startTick: 1_000_000_001 }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await readOnly(variantId)).clipChanges!.find(row => row.clipId === clipId)!.values).toEqual({ base: original, main: original, variant: { ...original, trackId: second.id, startTick: 1_000_000_001 } });
  });
});
