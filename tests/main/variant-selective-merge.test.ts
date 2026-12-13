import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

const choice = (roots: string[] = ['name'], entities: Array<{ map: string; id: string }> = []) => ({ roots, entities });
const malformed: Array<[string, unknown]> = [
  ['empty', choice([])], ['duplicate roots', choice(['name', 'name'])],
  ['unknown root', choice(['assets'])], ['missing roots', { entities: [] }],
  ['missing entities', { roots: ['name'] }], ['extra authority', { ...choice(), actor: HUMAN_ACTOR }],
  ['protected map', choice([], [{ map: 'variants', id: 'target' }])],
  ['unknown map', choice([], [{ map: 'made-up', id: 'target' }])],
  ['duplicate entity', choice([], [{ map: 'tracks', id: 'same' }, { map: 'tracks', id: 'same' }])],
  ['empty entity ID', choice([], [{ map: 'tracks', id: '' }])],
  ['overlong entity ID', choice([], [{ map: 'tracks', id: 'x'.repeat(241) }])],
  ['extra entity field', { roots: [], entities: [{ map: 'tracks', id: 'target', overwrite: true }] }],
];

describe('selected variant merge planner', () => {
  async function planner() { return import('../../src/common/variant-selective-merge'); }
  function sides() { const base = createProject('song', 'Base'); return { base, main: structuredClone(base), proposed: structuredClone(base) }; }
  function marker(project: AIMuseProject) {
    const value = { ...entityBase('marker', HUMAN_ACTOR), kind: 'marker' as const, name: 'Full original marker', color: '', tick: 40 };
    project.markers[value.id] = value; project.markerOrder.push(value.id); return value;
  }
  it.each(malformed)('refuses malformed %s selection before composing content', async (_name, value) => {
    const api = await planner(), { base, main, proposed } = sides(); proposed.name = 'Proposal';
    const before = structuredClone({ base, main, proposed });
    expect(api.VariantMergeSelectionSchema.safeParse(value).success).toBe(false);
    expect(api.planSelectedVariantMerge(base, main, proposed, value, HUMAN_ACTOR, nowIso())).toMatchObject({ status: 'conflict', conflicts: ['selection'] });
    expect({ base, main, proposed }).toEqual(before);
  });
  it('changes one explicit root and preserves conflicting unselected roots and every input', async () => {
    const api = await planner(), { base, main, proposed } = sides(); proposed.name = 'Exact <script> 🙂 name'; proposed.lyrics = 'Branch lyrics'; main.lyrics = 'Human lyrics';
    const before = structuredClone({ base, main, proposed }), result = api.planSelectedVariantMerge(base, main, proposed, choice(), HUMAN_ACTOR, nowIso());
    expect(result.status).toBe('ready'); if (result.status !== 'ready') throw new Error(result.message);
    expect(result.project).toEqual({ ...main, name: proposed.name }); result.project.settings.metronomeEnabled = !main.settings.metronomeEnabled;
    expect({ base, main, proposed }).toEqual(before);
  });
  it('selects the complete settings root without merging unrelated lyrics', async () => {
    const api = await planner(), { base, main, proposed } = sides(); proposed.settings.countInBars = 3; proposed.settings.metronomeEnabled = !base.settings.metronomeEnabled; proposed.lyrics = 'Not selected';
    const result = api.planSelectedVariantMerge(base, main, proposed, choice(['settings']), HUMAN_ACTOR, nowIso());
    expect(result).toMatchObject({ status: 'ready', project: { settings: proposed.settings, lyrics: main.lyrics } });
  });
  it.each(['unchanged', 'converged', 'conflicting'] as const)('refuses a selected %s root without a fallback merge', async mode => {
    const api = await planner(), { base, main, proposed } = sides();
    if (mode !== 'unchanged') proposed.name = 'Proposal';
    if (mode === 'converged') main.name = proposed.name;
    if (mode === 'conflicting') main.name = 'Human';
    const before = structuredClone(main); expect(api.planSelectedVariantMerge(base, main, proposed, choice(), HUMAN_ACTOR, nowIso())).toMatchObject({ status: 'conflict', conflicts: ['name'] }); expect(main).toEqual(before);
  });
  it('merges one complete existing entity with human metadata and preserves peers', async () => {
    const api = await planner(), { base, main, proposed } = sides(), id = base.trackOrder[0], at = nowIso();
    proposed.tracks[id].name = 'Selected master'; main.lyrics = 'Independent Main content';
    const result = api.planSelectedVariantMerge(base, main, proposed, choice([], [{ map: 'tracks', id }]), HUMAN_ACTOR, at);
    expect(result.status).toBe('ready'); if (result.status !== 'ready') throw new Error(result.message);
    expect(result.project.tracks[id]).toEqual({ ...proposed.tracks[id], revision: main.tracks[id].revision + 1, updatedAt: at, updatedBy: HUMAN_ACTOR.id }); expect(result.project.lyrics).toBe(main.lyrics); expect(result.project.trackOrder).toEqual(main.trackOrder);
  });
  it('refuses whole-entity conflict even when the edited scalar differs', async () => {
    const api = await planner(), { base, main, proposed } = sides(), id = base.trackOrder[0]; proposed.tracks[id].name = 'Branch name'; main.tracks[id].pan = 0.25;
    expect(api.planSelectedVariantMerge(base, main, proposed, choice([], [{ map: 'tracks', id }]), HUMAN_ACTOR, nowIso())).toMatchObject({ status: 'conflict', conflicts: ['tracks.' + id] });
  });
  it('omits entity update metadata from equality while retaining nested dictionary keys', async () => {
    const api = await planner(), original = { ...entityBase('device', HUMAN_ACTOR), parameters: { revision: { value: 1 }, updatedAt: { value: 2 }, updatedBy: { value: 3 } } };
    expect(api.sameVariantMergeContent(original, { ...original, revision: original.revision + 1, updatedAt: nowIso() })).toBe(true);
    for (const key of ['revision', 'updatedAt', 'updatedBy']) expect(api.sameVariantMergeContent(original, { ...original, parameters: { ...original.parameters, [key]: { value: 9 } } })).toBe(false);
  });
  it('does not admit inherited map targets', async () => {
    const api = await planner(), { base, main, proposed } = sides(); proposed.name = 'Unselected';
    expect(api.planSelectedVariantMerge(base, main, proposed, choice([], [{ map: 'markers', id: 'toString' }]), HUMAN_ACTOR, nowIso())).toMatchObject({ status: 'conflict', conflicts: ['markers.toString'] });
  });
  it.each(['add', 'remove'] as const)('requires related marker ordering for selected %s and accepts the complete explicit dependency set', async operation => {
    const api = await planner(), { base, main, proposed } = sides(); let id: string;
    if (operation === 'add') id = marker(proposed).id;
    else { id = marker(base).id; Object.assign(main, structuredClone(base)); Object.assign(proposed, structuredClone(base)); delete proposed.markers[id]; proposed.markerOrder = []; }
    const entities = [{ map: 'markers', id }];
    expect(api.planSelectedVariantMerge(base, main, proposed, choice([], entities), HUMAN_ACTOR, nowIso())).toMatchObject({ status: 'conflict', conflicts: ['dependencies'] });
    const result = api.planSelectedVariantMerge(base, main, proposed, choice(['markerOrder'], entities), HUMAN_ACTOR, nowIso());
    expect(result).toMatchObject({ status: 'ready', project: { markers: proposed.markers, markerOrder: proposed.markerOrder } });
  });
});

