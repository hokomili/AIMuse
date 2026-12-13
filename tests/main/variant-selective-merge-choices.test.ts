import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { activeVariantFrame, variantProjectFrame, type VariantReview } from '../../src/renderer/variant-dialog-model';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

const maps = ['tempoEvents', 'timeSignatureEvents', 'markers', 'sections', 'tracks', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const;
const roots = ['name', 'settings', 'lyrics', 'tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
const choicesApi = () => import('../../src/common/variant-selective-merge-choices');
const modelApi = () => import('../../src/renderer/variant-selective-merge-model');
function baseFixture() {
  const main = createProject('song', 'Main <script> 🙂'), variant = { ...entityBase('variant', HUMAN_ACTOR), name: 'Full active proposal', status: 'active' as const, baseCheckpointId: 'base_checkpoint', snapshotAssetId: 'proposal_snapshot', projectRevision: main.revision };
  main.variants[variant.id] = variant;
  const capture = { version: 1 as const, projectId: main.id, projectRevision: main.revision, variantId: variant.id, variantRevision: variant.revision, stateSha256: 'a'.repeat(64) };
  return { main, variant, capture, base: structuredClone(main), proposed: structuredClone(main) };
}

describe('captured selective merge choices', () => {
  it.each(maps)('projects only exact safe pending identity and labels from %s', async map => {
    const api = await choicesApi(), value = baseFixture(), id = 'literal.same.id';
    // Projection corpus: only canonical identity/name equality is under test here; service cases use actual admitted projects.
    const original = { ...entityBase('entity', HUMAN_ACTOR), id, name: 'Exact base name', privatePath: '/not-returned', secret: 'not-returned' };
    Object.defineProperty(value.base[map], id, { value: original, enumerable: true, configurable: true, writable: true });
    Object.defineProperty(value.main[map], id, { value: structuredClone(original), enumerable: true, configurable: true, writable: true });
    Object.defineProperty(value.proposed[map], id, { value: { ...original, name: 'Chosen <script> &🙂\n label' }, enumerable: true, configurable: true, writable: true });
    const result = api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture);
    expect(result.entities).toEqual([{ map, id, change: 'changed', label: 'Chosen <script> &🙂\n label' }]); expect(JSON.stringify(result)).not.toContain('not-returned');
  });
  it('returns a complete detached list beyond fifty entries and keeps full literal names', async () => {
    const api = await choicesApi(), value = baseFixture();
    for (let i = 0; i < 125; i++) {
      const id = 'marker_' + String(i).padStart(3, '0'), marker = { ...entityBase('marker', HUMAN_ACTOR), id, kind: 'marker' as const, tick: i, name: 'Base ' + i, color: '' };
      value.base.markers[id] = marker; value.main.markers[id] = structuredClone(marker); value.proposed.markers[id] = { ...marker, name: ('Literal <script> &🙂 ' + i + ' ').padEnd(200, 'x') };
      value.base.markerOrder.push(id); value.main.markerOrder.push(id); value.proposed.markerOrder.push(id);
    }
    const result = api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture);
    expect(result.entities).toHaveLength(125); expect(result.entities.map(row => row.id)).toEqual(value.proposed.markerOrder); expect(result.entities.at(-1)!.label).toHaveLength(200);
    result.entities[0].label = 'Local only'; result.comparisonCapture.stateSha256 = 'b'.repeat(64);
    expect(value.proposed.markers.marker_000.name).not.toBe('Local only'); expect(value.capture.stateSha256).toBe('a'.repeat(64));
  });
  it('omits all unchanged main-only conflicting and converged roots while retaining a clean pending root', async () => {
    const api = await choicesApi(), value = baseFixture(); value.proposed.name = 'Branch'; value.main.lyrics = 'Main only'; value.main.settings.countInBars = 3; value.proposed.settings.countInBars = 2;
    value.main.markerOrder = ['same']; value.proposed.markerOrder = ['same'];
    expect(api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture).roots).toEqual(['name']);
  });
  it('distinguishes clean additions removals and metadata-only equality', async () => {
    const api = await choicesApi(), value = baseFixture(), original = { ...entityBase('marker', HUMAN_ACTOR), kind: 'marker' as const, tick: 0, name: 'Retained removal name', color: '' };
    value.base.markers[original.id] = original; value.main.markers[original.id] = structuredClone(original);
    const added = { ...original, ...entityBase('marker', HUMAN_ACTOR), name: 'New name' }; value.proposed.markers[added.id] = added;
    const id = value.base.trackOrder[0]; value.proposed.tracks[id].revision++; value.proposed.tracks[id].updatedBy = 'metadata-only';
    expect(api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture).entities).toEqual([
      { map: 'markers', id: added.id, change: 'added', label: added.name }, { map: 'markers', id: original.id, change: 'removed', label: original.name },
    ].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  });
  it('keeps identical IDs in separate musical maps distinct and uses IDs for unnamed rows', async () => {
    const api = await choicesApi(), value = baseFixture();
    for (const map of ['sends', 'sidechains'] as const) Object.defineProperty(value.proposed[map], 'same', { value: { ...entityBase('route', HUMAN_ACTOR), id: 'same', enabled: true }, enumerable: true });
    expect(api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture).entities).toEqual([{ map: 'sends', id: 'same', change: 'added', label: 'same' }, { map: 'sidechains', id: 'same', change: 'added', label: 'same' }]);
  });
  it.each(['project ID', 'project revision', 'variant ID', 'variant revision', 'inactive'] as const)('refuses changed %s capture ownership', async field => {
    const api = await choicesApi(), value = baseFixture();
    if (field === 'project ID') value.capture.projectId = 'other'; if (field === 'project revision') value.capture.projectRevision++;
    if (field === 'variant ID') value.capture.variantId = 'other'; if (field === 'variant revision') value.capture.variantRevision++;
    if (field === 'inactive') value.main.variants[value.variant.id].status = 'discarded';
    expect(() => api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture)).toThrow('Variant comparison changed.');
  });
});

