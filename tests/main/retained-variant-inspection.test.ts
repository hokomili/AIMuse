import { isFixtureChild } from '../fixtures/owned-source-root';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createProject, migrateProject, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import type { RetainedVariantInspection, RetainedVariantInspectionRequest, RetainedVariantInspectionResponse } from '../../src/common/retained-variant-inspection';
type Feature = typeof import('../../src/common/retained-variant-inspection');
const modules = import.meta.glob<Feature>('../../src/common/retained-variant-inspection.ts', { eager: true });
const feature = () => { const value = Object.values(modules)[0]; if (!value) throw new Error('Retained inspection Common feature is absent.'); return value; };
const reader = vi.hoisted(() => ({ calls: [] as string[], before: undefined as undefined | ((path: string) => Promise<void>) }));
vi.mock('../../src/main/read-project-snapshot', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/main/read-project-snapshot')>();
  return { ...actual, readProjectSnapshot: async (...args: Parameters<typeof actual.readProjectSnapshot>) => {
    reader.calls.push(args[0]); await reader.before?.(args[0]); return actual.readProjectSnapshot(...args);
  } };
});
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const clone = <T,>(value: T): T => structuredClone(value);
type Internals = {
  projects: Map<string, AIMuseProject>; branches: Map<string, unknown>; operationIds: Map<string, unknown>; histories: Map<string, unknown>;
  assetSources: Map<string, string>; mutationTails: Map<string, unknown>;
  mutateProject<T>(id: string, work: () => Promise<T>): Promise<T>;
};
let states: string, counter = 0;
const caseIndex: { title: string; subjects: { path: string; bytes: number; sha256: string } }[] = [];
const meta = async (path: string) => { const bytes = await readFile(path); return { path, bytes: bytes.length, sha256: hash(bytes) }; };
beforeAll(async () => {
  states = process.env.AIMUSE_RETAINED_VARIANT_INSPECTION_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-retained-inspection-'));
  await mkdir(states, { recursive: true });
});
afterAll(async () => { await writeFile(join(states, 'case-index.json'), JSON.stringify({ cases: caseIndex }, null, 2) + '\n', { flag: 'wx' }); });