describe('selected HUMAN variant merge', () => {
  let root: string, projectId: string, caseName: string, audio: AudioEngineController, journal: RecoveryJournal, projects: ProjectService;
  let retained: Map<string, string>;
  const evidenceRoot = process.env.AIMUSE_SELECTED_VARIANT_MERGE_EVIDENCE_DIR;
  beforeEach(async context => {
    caseName = 'selected HUMAN variant merge > ' + context.task.name; retained = new Map();
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'selected-variant-merge-')); audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => {
    await snapshotBytes();
    const snapshots = await Promise.all([...retained].map(async ([id, path]) => { const bytes = await readFile(path); return { id, path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }));
    if (evidenceRoot) {
      const ledger = join(evidenceRoot, 'case-' + createHash('sha256').update(caseName).digest('hex') + '.json');
      await writeFile(ledger, JSON.stringify({ caseName, fixtureRoot: root, snapshots, fixtureKind: 'inert selected merge; native start excluded' }, null, 2) + '\n', { flag: 'wx' });
      console.info('AIMUSE_SELECTED_MERGE_CASE_MANIFEST ' + ledger);
    }
    expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });
  function main() { return projects.getProject(projectId)!; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Selected variant merge fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function manage(value: unknown) { return projects.manageHumanVariants(value); }
  function frame(id: string) {
    const project = main(), variant = project.variants[id];
    return { action: 'merge', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId: id, createdAt: variant.createdAt, revision: variant.revision, status: variant.status, baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } };
  }
  async function packet(id: string, selection = choice()) { return { ...frame(id), expectedComparison: (await projects.compareBranch(id)).comparisonCapture, selection }; }
  async function prepared() {
    const id = (await projects.createBranch(projectId, 'Available proposal')).variantId;
    expect(await projects.applyBranch(id, transaction([{ kind: 'project.rename', name: 'Selected branch name' }, { kind: 'lyrics.set', lyrics: 'Branch-only lyrics' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await snapshotBytes(); return id;
  }
  async function snapshotBytes() {
    const project = projects.getProject(projectId);
    if (project) for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') { const path = projects.getAssetSource(projectId, asset.id); if (path) retained.set(asset.id, path); }
    return Object.fromEntries(await Promise.all([...retained].map(async ([id, path]) => [id, createHash('sha256').update(await readFile(path)).digest('hex')])));
  }
  function internals() { return projects as unknown as { projects: Map<string, AIMuseProject>; branches: Map<string, unknown>; mutateProject<T>(id: string, action: () => Promise<T>): Promise<T> }; }
  async function refuse(value: unknown) {
    const before = main(), bytes = await snapshotBytes(), prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendSnapshot');
    expect(await manage(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(before); expect(await snapshotBytes()).toEqual(bytes); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  }
  it('[543baseline] admits only the explicit strict selected merge packet', async () => {
    const id = await prepared(), value = await packet(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
  });
  it('[543baseline] installs one root despite unselected conflict and leaves the proposal active', async () => {
    const id = await prepared(); expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: 'Current Main lyrics' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = main(), proposal = await projects.getBranch(id), bytes = await snapshotBytes();
    expect(await manage(await packet(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(main()).toMatchObject({ name: 'Selected branch name', lyrics: before.lyrics, variants: { [id]: { status: 'active', snapshotAssetId: before.variants[id].snapshotAssetId } } }); expect(await projects.getBranch(id)).toEqual(proposal); expect(await snapshotBytes()).toEqual(bytes);
  });
  it('retains whole-root selected content and ordinary Undo Redo without retiring the branch cache', async () => {
    const id = await prepared(), before = main(), proposal = await projects.getBranch(id), bytes = await snapshotBytes(), cached = internals().branches.get(id);
    expect(await manage(await packet(id, choice(['name', 'lyrics'])))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(main()).toMatchObject({ name: proposal!.name, lyrics: proposal!.lyrics, variants: { [id]: { status: 'active', updatedBy: HUMAN_ACTOR.id } } }); expect(internals().branches.get(id)).toBe(cached);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(main()).toMatchObject({ name: before.name, lyrics: before.lyrics, variants: { [id]: { status: 'active' } } });
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(main().name).toBe(proposal!.name); expect(await projects.getBranch(id)).toEqual(proposal); expect(await snapshotBytes()).toEqual(bytes);
  });
  it('uses a fresh comparison to install the remaining proposal after an earlier selection', async () => {
    const id = await prepared(), stale = await packet(id); expect(await manage(stale)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); await refuse(stale);
    expect(await manage(await packet(id, choice(['lyrics'])))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(main()).toMatchObject({ name: 'Selected branch name', lyrics: 'Branch-only lyrics', variants: { [id]: { status: 'active' } } });
  });
  it('installs one selected whole entity while retaining unselected proposal roots', async () => {
    const id = await prepared(), trackId = main().trackOrder[0]; expect(await projects.applyBranch(id, transaction([{ kind: 'track.update', trackId, changes: { name: 'Selected track' } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = main(), bytes = await snapshotBytes(); expect(await manage(await packet(id, choice([], [{ map: 'tracks', id: trackId }])))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(main().tracks[trackId]).toMatchObject({ name: 'Selected track', createdBy: before.tracks[trackId].createdBy, updatedBy: HUMAN_ACTOR.id, revision: before.tracks[trackId].revision + 1 }); expect(main().name).toBe(before.name); expect(main().lyrics).toBe(before.lyrics); expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(malformed)('rejects malformed %s packet before selected producers', async (_name, selection) => { const id = await prepared(); await refuse({ ...await packet(id), selection }); });
  it.each(['actor', 'operations'] as const)('rejects caller %s authority on selected merge', async field => { const id = await prepared(); await refuse({ ...await packet(id), [field]: field === 'actor' ? HUMAN_ACTOR : [] }); });
  it('refuses selected conflict atomically before graph and journal effects', async () => {
    const id = await prepared(); expect(await projects.apply(transaction([{ kind: 'project.rename', name: 'Main conflict' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); await refuse(await packet(id, choice(['name', 'lyrics'])));
  });
  it.each(['Main', 'branch'] as const)('retires a reviewed selection after owner replacement in the held %s lane', async lane => {
    const id = await prepared(), value = await packet(id), before = main(); let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const first = internals().mutateProject(lane === 'Main' ? projectId : 'branch:' + id, async () => { entered(); await held; }); await started;
    const pending = manage(value); try { internals().projects.set(projectId, structuredClone(before)); } finally { release(); } await first;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before);
  });
  it('detaches caller selection and comparison before waiting in the branch lane', async () => {
    const id = await prepared(), value = await packet(id); let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const first = internals().mutateProject('branch:' + id, async () => { entered(); await held; }); await started; const pending = manage(value);
    try { value.selection.roots[0] = 'lyrics'; value.expectedComparison.stateSha256 = '0'.repeat(64); } finally { release(); } await first;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(main().name).toBe('Selected branch name'); expect(main().lyrics).not.toBe('Branch-only lyrics');
  });
  it('aborts prepared selected content after late owner replacement', async () => {
    const id = await prepared(), before = main(), bytes = await snapshotBytes(), value = await packet(id); let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; }), original = audio.prepareProject.bind(audio);
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { entered(); await held; return original(project); });
    const abort = vi.spyOn(audio, 'abortPreparedProject'), append = vi.spyOn(journal, 'appendSnapshot'), commit = vi.spyOn(audio, 'commitPreparedProject'); const pending = manage(value); await started;
    try { internals().projects.set(projectId, structuredClone(before)); } finally { release(); }
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(abort).toHaveBeenCalledTimes(1); expect(append).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled(); expect(main()).toEqual(before); expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['graph', 'journal'] as const)('retains Main and available proposals after failed %s installation', async failure => {
    const id = await prepared(), before = main(), proposal = await projects.getBranch(id), bytes = await snapshotBytes(), value = await packet(id);
    if (failure === 'graph') vi.spyOn(audio, 'prepareProject').mockRejectedValueOnce(new Error('Fixture graph failure.'));
    else vi.spyOn(journal, 'appendSnapshot').mockRejectedValueOnce(new Error('Fixture journal failure.'));
    expect(await manage(value)).toMatchObject({ kind: 'edit', result: { status: 'engine-error' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(proposal); expect(await snapshotBytes()).toEqual(bytes);
  });
});