describe('detached selective merge choice model', () => {
  async function fixture() {
    const api = await choicesApi(), value = baseFixture(); value.proposed.name = 'Chosen project name';
    const choices = api.buildSelectiveVariantMergeChoices(value.base, value.main, value.proposed, value.capture);
    const flags = Object.fromEntries(roots.map(field => [field, { branchChanged: field === 'name', mainChanged: false, conflict: false }])) as VariantReview['comparison']['rootChanges'];
    const review: VariantReview = { observedProject: value.main, expectedProject: variantProjectFrame(value.main), expectedVariant: activeVariantFrame(value.variant)!, comparison: { variantId: value.variant.id, changes: {}, rootChanges: flags, conflicts: [], comparisonCapture: value.capture, selectiveMergeChoices: choices } };
    return { ...value, review };
  }
  it('captures full literal scope without selecting any root automatically and emits only explicit strict choices', async () => {
    const api = await modelApi(), value = await fixture(), capture = api.captureSelectiveVariantMergeDraft(value.review, value.main, value.variant)!;
    expect(capture).toBeDefined(); expect(capture.frame.selection).toBeUndefined(); expect(capture.projectName).toBe(value.main.name); expect(capture.variantName).toBe(value.variant.name);
    expect(() => api.selectiveVariantMergeDraft(capture, value.review, value.main, value.variant, { roots: [], entities: [] })).toThrow('Choose explicit');
    const packet = api.selectiveVariantMergeDraft(capture, value.review, value.main, value.variant, { roots: ['name'], entities: [] });
    expect(Object.keys(packet).sort()).toEqual(['action', 'expectedComparison', 'expectedProject', 'expectedVariant', 'selection']); expect(packet.selection).toEqual({ roots: ['name'], entities: [] });
    packet.expectedComparison.stateSha256 = 'b'.repeat(64); packet.selection!.roots[0] = 'lyrics'; expect(capture.frame.expectedComparison.stateSha256).toBe('a'.repeat(64)); expect(capture.choices.roots).toEqual(['name']);
  });
  it.each(['missing', 'version', 'extra', 'duplicate roots', 'duplicate entities', 'capture mismatch'] as const)('refuses %s comparison choices instead of falling back to whole merge', async change => {
    const api = await modelApi(), value = await fixture(), info = value.review.comparison.selectiveMergeChoices!;
    if (change === 'missing') delete value.review.comparison.selectiveMergeChoices;
    if (change === 'version') (info as unknown as { version: number }).version = 2;
    if (change === 'extra') Object.assign(info, { actor: HUMAN_ACTOR });
    if (change === 'duplicate roots') info.roots.push('name');
    if (change === 'duplicate entities') info.entities = [{ map: 'tracks', id: 'same', change: 'changed', label: 'Same' }, { map: 'tracks', id: 'same', change: 'changed', label: 'Same' }];
    if (change === 'capture mismatch') info.comparisonCapture.stateSha256 = 'b'.repeat(64);
    expect(api.captureSelectiveVariantMergeDraft(value.review, value.main, value.variant)).toBeUndefined();
  });
  it.each(['project replaced', 'review replaced', 'in-place peer state', 'variant name', 'review detail', 'captured choices', 'captured frame', 'inactive', 'noncanonical target'] as const)('retires captured choices after %s drift', async change => {
    const api = await modelApi(), value = await fixture(), capture = api.captureSelectiveVariantMergeDraft(value.review, value.main, value.variant)!;
    let project = value.main, review = value.review, variant = value.variant;
    if (change === 'project replaced') project = structuredClone(project);
    if (change === 'review replaced') review = { ...review };
    if (change === 'in-place peer state') project.settings.metronomeEnabled = !project.settings.metronomeEnabled;
    if (change === 'variant name') variant.name = 'Changed';
    if (change === 'review detail') review.comparison.conflicts.push('lyrics');
    if (change === 'captured choices') capture.choices.roots.push('lyrics');
    if (change === 'captured frame') capture.frame.expectedProject.revision++;
    if (change === 'inactive') project.variants[variant.id].status = 'discarded';
    if (change === 'noncanonical target') variant = structuredClone(variant);
    expect(api.currentSelectiveVariantMergeDraft(capture, review, project, variant)).toBe(false); expect(() => api.selectiveVariantMergeDraft(capture, review, project, variant, { roots: ['name'], entities: [] })).toThrow('review changed');
  });
  it.each([{ roots: ['lyrics'], entities: [] }, { roots: [], entities: [{ map: 'tracks', id: 'not-offered' }] }, { roots: ['name', 'name'], entities: [] }, { roots: ['name'], entities: [], actor: HUMAN_ACTOR }])('refuses unoffered or malformed explicit choice %j', async selection => {
    const api = await modelApi(), value = await fixture(), capture = api.captureSelectiveVariantMergeDraft(value.review, value.main, value.variant)!;
    expect(() => api.selectiveVariantMergeDraft(capture, value.review, value.main, value.variant, selection)).toThrow('Choose explicit');
  });
});

