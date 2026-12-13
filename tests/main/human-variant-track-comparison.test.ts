import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, HUMAN_ACTOR, nowIso, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type TrackChange = { trackId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; names: { base: string | null; main: string | null; variant: string | null } };
type TrackComparison = HumanVariantComparison & { trackChanges?: TrackChange[] };
const modes = ['branch-only', 'main-only', 'converged', 'conflicting'] as const;
const updateCases = (['name', 'gainDb'] as const).flatMap(field => modes.map(mode => [field, mode] as const));

describe('human comparison identifies captured affected tracks', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-tracks-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!; const track = newTrack('Base <>&🙂'); trackId = track.id; expect(await projects.apply(transaction([{ kind: 'track.add', track }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human track comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function newTrack(name: string) { const track = createTrack('audio', name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; return track; }
  function request(variantId: string) {
    const project = projects.getProject(projectId)!; const variant = project.variants[variantId];
    return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } };
  }
  async function compare(variantId: string): Promise<TrackComparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function bytes() { const project = projects.getProject(projectId)!; const values: Record<string, string> = {}; for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  function identities(rows: (TrackChange & { mix?: unknown; properties?: unknown; routing?: unknown; structure?: unknown; members?: unknown })[] | undefined) { return rows?.map(({ mix: _mix, properties: _properties, routing: _routing, structure: _structure, members: _members, ...row }) => { expect(_mix === undefined || typeof _mix === 'object').toBe(true); expect(_properties === undefined || typeof _properties === 'object').toBe(true); expect(_routing === undefined || typeof _routing === 'object').toBe(true); expect(_structure === undefined || typeof _structure === 'object').toBe(true); expect(_members === undefined || typeof _members === 'object').toBe(true); return row; }); }
  async function readOnly(variantId: string) {
    const before = projects.getProject(projectId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId);
    const { trackChanges: _tracks, textChanges: _text, orderChanges: _orders, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human; expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human;
  }

  it.each(updateCases)('captures %s update identities/names for %s using existing whole-track conflict semantics', async (field, mode) => {
    const base = projects.getProject(projectId)!.tracks[trackId].name; const { variantId } = await projects.createBranch(projectId, 'Track edits');
    const a: ProjectOperation = { kind: 'track.update', trackId, changes: field === 'name' ? { name: 'Alternate <img src=x> 🙂' } : { gainDb: -8 } }; const b: ProjectOperation = { kind: 'track.update', trackId, changes: field === 'name' ? { name: 'Main & 尾' } : { gainDb: -12 } };
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([a]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([mode === 'conflicting' ? b : a]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId); expect(identities(human.trackChanges)).toEqual([{ trackId, branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict: mode === 'conflicting', names: { base, main: projects.getProject(projectId)!.tracks[trackId].name, variant: (await projects.getBranch(variantId))!.tracks[trackId].name } }]);
    expect(human.conflicts.includes(`tracks.${trackId}`)).toBe(mode === 'conflicting'); expect(Object.keys(identities(human.trackChanges)![0]).sort()).toEqual(['trackId', 'branchChange', 'mainChange', 'conflict', 'names'].sort()); expect(JSON.stringify(human.trackChanges)).not.toContain(root);
    if (mode === 'main-only') { expect(human.changes.tracks).toEqual({ added: 0, removed: 0, changed: 0 }); expect(Object.values(human.rootChanges).every(flags => !flags.branchChanged && !flags.mainChanged && !flags.conflict)).toBe(true); }
  });

  it.each(modes)('identifies added tracks for %s with absent base and captured present names', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Track additions'); const track = newTrack('Added alternate <>&🙂'); const mainTrack = mode === 'conflicting' ? { ...track, name: 'Added main' } : track;
    if (mode === 'converged') { const creationTime = new Date(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(creationTime); }
    try {
      if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.add', track }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([{ kind: 'track.add', track: mainTrack }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    } finally { if (mode === 'converged') vi.useRealTimers(); }
    const human = await readOnly(variantId); expect(identities(human.trackChanges)).toEqual([{ trackId: track.id, branchChange: mode === 'main-only' ? 'unchanged' : 'added', mainChange: mode === 'branch-only' ? 'unchanged' : 'added', conflict: mode === 'conflicting', names: { base: null, main: mode === 'branch-only' ? null : mainTrack.name, variant: mode === 'main-only' ? null : track.name } }]); expect(human.conflicts.includes(`tracks.${track.id}`)).toBe(mode === 'conflicting');
  });

  it.each(['branch-only', 'main-only', 'both', 'conflict'] as const)('identifies removed tracks for %s without deleting retained snapshots', async mode => {
    const base = projects.getProject(projectId)!.tracks[trackId].name; const { variantId } = await projects.createBranch(projectId, 'Track removal');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.delete', trackId, cascade: false }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode === 'main-only' || mode === 'both') expect(await projects.apply(transaction([{ kind: 'track.delete', trackId, cascade: false }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode === 'conflict') expect(await projects.apply(transaction([{ kind: 'track.update', trackId, changes: { gainDb: -6 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId); expect(identities(human.trackChanges)).toEqual([{ trackId, branchChange: mode === 'main-only' ? 'unchanged' : 'removed', mainChange: mode === 'main-only' || mode === 'both' ? 'removed' : mode === 'conflict' ? 'changed' : 'unchanged', conflict: mode === 'conflict', names: { base, main: mode === 'main-only' || mode === 'both' ? null : base, variant: mode === 'main-only' ? base : null } }]); expect(human.conflicts.includes(`tracks.${trackId}`)).toBe(mode === 'conflict');
  });

  it('omits unchanged track details and preserves the core/MCP-facing shape', async () => { const { variantId } = await projects.createBranch(projectId, 'Unchanged tracks'); expect(await readOnly(variantId)).not.toHaveProperty('trackChanges'); expect(Object.keys(await projects.compareBranch(variantId)).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort()); });

  it('keeps equal names distinct and identifies independent branch/main changes without a new conflict rule', async () => {
    const second = newTrack('Base <>&🙂'); expect(await projects.apply(transaction([{ kind: 'track.add', track: second }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const { variantId } = await projects.createBranch(projectId, 'Distinct equal names'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { gainDb: -8 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction([{ kind: 'track.update', trackId: second.id, changes: { gainDb: -12 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await readOnly(variantId); expect(human.trackChanges).toHaveLength(2); expect(human.trackChanges!.map(row => row.trackId)).toEqual([trackId, second.id]); expect(human.trackChanges!.every(row => row.names.base === 'Base <>&🙂' && !row.conflict)).toBe(true); expect(human.trackChanges!.map(row => [row.branchChange, row.mainChange])).toEqual([['changed', 'unchanged'], ['unchanged', 'changed']]); expect(human.conflicts).toEqual([]);
  });

  it('omits metadata-only revision/update differences using the existing canonical comparator', async () => {
    const base = projects.getProject(projectId)!.tracks[trackId]; const { variantId } = await projects.createBranch(projectId, 'Metadata only'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { name: base.name } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(variantId))!.tracks[trackId].revision).toBeGreaterThan(base.revision); const human = await readOnly(variantId); expect(human).not.toHaveProperty('trackChanges'); expect(human.changes.tracks.changed).toBe(0);
  });

  it('returns detached rows/names that cannot mutate main, branch, originals or capture', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached track names'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'track.update', trackId, changes: { name: 'Named alternate' } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = projects.getProject(projectId); const branch = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); expect(human.trackChanges).toBeDefined(); const original = structuredClone(human.trackChanges);
    human.trackChanges![0].names.base = 'Changed response'; human.trackChanges![0].trackId = 'Changed response ID'; human.trackChanges!.splice(0); expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).trackChanges).toEqual(original);
  });
});
