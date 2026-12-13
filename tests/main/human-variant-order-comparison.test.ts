import { comparisonModes } from '../fixtures/comparison-modes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type OrderField = 'tempoOrder' | 'timeSignatureOrder' | 'markerOrder' | 'sectionOrder' | 'trackOrder';
type OrderValues = { base: { id: string; label: string }[]; main: { id: string; label: string }[]; variant: { id: string; label: string }[] };
type OrderComparison = HumanVariantComparison & { orderChanges?: Partial<Record<OrderField, OrderValues>>; markerChanges?: unknown[]; sectionChanges?: unknown[]; timingChanges?: unknown[] };
const fields = ['tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
const cases = comparisonModes(fields, (['branch-only', 'main-only', 'converged', 'conflicting'] as const));

describe('human comparison exposes full captured order values', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_ORDER_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-order-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human order comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function request(variantId: string) {
    const project = projects.getProject(projectId)!; const variant = project.variants[variantId];
    return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } };
  }
  async function compare(variantId: string): Promise<OrderComparison> {
    const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success, 'actual populated order comparison matches the internal review schema').toBe(true); return response.comparison;
  }
  async function bytes() {
    const project = projects.getProject(projectId)!; const values: Record<string, string> = {};
    for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex');
    return values;
  }
  function change(field: OrderField, alternative: 'A' | 'B'): { operation: ProjectOperation; id: string; label: string } {
    const name = `Alternate ${alternative} <>&🙂`; const tick = alternative === 'A' ? 960 : 1920;
    switch (field) {
      case 'tempoOrder': { const event = { ...entityBase('tempo', HUMAN_ACTOR), tick, bpm: 140, curve: 'step' as const }; return { operation: { kind: 'tempo.upsert', event }, id: event.id, label: `140 BPM at ${tick} ticks` }; }
      case 'timeSignatureOrder': { const event = { ...entityBase('meter', HUMAN_ACTOR), tick, numerator: 3, denominator: 4 as const }; return { operation: { kind: 'meter.upsert', event }, id: event.id, label: `3/4 at ${tick} ticks` }; }
      case 'markerOrder': { const marker = { ...entityBase('marker', HUMAN_ACTOR), tick, name, color: '#22d3ee', kind: 'marker' as const }; return { operation: { kind: 'marker.add', marker }, id: marker.id, label: `${name} at ${tick} ticks` }; }
      case 'sectionOrder': { const section = { ...entityBase('section', HUMAN_ACTOR), startTick: tick, endTick: tick + 960, name, color: '#22d3ee' }; return { operation: { kind: 'section.add', section }, id: section.id, label: `${name} (${tick}–${tick + 960} ticks)` }; }
      case 'trackOrder': { const track = createTrack('audio', name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; return { operation: { kind: 'track.add', track }, id: track.id, label: name }; }
    }
  }

  it.each(cases)('preserves exact %s sequence and labels for %s with unchanged core comparison and read-only state', async (field, mode) => {
    const baseIds = projects.getProject(projectId)![field]; const { variantId } = await projects.createBranch(projectId, 'Order alternate'); const a = change(field, 'A'); const b = change(field, 'B');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([a.operation]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (mode !== 'branch-only') expect(await projects.apply(transaction([mode === 'conflicting' ? b.operation : a.operation]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId)!; const branch = (await projects.getBranch(variantId))!; const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    const human = await compare(variantId); expect(Object.keys(human.orderChanges ?? {})).toEqual([field]); const values = human.orderChanges![field]!;
    expect(values.base.map(value => value.id)).toEqual(baseIds); expect(values.main.map(value => value.id)).toEqual(before[field]); expect(values.variant.map(value => value.id)).toEqual(branch[field]);
    if (mode !== 'main-only') expect(values.variant.find(value => value.id === a.id)).toEqual({ id: a.id, label: a.label });
    if (mode !== 'branch-only') { const added = mode === 'conflicting' ? b : a; expect(values.main.find(value => value.id === added.id)).toEqual({ id: added.id, label: added.label }); }
    const { orderChanges: _orders, textChanges: _text, trackChanges: _tracks, markerChanges: _markers, sectionChanges: _sections, timingChanges: _timing } = human; const rest = { variantId: human.variantId, changes: human.changes, rootChanges: human.rootChanges, comparisonCapture: human.comparisonCapture, conflicts: human.conflicts }; expect(rest).toEqual(core); expect(_orders).toBeDefined(); expect(_text).toEqual({}); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(_markers === undefined || Array.isArray(_markers)).toBe(true); expect(_sections === undefined || Array.isArray(_sections)).toBe(true); expect(_timing === undefined || Array.isArray(_timing)).toBe(true); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(JSON.stringify(values)).not.toContain(root);
  });

  it('omits unchanged orders and retains the core/MCP-facing packet shape', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Unchanged order'); expect(await compare(variantId)).not.toHaveProperty('orderChanges'); const core = await projects.compareBranch(variantId); expect(Object.keys(core).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort());
  });

  it('returns detached arrays and entries that cannot mutate canonical sequences or captured labels', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached order'); const added = change('trackOrder', 'A'); expect(await projects.applyBranch(variantId, transaction([added.operation]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId); const branchBefore = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); expect(human.orderChanges).toBeDefined(); const original = structuredClone(human.orderChanges);
    human.orderChanges!.trackOrder!.base[0].label = 'Changed response'; human.orderChanges!.trackOrder!.main[0].id = 'Changed response ID'; human.orderChanges!.trackOrder!.variant.splice(0);
    expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branchBefore); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).orderChanges).toEqual(original);
  });

  it('retains every one of 123 ordered literal marker values and original snapshot bytes', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Long marker order'); const markers = Array.from({ length: 123 }, (_, index) => ({ ...entityBase('marker', HUMAN_ACTOR), tick: index * 960, name: ` ${index + 1} <img src=x> &🙂 `, color: '#22d3ee', kind: 'marker' as const }));
    expect(await projects.applyBranch(variantId, transaction(markers.map(marker => ({ kind: 'marker.add' as const, marker }))), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const snapshots = await bytes(); const human = await compare(variantId); expect(human.orderChanges?.markerOrder?.variant).toEqual(markers.map(marker => ({ id: marker.id, label: `${marker.name} at ${marker.tick} ticks` }))); expect(human.orderChanges!.markerOrder!.variant).toHaveLength(123); expect(await bytes()).toEqual(snapshots);
  });

  it('preserves distinct identifiers for equal captured labels without sorting or deduplication', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Equal labels'); const markers = ['one', 'two'].map(() => ({ ...entityBase('marker', HUMAN_ACTOR), tick: 960, name: 'Same name', color: '#22d3ee', kind: 'marker' as const }));
    expect(await projects.applyBranch(variantId, transaction(markers.map(marker => ({ kind: 'marker.add' as const, marker }))), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const value = await compare(variantId); expect(value.orderChanges?.markerOrder?.variant).toEqual(markers.map(marker => ({ id: marker.id, label: 'Same name at 960 ticks' }))); expect(new Set(value.orderChanges!.markerOrder!.variant.map(item => item.id)).size).toBe(2);
  });
});