describe('captured HUMAN selective merge choices', () => {
  let root: string, projectId: string, caseName: string, audio: AudioEngineController, journal: RecoveryJournal, projects: ProjectService;
  let retained: Map<string, string>;
  const evidenceRoot = process.env.AIMUSE_SELECTED_VARIANT_MERGE_CHOICES_EVIDENCE_DIR;
  beforeEach(async context => {
    caseName = 'captured HUMAN selective merge choices > ' + context.task.name; retained = new Map();
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'selected-variant-choices-')); audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => {
    await snapshotBytes();
    const snapshots = await Promise.all([...retained].map(async ([id, path]) => { const bytes = await readFile(path); return { id, path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }));
    if (evidenceRoot) {
      const ledger = join(evidenceRoot, 'case-' + createHash('sha256').update(caseName).digest('hex') + '.json');
      await writeFile(ledger, JSON.stringify({ caseName, fixtureRoot: root, snapshots, fixtureKind: 'inert comparison choices; native start excluded' }, null, 2) + '\n', { flag: 'wx' });
      console.info('AIMUSE_SELECTED_CHOICES_CASE_MANIFEST ' + ledger);
    }
    expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });
  function main() { return projects.getProject(projectId)!; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Selective merge comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function frame(id: string) { const project = main(); return { expectedProject: variantProjectFrame(project), expectedVariant: activeVariantFrame(project.variants[id])! }; }
  async function prepared() {
    const id = (await projects.createBranch(projectId, 'Available proposal')).variantId;
    expect(await projects.applyBranch(id, transaction([{ kind: 'project.rename', name: 'Selected branch name' }, { kind: 'lyrics.set', lyrics: 'Branch-only lyrics' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await snapshotBytes(); return id;
  }
  async function review(id: string): Promise<VariantReview> {
    const owner = main(), packet = frame(id), result = await projects.manageHumanVariants({ action: 'compare', ...packet });
    expect(result.kind).toBe('comparison'); if (result.kind !== 'comparison') throw new Error('Comparison unavailable.');
    return { observedProject: owner, ...packet, comparison: result.comparison };
  }
  async function selected(id: string, selection: { roots: string[]; entities: Array<{ map: string; id: string }> }) {
    return projects.manageHumanVariants({ action: 'merge', ...frame(id), expectedComparison: (await projects.compareBranch(id)).comparisonCapture, selection });
  }
  async function snapshotBytes() {
    const project = projects.getProject(projectId);
    if (project) for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') { const path = projects.getAssetSource(projectId, asset.id); if (path) retained.set(asset.id, path); }
    return Object.fromEntries(await Promise.all([...retained].map(async ([id, path]) => [id, createHash('sha256').update(await readFile(path)).digest('hex')])));
  }
  function internals() { return projects as unknown as { projects: Map<string, AIMuseProject>; branches: Map<string, { current: AIMuseProject }> }; }
  it('[544baseline] exposes complete clean root choices under the same admitted comparison capture', async () => {
    const id = await prepared(), value = await review(id);
    expect(value.comparison.selectiveMergeChoices).toEqual({ version: 1, comparisonCapture: value.comparison.comparisonCapture, roots: ['name', 'lyrics'], entities: [] });
  });
  it('[544baseline] recomputes only remaining clean choices after a partial selected merge', async () => {
    const id = await prepared(); expect(await selected(id, { roots: ['name'], entities: [] })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const value = await review(id); expect(value.comparison.selectiveMergeChoices).toEqual({ version: 1, comparisonCapture: value.comparison.comparisonCapture, roots: ['lyrics'], entities: [] }); expect(main().variants[id].status).toBe('active');
  });
  it('projects actual admitted whole-entity choices with exact names and no private asset material', async () => {
    const id = await prepared(), trackId = main().trackOrder[0], name = 'Actual <script> &🙂 whole track';
    expect(await projects.applyBranch(id, transaction([{ kind: 'track.update', trackId, changes: { name } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const value = await review(id); expect(value.comparison.selectiveMergeChoices!.entities).toEqual([{ map: 'tracks', id: trackId, change: 'changed', label: name }]); expect(JSON.stringify(value.comparison.selectiveMergeChoices)).not.toContain(root);
  });
  it.each(['Main only', 'conflicting', 'converged'] as const)('omits %s content and preserves unrelated clean choices', async mode => {
    const id = await prepared(), operations: ProjectOperation[] = mode === 'Main only' ? [{ kind: 'project.settings.update', changes: { countInBars: 3 } }] : [{ kind: 'lyrics.set', lyrics: mode === 'converged' ? 'Branch-only lyrics' : 'Human conflict' }];
    expect(await projects.apply(transaction(operations), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const value = await review(id); expect(value.comparison.selectiveMergeChoices!.roots).toEqual(mode === 'Main only' ? ['name', 'lyrics'] : ['name']); expect(value.comparison.selectiveMergeChoices!.entities).toEqual([]);
  });
  it('keeps comparison reads detached and produces no project graph journal or snapshot effects', async () => {
    const id = await prepared(), before = structuredClone(main()), branch = await projects.getBranch(id), bytes = await snapshotBytes(), prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendSnapshot');
    const value = await review(id), choices = value.comparison.selectiveMergeChoices!; choices.roots.push('settings'); choices.comparisonCapture.stateSha256 = '0'.repeat(64);
    expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(await snapshotBytes()).toEqual(bytes); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
    const next = await review(id); expect(next.comparison.selectiveMergeChoices!.roots).toEqual(['name', 'lyrics']); expect(next.comparison.selectiveMergeChoices!.comparisonCapture).toEqual(next.comparison.comparisonCapture);
  });
  it.each(['project replaced', 'Main revision', 'branch content', 'snapshot binding'] as const)('refuses stale %s before exposing comparison choices', async mode => {
    const id = await prepared(), original = projects.compareBranch.bind(projects), prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendSnapshot');
    vi.spyOn(projects, 'compareBranch').mockImplementationOnce(async target => {
      const comparison = await original(target);
      if (mode === 'project replaced') internals().projects.set(projectId, { ...structuredClone(main()), name: 'Same-frame reopened Main content' });
      if (mode === 'Main revision') internals().projects.set(projectId, { ...main(), revision: main().revision + 1 });
      if (mode === 'branch content') { const branch = internals().branches.get(id)!; internals().branches.set(id, { ...branch, current: { ...structuredClone(branch.current), lyrics: 'Late proposal drift' } }); }
      if (mode === 'snapshot binding') { const owner = main(); owner.variants[id].snapshotAssetId = 'changed-binding'; internals().projects.set(projectId, owner); }
      return comparison;
    });
    expect(await projects.manageHumanVariants({ action: 'compare', ...frame(id) })).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });
  it('uses an explicit captured model choice to install only one root and demands a fresh remaining review', async () => {
    const api = await modelApi(), id = await prepared(), value = await review(id), before = value.observedProject, bytes = await snapshotBytes();
    const capture = api.captureSelectiveVariantMergeDraft(value, before, before.variants[id])!;
    expect(capture.frame.selection).toBeUndefined();
    const packet = api.selectiveVariantMergeDraft(capture, value, before, before.variants[id], { roots: ['name'], entities: [] });
    expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(main()).toMatchObject({ name: 'Selected branch name', lyrics: before.lyrics, variants: { [id]: { status: 'active' } } }); expect(await snapshotBytes()).toEqual(bytes);
    expect(api.currentSelectiveVariantMergeDraft(capture, value, main(), main().variants[id])).toBe(false);
    const next = await review(id); expect(next.comparison.selectiveMergeChoices!.roots).toEqual(['lyrics']);
    const owner = next.observedProject, remaining = api.captureSelectiveVariantMergeDraft(next, owner, owner.variants[id])!;
    expect(api.selectiveVariantMergeDraft(remaining, next, owner, owner.variants[id], { roots: ['lyrics'], entities: [] }).selection).toEqual({ roots: ['lyrics'], entities: [] });
  });
  it('keeps an empty eligible review read-only after all clean choices are individually merged', async () => {
    const api = await modelApi(), id = await prepared(); expect(await selected(id, { roots: ['name', 'lyrics'], entities: [] })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const value = await review(id), owner = value.observedProject, capture = api.captureSelectiveVariantMergeDraft(value, owner, owner.variants[id])!;
    expect(value.comparison.selectiveMergeChoices).toMatchObject({ roots: [], entities: [] }); expect(capture).toBeDefined();
    expect(() => api.selectiveVariantMergeDraft(capture, value, owner, owner.variants[id], { roots: [], entities: [] })).toThrow('Choose explicit');
  });
});