describe('registered inactive variant inspection', () => {
  let root: string, title: string, projects: ProjectService, projectId: string, audio: AudioEngineController, journal: RecoveryJournal, trace: TransactionTraceStore;
  let known: Set<string>, absent: Set<string>, pending: Promise<unknown>[], releases: (() => void)[], live: boolean;
  let attempts: unknown[], changes: unknown[], beforeCounts: Record<string, number> | undefined, ordinal: number;
  const internals = () => projects as unknown as Internals;
  const main = () => projects.getProject(projectId)!;
  const mutable = () => { if (!live) throw new Error('Fixture owner is retired.'); return internals().projects.get(projectId)!; };
  const counts = () => ({
    start: vi.mocked(audio.start).mock.calls.length, prepare: vi.mocked(audio.prepareProject).mock.calls.length,
    commitGraph: vi.mocked(audio.commitPreparedProject).mock.calls.length, abortGraph: vi.mocked(audio.abortPreparedProject).mock.calls.length,
    synchronize: vi.mocked(audio.synchronizeProject).mock.calls.length, clear: vi.mocked(audio.clearProject).mock.calls.length,
    append: vi.mocked(journal.appendTransaction).mock.calls.length, snapshot: vi.mocked(journal.appendSnapshot).mock.calls.length,
    compact: vi.mocked(journal.compact).mock.calls.length, remove: vi.mocked(journal.remove).mock.calls.length, trace: vi.mocked(trace.append).mock.calls.length,
  });
  const mark = () => { beforeCounts = counts(); reader.calls = []; };
  const noEffects = () => { expect(counts()).toEqual(beforeCounts); expect(audio.start).not.toHaveBeenCalled(); };
  const tracked = <T,>(promise: Promise<T>) => { pending.push(promise); return promise; };
  const transaction = (operations: ProjectOperation[], id = projectId): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: id, actor: HUMAN_ACTOR, label: 'Retained inspection setup', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  async function snapshots() {
    for (const project of projects.getProjects()) for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') {
      const path = projects.getAssetSource(project.id, asset.id); if (path) { expect(isFixtureChild(root, path)).toBe(true); known.add(path); }
    }
  }
  const storedBytes = async () => {
    await snapshots(); const rows: { path: string; bytes: number; sha256: string }[] = [];
    for (const path of known) { try { rows.push(await meta(path)); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; absent.add(path); } }
    return rows;
  };
  const inspect = (value: unknown) => {
    if (!live) throw new Error('Fixture owner is retired.');
    const input = clone(value), method = (projects as unknown as { inspectRetainedVariant(value: unknown): Promise<RetainedVariantInspectionResponse> }).inspectRetainedVariant;
    const promise = method.call(projects, value).then(result => { attempts.push({ input, result: clone(result) }); return result; });
    return tracked(promise);
  };
  const capture = (id: string) => feature().captureRetainedVariantInspectionRequest(main(), id);
  const successful = (response: RetainedVariantInspectionResponse): RetainedVariantInspection => { expect(response.ok).toBe(true); if (!response.ok) throw new Error(response.message); return response.inspection; };
  function holdRead() {
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    let once = false; reader.before = async () => { if (!once) { once = true; enter(); await gate; } }; releases.push(release); return { entered, release };
  }
  async function ready(status: 'merged' | 'discarded' = 'discarded', layout: 'recorded' | 'same' | 'omitted' | 'undefined' = 'recorded') {
    const { variantId } = await projects.createBranch(projectId, 'Retained proposal <literal> \u00e9');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Recorded proposal \u00e9 <literal>' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([{ kind: 'variant.update', variantId, changes: { status } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await snapshots();
    const frozen = internals().projects.get(projectId)!, writable = clone(frozen);
    expect(writable).toEqual(frozen); expect(JSON.stringify(writable)).toBe(JSON.stringify(frozen));
    internals().projects.set(projectId, writable);
    changes.push({ kind: 'Fixture-only equal writable Main replacement before request capture; enables raw in-place fault injection without changing production freeze policy.', previousFrozen: Object.isFrozen(frozen) });
    if (layout !== 'recorded') {
      const record = mutable().variants[variantId];
      if (layout === 'same') record.snapshotAssetId = mutable().checkpoints[record.baseCheckpointId].snapshotAssetId;
      if (layout === 'omitted') delete record.snapshotAssetId;
      if (layout === 'undefined') record.snapshotAssetId = undefined;
      changes.push({ kind: 'explicit optional-reference fixture', layout, hasOwn: Object.hasOwn(record, 'snapshotAssetId') });
    }
    return variantId;
  }
  async function changeSnapshot(id: string, role: 'base' | 'variant', edit: (project: AIMuseProject) => void) {
    const project = mutable(), record = project.variants[id], assetId = role === 'base' ? project.checkpoints[record.baseCheckpointId].snapshotAssetId : record.snapshotAssetId!;
    const path = projects.getAssetSource(projectId, assetId)!; known.add(path);
    const bytes = await readFile(path), backup = join(root, 'original-snapshot-' + (++ordinal) + '.json'); await writeFile(backup, bytes, { flag: 'wx' }); known.add(backup);
    const data = JSON.parse(bytes.toString()) as AIMuseProject; edit(data);
    const next = Buffer.from(JSON.stringify(data) + '\n'); await writeFile(path, next);
    project.assets[assetId].byteLength = next.length; project.assets[assetId].sha256 = hash(next);
    changes.push({ kind: 'owned snapshot fixture substitution', role, path, before: hash(bytes), after: hash(next) });
  }
  beforeEach(async context => {
    title = context.task.name; root = join(states, 'case-' + (++counter)); await mkdir(root);
    known = new Set(); absent = new Set(); pending = []; releases = []; attempts = []; changes = []; beforeCounts = undefined; ordinal = 0; live = true; reader.calls = []; reader.before = undefined;
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native startup is outside this isolated Source fixture.'));
    vi.spyOn(audio, 'prepareProject').mockImplementation(async project => ({ graphRevision: project.revision }));
    vi.spyOn(audio, 'commitPreparedProject').mockImplementation(async project => ({ graphRevision: project?.revision ?? 0 }));
    vi.spyOn(audio, 'abortPreparedProject').mockResolvedValue();
    vi.spyOn(audio, 'synchronizeProject').mockImplementation(async project => ({ graphRevision: project.revision }));
    vi.spyOn(audio, 'clearProject').mockResolvedValue();
    journal = new RecoveryJournal(join(root, 'recovery'));
    vi.spyOn(journal, 'recover').mockResolvedValue([]); vi.spyOn(journal, 'appendTransaction').mockResolvedValue();
    vi.spyOn(journal, 'appendSnapshot').mockResolvedValue(); vi.spyOn(journal, 'compact').mockResolvedValue(); vi.spyOn(journal, 'remove').mockResolvedValue();
    trace = new TransactionTraceStore(join(root, 'trace')); vi.spyOn(trace, 'append').mockResolvedValue();
    projects = new ProjectService({ appVersion: 'source-fixture', checkpointRoot: join(root, 'checkpoints'), journal, trace, audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => {
    live = false; reader.before = undefined; for (const release of releases) release(); await Promise.allSettled(pending);
    const files = await storedBytes(), effect = counts();
    const documents = {
      'input.json': { title, root, fixtureChanges: changes, qualification: 'Actual ProjectService/canonical snapshot creation and strict recorded reads. Inert graph/journal/trace adapters; native startup forbidden. All recorded snapshots are owned isolated files; injected state/reference/file substitutions are labelled, not native/real-profile acceptance.' },
      'result.json': { attempts, currentMain: projects.getProject(projectId), readerCalls: reader.calls, branchCacheKeys: [...internals().branches.keys()], operationMapKeys: [...internals().operationIds.keys()] },
      'effects.json': { beforeCounts, finalCounts: effect, targetEffectsEqual: beforeCounts ? JSON.stringify(beforeCounts) === JSON.stringify(effect) : undefined, noNativeStart: effect.start === 0, audioStartCount: effect.start, mcpInstantiated: false, pendingTracked: pending.length },
    };
    for (const [name, value] of Object.entries(documents)) { const path = join(root, name); await writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); files.push(await meta(path)); }
    const subjects = join(root, 'subjects.json'); await writeFile(subjects, JSON.stringify({ title, subjects: files, absent: [...absent] }, null, 2) + '\n', { flag: 'wx' }); caseIndex.push({ title, subjects: await meta(subjects) });
    expect(audio.start).not.toHaveBeenCalled(); vi.restoreAllMocks();
  });

  it('[670 baseline] exposes the separate strict retained-inspection schema', () => { expect(Object.values(modules)[0]?.RetainedVariantInspectionRequestSchema?.parse).toBeTypeOf('function'); });
  it('[670 baseline] exposes the independent ProjectService inspection method', () => { expect((projects as unknown as Record<string, unknown>).inspectRetainedVariant).toBeTypeOf('function'); });

  it.each(['merged', 'discarded'] as const)('inspects %s snapshots against captured current Main without effects or active cache changes', async status => {
    const id = await ready(status), request = await capture(id), before = main(), bytes = await storedBytes();
    const branches = new Map(internals().branches), operations = new Map(internals().operationIds), histories = JSON.stringify([...internals().histories]);
    mark(); const result = successful(await inspect(request));
    expect(result.record).toEqual(before.variants[id]); expect(result.main).toMatchObject({ projectId, name: 'New Song', revision: before.revision, createdAt: before.createdAt });
    expect(result.base.name).toBe('New Song'); expect(result.variant.name).toBe('Recorded proposal \u00e9 <literal>'); expect(result.variant.source).toBe('recorded-snapshot');
    expect(result.comparison.textChanges?.name).toEqual({ base: 'New Song', main: 'New Song', variant: 'Recorded proposal \u00e9 <literal>' });
    expect(result.coverage.unrepresented.join(' ')).toContain('current file availability');
    expect(main()).toEqual(before); expect(await storedBytes()).toEqual(bytes); expect(internals().branches).toEqual(branches); expect(internals().operationIds).toEqual(operations); expect(JSON.stringify([...internals().histories])).toBe(histories);
    expect(reader.calls).toHaveLength(2); expect(internals().mutationTails.size).toBe(0); noEffects();
  });
  it.each(['recorded', 'same', 'omitted', 'undefined'] as const)('preserves the explicit %s snapshot-reference meaning', async layout => {
    const id = await ready('merged', layout), request = await capture(id); mark(); const result = successful(await inspect(request));
    expect(result.variant.source).toBe(layout === 'omitted' || layout === 'undefined' ? 'base-fallback' : 'recorded-snapshot');
    if (layout !== 'recorded') { expect(result.variant.assetId).toBe(result.base.assetId); expect(result.comparison.textChanges).toEqual({}); expect(Object.values(result.comparison.changes).every(count => count.added + count.removed + count.changed === 0)).toBe(true); }
    noEffects();
  });
  it('accepts different valid historical revisions and retains original timestamps separately from Main capture time', async () => {
    const id = await ready();
    await changeSnapshot(id, 'base', project => { project.revision = 37; project.updatedAt = '2020-01-02T03:04:05.000Z'; });
    await changeSnapshot(id, 'variant', project => { project.revision = 83; project.updatedAt = '2021-02-03T04:05:06.000Z'; });
    const request = await capture(id), start = Date.now(); mark(); const result = successful(await inspect(request));
    expect(result.base).toMatchObject({ revision: 37, updatedAt: '2020-01-02T03:04:05.000Z' }); expect(result.variant).toMatchObject({ revision: 83, updatedAt: '2021-02-03T04:05:06.000Z' });
    expect(result.main.revision).toBe(main().revision); expect(Date.parse(result.main.capturedAt)).toBeGreaterThanOrEqual(start); noEffects();
  });
  it('freezes the observed request before the asynchronous browser-compatible digest completes', async () => {
    const id = await ready(), observed = main(), json = JSON.stringify(observed), original = clone(observed.variants[id]);
    mark(); const promise = feature().captureRetainedVariantInspectionRequest(observed, id); observed.name = 'Changed caller copy'; observed.variants[id].name = 'Changed caller record';
    const request = await promise; expect(request.expectedMainSha256).toBe(hash(json)); expect(request.expectedVariant).toEqual(original); successful(await inspect(request)); noEffects();
  });
  it('detaches caller packets while queued and every returned diagnostic from stored state and later inspection', async () => {
    const id = await ready(), request = await capture(id);
    let release!: () => void, enter!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { enter = resolve; });
    releases.push(release); const blocker = tracked(internals().mutateProject(projectId, async () => { enter(); await gate; })); await entered;
    mark(); const call = inspect(request); request.expectedVariant.name = 'Mutated submitted object'; request.expectedMainSha256 = '0'.repeat(64); release(); await blocker;
    const result = successful(await call), original = main().variants[id].name; result.record.name = 'Mutated returned record'; result.comparison.textChanges!.name!.variant = 'Mutated returned diagnostic'; result.coverage.represented.length = 0;
    const again = successful(await inspect(await capture(id))); expect(again.record.name).toBe(original); expect(again.comparison.textChanges?.name?.variant).toBe('Recorded proposal \u00e9 <literal>'); expect(again.coverage.represented.length).toBeGreaterThan(0); noEffects();
  });
  const invalidPackets: [string, (request: RetainedVariantInspectionRequest) => unknown][] = [
    ['extra action', request => ({ ...request, action: 'compare' })],
    ['actor authority', request => ({ ...request, actor: HUMAN_ACTOR })],
    ['malformed fingerprint', request => ({ ...request, expectedMainSha256: 'bad' })],
    ['active record', request => ({ ...request, expectedVariant: { ...request.expectedVariant, status: 'active' } })],
    ['partial record', request => ({ ...request, expectedVariant: { id: request.expectedVariant.id, status: 'discarded' } })],
    ['old comparison', request => ({ ...request, expectedComparison: { version: 1 } })],
    ['arbitrary path', request => ({ ...request, path: '/PRIVATE/outside-snapshot' })],
    ['missing fingerprint', request => { const packet = clone(request) as Partial<RetainedVariantInspectionRequest>; delete packet.expectedMainSha256; return packet; }],
  ];
  it.each(invalidPackets)('refuses %s packets without snapshot reads or effects', async (_label, mutate) => {
    const id = await ready(), request = await capture(id), bytes = await storedBytes(), before = main(); mark();
    expect(await inspect(mutate(request))).toMatchObject({ ok: false, code: 'invalid' }); expect(reader.calls).toEqual([]); expect(main()).toEqual(before); expect(await storedBytes()).toEqual(bytes); noEffects();
  });
  it('rejects a same-revision Main change before admission using the full observation fingerprint', async () => {
    const id = await ready(), request = await capture(id); mutable().lyrics = 'Same numeric revision, different complete Main'; changes.push({ kind: 'pre-admission Main-only injected drift' }); mark();
    expect(await inspect(request)).toMatchObject({ ok: false, code: 'conflict' }); expect(reader.calls).toEqual([]); noEffects();
  });
  it('refuses an unknown variant in the named owner without looking in another open project', async () => {
    const id = await ready(), request = await capture(id), other = main(); other.id = 'another-project';
    delete mutable().variants[id]; internals().projects.set(other.id, other);
    request.expectedMainSha256 = hash(JSON.stringify(main())); changes.push({ kind: 'other open project only owns the same variant id', other: other.id }); mark();
    expect(await inspect(request)).toMatchObject({ ok: false, code: 'conflict' }); expect(reader.calls).toEqual([]); noEffects();
  });
  it.each(['missing variant reference', 'missing checkpoint', 'checkpoint key alias', 'asset key alias'] as const)('fails honestly for %s without substituting Base', async fault => {
    const id = await ready(), project = mutable(), record = project.variants[id], checkpoint = project.checkpoints[record.baseCheckpointId], asset = project.assets[checkpoint.snapshotAssetId];
    if (fault === 'missing variant reference') record.snapshotAssetId = 'explicit-unavailable-snapshot';
    if (fault === 'missing checkpoint') delete project.checkpoints[record.baseCheckpointId];
    if (fault === 'checkpoint key alias') checkpoint.id = 'different-checkpoint-id';
    if (fault === 'asset key alias') asset.id = 'different-asset-id';
    changes.push({ kind: 'current recorded-reference fault', fault }); const request = await capture(id); mark();
    expect(await inspect(request)).toMatchObject({ ok: false, code: 'unavailable' }); expect(reader.calls).toEqual([]); noEffects();
  });
  it('rejects a variant map key that does not equal its recorded identity', async () => {
    const id = await ready(), request = await capture(id); mutable().variants[id].id = 'another-record-identity'; request.expectedMainSha256 = hash(JSON.stringify(main())); mark();
    expect(await inspect(request)).toMatchObject({ ok: false, code: 'conflict' }); expect(reader.calls).toEqual([]); noEffects();
  });
  it('does not admit inspection payloads or inactive identities through existing edit, merge or discard routes', async () => {
    const id = await ready(), request = await capture(id); mark(); const response = await inspect(request), result = successful(response);
    expect(await projects.manageHumanVariants(response)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(await projects.manageHumanVariants({ ...request, action: 'rename', name: 'Forged rename' })).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(await projects.mergeBranch(id, HUMAN_ACTOR, result as never)).toMatchObject({ status: 'conflict' });
    expect(await projects.discardBranch(id, HUMAN_ACTOR)).toMatchObject({ status: 'conflict' }); noEffects();
  });
  it('keeps successful responses strict and excludes mutation captures, choices and editing contexts', async () => {
    const id = await ready(); mark(); const result = successful(await inspect(await capture(id))), schema = feature().RetainedVariantInspectionSchema;
    expect(result.comparison).not.toHaveProperty('comparisonCapture'); expect(result.comparison).not.toHaveProperty('selectiveMergeChoices'); expect(result.comparison).not.toHaveProperty('variantTrackCreationContext');
    for (const field of ['comparisonCapture', 'selectiveMergeChoices', 'variantTrackCreationContext']) expect(schema.safeParse({ ...result, comparison: { ...result.comparison, [field]: {} } }).success).toBe(false);
    expect(schema.safeParse({ ...result, action: 'merge' }).success).toBe(false); noEffects();
  });

  const lateDrifts: [string, (id: string) => void | Promise<void>][] = [
    ['same-revision Main lyrics', () => { mutable().lyrics = 'Late Main only'; }],
    ['same-ID owner replacement', () => { internals().projects.set(projectId, clone(main())); }],
    ['record removal', id => { delete mutable().variants[id]; }],
    ['reactivation', id => { mutable().variants[id].status = 'active'; }],
    ['other inactive status', id => { mutable().variants[id].status = 'merged'; }],
    ['full record name', id => { mutable().variants[id].name = 'Late retained name'; }],
    ['optional reference omission', id => { delete mutable().variants[id].snapshotAssetId; }],
    ['checkpoint metadata', id => { mutable().checkpoints[mutable().variants[id].baseCheckpointId].name = 'Late checkpoint name'; }],
    ['asset metadata', id => { mutable().assets[mutable().variants[id].snapshotAssetId!].name = 'Late asset name'; }],
    ['owner removal', () => { internals().projects.delete(projectId); }],
    ['owner close/reopen incarnation', () => { const old = clone(main()); internals().projects.delete(projectId); internals().projects.set(projectId, old); }],
    ['resolved path only', async id => {
      const record = mutable().variants[id], assetId = mutable().checkpoints[record.baseCheckpointId].snapshotAssetId, oldPath = projects.getAssetSource(projectId, assetId)!;
      const path = join(root, 'same-bytes-other-resolution.json'); await writeFile(path, await readFile(oldPath), { flag: 'wx' }); known.add(path); internals().assetSources.set(assetId, path);
    }],
  ];
  it.each(lateDrifts)('rejects late %s after a controlled snapshot-read suspension', async (label, drift) => {
    const id = await ready(), request = await capture(id), gate = holdRead(); mark(); const promise = inspect(request); await gate.entered;
    await drift(id); changes.push({ kind: 'explicit late in-memory/reference fault while reader held', label });
    const afterExternal = projects.getProject(projectId), bytes = await storedBytes(); gate.release();
    expect(await promise).toMatchObject({ ok: false, code: 'conflict' }); expect(projects.getProject(projectId)).toEqual(afterExternal); expect(await storedBytes()).toEqual(bytes); noEffects();
  });
  it('rejects a complete Main change made by an earlier queued writer before reading snapshots', async () => {
    const id = await ready(), request = await capture(id);
    let release!: () => void, enter!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { enter = resolve; }); releases.push(release);
    const blocker = tracked(internals().mutateProject(projectId, async () => { enter(); await gate; mutable().lyrics = 'Earlier queued writer'; changes.push({ kind: 'queued raw fixture writer' }); })); await entered;
    mark(); const promise = inspect(request); release(); await blocker; expect(await promise).toMatchObject({ ok: false, code: 'conflict' }); expect(reader.calls).toEqual([]); noEffects();
  });
  const byteFaults = ['length', 'hash', 'invalid JSON', 'future schema', 'wrong project', 'wrong creation', 'missing path'] as const;
  for (const role of ['base', 'variant'] as const) it.each(byteFaults)('preserves bytes and refuses ' + role + ' %s', async fault => {
    const id = await ready(), project = mutable(), record = project.variants[id], assetId = role === 'base' ? project.checkpoints[record.baseCheckpointId].snapshotAssetId : record.snapshotAssetId!, asset = project.assets[assetId], path = projects.getAssetSource(projectId, assetId)!;
    if (fault === 'length') asset.byteLength++;
    if (fault === 'hash') asset.sha256 = 'f'.repeat(64);
    if (fault === 'invalid JSON') {
      const original = await readFile(path), backup = join(root, 'original-invalid-json.json'); await writeFile(backup, original, { flag: 'wx' }); known.add(backup);
      const bytes = Buffer.from('{'); await writeFile(path, bytes); asset.byteLength = bytes.length; asset.sha256 = hash(bytes);
    }
    if (fault === 'future schema') await changeSnapshot(id, role, value => { (value as unknown as { schemaVersion: number }).schemaVersion = 999; });
    if (fault === 'wrong project') await changeSnapshot(id, role, value => { value.id = 'recorded-foreign-owner'; });
    if (fault === 'wrong creation') await changeSnapshot(id, role, value => { value.createdAt = '2000-01-01T00:00:00.000Z'; });
    if (fault === 'wrong project' || fault === 'wrong creation') { const raw = await readFile(path, 'utf8'); expect(() => migrateProject(JSON.parse(raw))).not.toThrow(); }
    if (fault === 'missing path') { const missing = join(root, 'PRIVATE-unavailable-' + role + '.json'); absent.add(missing); internals().assetSources.set(assetId, missing); }
    changes.push({ kind: 'owned recorded-byte/owner fault', role, fault }); const request = await capture(id), bytes = await storedBytes(), before = main(); mark();
    const response = await inspect(request); expect(response).toMatchObject({ ok: false, code: 'unavailable' });
    if (!response.ok) { expect(response.message).not.toContain(root); expect(response.message).not.toContain('PRIVATE'); }
    expect(main()).toEqual(before); expect(await storedBytes()).toEqual(bytes); noEffects();
  });

  it('preserves complete 123-track literal/order details and own metadata-shaped IDs with separate Main-only counts', () => {
    const base = createProject('song', 'Literal comparison'), proposed = clone(base), current = clone(base), master = Object.values(base.tracks).find(track => track.kind === 'master')!;
    const ids = Array.from({ length: 123 }, (_, i) => i === 0 ? 'constructor' : i === 1 ? 'revision' : i === 2 ? 'updatedAt' : 'recorded-track-' + i);
    for (const [index, id] of ids.entries()) {
      proposed.tracks = { ...proposed.tracks, [id]: { ...clone(master), id, kind: 'audio', name: 'Literal <img> \u00e9 ' + index, gainDb: -1.123456789, clipIds: [], deviceIds: [], automationLaneIds: [], childTrackIds: [], routing: { ...master.routing, outputTrackId: master.id }, parentId: undefined } };
      proposed.trackOrder.push(id);
    }
    current.tracks[master.id].name = 'Main-only master';
    expect(() => migrateProject(clone(proposed))).not.toThrow();
    const result = feature().buildRetainedVariantComparison(base, current, proposed);
    expect(result.changes.tracks).toEqual({ added: 123, removed: 0, changed: 0 }); expect(result.mainChanges.tracks).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(result.trackChanges).toHaveLength(124); const literal = JSON.stringify(result.trackChanges);
    for (const [index, id] of ids.entries()) { expect(literal).toContain(id); expect(literal).toContain('Literal <img> \u00e9 ' + index); }
    expect(result.orderChanges?.trackOrder?.variant.map(value => value.id)).toEqual(proposed.trackOrder);
    expect(result.orderChanges?.trackOrder?.base.map(value => value.id)).toEqual(base.trackOrder);
    expect(literal).toContain('-1.123456789'); expect(literal).toContain('Main-only master');
  });
  it('preserves empty, whitespace, full precision and explicit order with descriptive divergence', () => {
    const base = createProject('song', 'Original'), current = clone(base), proposed = clone(base), master = Object.values(base.tracks).find(track => track.kind === 'master')!;
    base.lyrics = ''; current.lyrics = ' \n'; proposed.lyrics = '\n \u00e9 <literal> ';
    current.tracks[master.id].gainDb = -2.987654321; proposed.tracks[master.id].gainDb = -1.123456789;
    const eventId = base.tempoOrder[0], nextId = 'recorded-extra-tempo';
    proposed.tempoEvents[nextId] = { ...clone(base.tempoEvents[eventId]), id: nextId, tick: 240, bpm: 144.123456789 }; proposed.tempoOrder.push(nextId);
    const result = feature().buildRetainedVariantComparison(base, current, proposed);
    expect(result.textChanges?.lyrics).toEqual({ base: '', main: ' \n', variant: '\n \u00e9 <literal> ' }); expect(result.rootChanges.lyrics).toEqual({ branchChanged: true, mainChanged: true, conflict: true });
    expect(result.conflicts).toContain('lyrics'); const literal = JSON.stringify(result); expect(literal).toContain('-2.987654321'); expect(literal).toContain('-1.123456789'); expect(literal).toContain('144.123456789');
    expect(result.orderChanges?.tempoOrder?.variant.map(value => value.id)).toEqual(proposed.tempoOrder); expect(result).not.toHaveProperty('comparisonCapture');
  });
  it('shows Main-only root values and explicitly discloses unrepresented or metadata-only categories', () => {
    const base = createProject('song', 'Original'), current = clone(base), proposed = clone(base), master = Object.values(base.tracks).find(track => track.kind === 'master')!;
    current.lyrics = 'Main only'; current.tracks[master.id].revision += 7;
    const result = feature().buildRetainedVariantComparison(base, current, proposed);
    expect(result.rootChanges.lyrics).toEqual({ branchChanged: false, mainChanged: true, conflict: false }); expect(result.textChanges?.lyrics).toEqual({ base: '', main: 'Main only', variant: '' });
    expect(result.trackChanges).toEqual([]); expect(result.mainChanges.tracks).toEqual({ added: 0, removed: 0, changed: 0 }); expect(result.changes).not.toHaveProperty('assets');
    expect(feature().RETAINED_VARIANT_INSPECTION_COVERAGE.unrepresented.join(' ')).toContain('metadata-only'); expect(feature().RETAINED_VARIANT_INSPECTION_COVERAGE.unrepresented.join(' ')).toContain('Asset records');
  });
});
