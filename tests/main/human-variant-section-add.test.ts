import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type SongSection, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SectionValues = Pick<SongSection, 'createdAt' | 'revision' | 'startTick' | 'endTick' | 'name' | 'color' | 'energy' | 'prompt'> & { sectionId: string };
type SectionComparison = HumanVariantComparison & { variantSections?: SectionValues[] };
interface SectionCapture { review: model.VariantReview; sections: SectionValues[]; projectName: string; variantName: string }
interface AuthoredSection { name: string; color: string; startTick: number; endTick: number }
type SectionRequest = Extract<ReturnType<typeof HumanVariantRequestSchema.parse>, { action: 'add-section' }>;
const authored: AuthoredSection = { name: ' New <img src=x> &🙂 ', color: '', startTick: 2400, endTick: 4800 };
const original = 'Main project name stays.', originalSection = 'Original <img src=x> &🙂';
describe('trusted captured variant section creation', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-05T03:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_SECTION_ADD_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-section-add-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) }; projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.lyrics = 'Main lyrics remain.\n'; project.name = original;
    const anchor: SongSection = { ...entityBase('section'), startTick: 0, endTick: 9600, name: 'Start', color: '#123456' }, target: SongSection = { ...entityBase('section'), startTick: 9600, endTick: 12000, name: originalSection, color: '', energy: 0.1234567890123456, prompt: 'Original <img src=x> &🙂\nSecond line.' }, peer: SongSection = { ...entityBase('section'), startTick: 9600, endTick: 12000, name: originalSection, color: 'Color &🙂', energy: 0, prompt: '' };
    targetId = target.id; peerId = peer.id; project.sections = Object.fromEntries([anchor, target, peer].map(section => [section.id, section])); project.sectionOrder = [target.id, peer.id, anchor.id];
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set(writes.mock.calls.map(call => call[0]))]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); vi.restoreAllMocks(); vi.useRealTimers();
  });
  const main = () => projects.getProject(projectId)!;
  const transaction = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Variant section creation source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  function frame(variantId: string) { const project = main(), variant = project.variants[variantId]; return { expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: variant.status, baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  function observedSection(branch: AIMuseProject, sectionId = targetId): SectionValues { const section = branch.sections[sectionId]; return { sectionId, createdAt: section.createdAt, revision: section.revision, name: section.name, color: section.color, startTick: section.startTick, endTick: section.endTick, ...(section.energy === undefined ? {} : { energy: section.energy }), ...(section.prompt === undefined ? {} : { prompt: section.prompt }) }; }
  async function prepared(name = 'Variant <img src=x> &🙂', change = true, color = 'Original section color') { const result = await projects.createBranch(projectId, 'Section creation proposal', HUMAN_ACTOR); if (change) expect(await projects.applyBranch(result.variantId, transaction([{ kind: 'section.update', sectionId: targetId, changes: { name, color } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); return result.variantId; }
  async function compare(variantId: string): Promise<SectionComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(variantId) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function unchangedMusic(before: AIMuseProject, after: AIMuseProject, editedSection = false) { for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) if (!editedSection || (key !== 'sections' && key !== 'sectionOrder')) expect(after[key]).toEqual(before[key]); }
  async function snapshotBytes() { const paths = [...new Set(writes.mock.calls.map(call => call[0]))]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function conflict(value: unknown) { const before = structuredClone(main()), bytes = await snapshotBytes(), n = writes.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, commits = journal.appendTransaction.mock.calls.length; const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await snapshotBytes()).toEqual(bytes); expect(writes.mock.calls).toHaveLength(n); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(journal.appendTransaction.mock.calls).toHaveLength(commits); }
  async function request(variantId: string, body: AuthoredSection = authored) { const comparison = await compare(variantId); return { action: 'add-section' as const, ...frame(variantId), expectedComparison: comparison.comparisonCapture, ...body }; }
  async function local(variantId: string) { const comparison = await compare(variantId), project = main(), variant = project.variants[variantId], review = { observedProject: project, expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)!, comparison }; return { project, variant, review }; }
  function captureFunction() { const fn = (model as unknown as { captureVariantSectionNewDraft?: (review: model.VariantReview, project: AIMuseProject, variant: AIMuseProject['variants'][string]) => SectionCapture }).captureVariantSectionNewDraft; expect(fn).toBeTypeOf('function'); return fn!; }
  function producerFunction() { const fn = (model as unknown as { variantSectionAddRequest?: (captured: SectionCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string], name: string, color: string, startTick: number, endTick: number) => SectionRequest }).variantSectionAddRequest; expect(fn).toBeTypeOf('function'); return fn!; }
  function produce(captured: SectionCapture, h: { project: AIMuseProject; variant: AIMuseProject['variants'][string] }, body: AuthoredSection = authored) { return producerFunction()(captured, h.project, h.variant, body.name, body.color, body.startTick, body.endTick); }
  function additions(before: AIMuseProject, after: AIMuseProject) { return Object.keys(after.sections).filter(id => !Object.prototype.hasOwnProperty.call(before.sections, id)); }
  async function emptyBranch(variantId: string) { const branch = (await projects.getBranch(variantId))!; expect(await projects.applyBranch(variantId, transaction(branch.sectionOrder.map(sectionId => ({ kind: 'section.delete' as const, sectionId, expectedRevision: branch.sections[sectionId].revision }))), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect((await compare(variantId)).variantSections).toEqual([]); expect(main().sectionOrder).toHaveLength(3); }


  it.each(['empty', 'literal', 'whitespace'])('strictly admits complete authored name color and bounds with %s color returning detached private frames', async mode => {
    const id = await prepared(), body = { ...authored, color: mode === 'empty' ? '' : mode === 'literal' ? '<img src=x> &🙂' : ' \n\t ' }, value = await request(id, body), parsed = HumanVariantRequestSchema.parse(value) as SectionRequest;
    expect(parsed).toEqual({ ...value, name: body.name.trim() }); expect(parsed.color).toBe(body.color); expect(parsed.expectedProject).not.toBe(value.expectedProject); expect(parsed.expectedVariant).not.toBe(value.expectedVariant); expect(parsed.expectedComparison).not.toBe(value.expectedComparison); expect(parsed).not.toHaveProperty('energy'); expect(parsed).not.toHaveProperty('prompt');
  });


  it.each(['name-200', 'color-40', 'zero-bounded', 'maximum-bounded'])('admits the exact supported authored bound %s without clamping or deriving old section fields', async mode => {
    const id = await prepared(), body = { ...authored }; if (mode === 'name-200') body.name = '界'.repeat(200); if (mode === 'color-40') body.color = ' \n' + 'c'.repeat(37) + ' '; if (mode === 'zero-bounded') { body.startTick = 0; body.endTick = 1; } if (mode === 'maximum-bounded') { body.startTick = Number.MAX_SAFE_INTEGER - 1; body.endTick = Number.MAX_SAFE_INTEGER; }
    const value = await request(id, body), parsed = HumanVariantRequestSchema.parse(value); expect(parsed).toEqual({ ...value, name: body.name.trim() });
  });


  it.each(['empty-name', 'blank-name', 'long-name', 'missing-name', 'null-name', 'undefined-name', 'long-color', 'missing-color', 'null-color', 'undefined-color', 'nonstring-color', 'negative-start', 'fractional-start', 'string-start', 'unsafe-start', 'nonfinite-start', 'null-start', 'missing-start', 'undefined-start', 'nan-start', 'negative-end', 'fractional-end', 'string-end', 'unsafe-end', 'nonfinite-end', 'null-end', 'missing-end', 'undefined-end', 'nan-end', 'equal-end', 'earlier-end'])('strictly refuses incomplete or unsupported authored value %s before any effects', async mode => {
    const id = await prepared(), value = await request(id), raw = value as unknown as Record<string, unknown>;
    if (mode === 'empty-name') raw.name = ''; if (mode === 'blank-name') raw.name = ' \n '; if (mode === 'long-name') raw.name = '界'.repeat(201); if (mode === 'missing-name') delete raw.name; if (mode === 'null-name') raw.name = null; if (mode === 'undefined-name') raw.name = undefined;
    if (mode === 'long-color') raw.color = 'c'.repeat(41); if (mode === 'missing-color') delete raw.color; if (mode === 'null-color') raw.color = null; if (mode === 'undefined-color') raw.color = undefined; if (mode === 'nonstring-color') raw.color = 7;
    if (mode === 'negative-start') raw.startTick = -1; if (mode === 'fractional-start') raw.startTick = 1.5; if (mode === 'string-start') raw.startTick = '2400'; if (mode === 'unsafe-start') raw.startTick = Number.MAX_SAFE_INTEGER + 1; if (mode === 'nonfinite-start') raw.startTick = Infinity; if (mode === 'null-start') raw.startTick = null; if (mode === 'missing-start') delete raw.startTick; if (mode === 'undefined-start') raw.startTick = undefined; if (mode === 'nan-start') raw.startTick = NaN;
    if (mode === 'negative-end') raw.endTick = -1; if (mode === 'fractional-end') raw.endTick = 4800.5; if (mode === 'string-end') raw.endTick = '4800'; if (mode === 'unsafe-end') raw.endTick = Number.MAX_SAFE_INTEGER + 1; if (mode === 'nonfinite-end') raw.endTick = Infinity; if (mode === 'null-end') raw.endTick = null; if (mode === 'missing-end') delete raw.endTick; if (mode === 'undefined-end') raw.endTick = undefined; if (mode === 'nan-end') raw.endTick = NaN; if (mode === 'equal-end') raw.endTick = value.startTick; if (mode === 'earlier-end') raw.endTick = value.startTick - 1;
    expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await conflict(value);
  });


  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: { id: 'agent', kind: 'agent' }, operations: [{ kind: 'lyrics.set', lyrics: 'Injected' }],
      changes: 'Injected', sectionId: 'Injected', id: 'Injected', createdAt: 'Injected', revision: 'Injected',
      expectedSection: 'Injected', expectedName: 'Injected', index: 0, lyrics: 'Injected', settings: 'Injected',
      confirmed: 'Injected', energy: 'Injected', prompt: 'Injected', kind: 'Injected', tick: 'Injected',
    });
    await conflict(packet);
  });


  it.each([[0, 1], [2400, 4800], [9600, 12000], [Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER], [1, Number.MAX_SAFE_INTEGER], [0, Number.MAX_SAFE_INTEGER]] as const)('appends one exact human section at %s through %s preserving canonical order Main label and retained files', async (startTick, endTick) => {
    const id = await prepared(), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), n = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, body: AuthoredSection = { ...authored, name: '界'.repeat(200), color: 'c'.repeat(40), startTick, endTick };
    expect(branch.sectionOrder).not.toEqual(Object.keys(branch.sections)); expect(await projects.manageHumanVariants(await request(id, body))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const after = (await projects.getBranch(id))!, ids = additions(branch, after); expect(ids).toHaveLength(1); const sectionId = ids[0], section = after.sections[sectionId];
    expect(sectionId).toMatch(/^section_/); expect(section).toEqual({ id: sectionId, createdAt: nowIso(), updatedAt: nowIso(), revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, name: body.name, color: body.color, startTick, endTick }); expect(section).not.toHaveProperty('energy'); expect(section).not.toHaveProperty('prompt'); expect(after.sectionOrder).toEqual([...branch.sectionOrder, sectionId]); expect(after.sectionOrder.indexOf(sectionId)).toBe(branch.sectionOrder.length);
    for (const [key, old] of Object.entries(branch.sections)) expect(after.sections[key]).toEqual(old); unchangedMusic(branch, after, true); unchangedMusic(before, main()); expect(main().variants[id].name).toBe(before.variants[id].name); expect(main().variants[id].updatedBy).toBe(HUMAN_ACTOR.id); expect(main().variants[id].snapshotAssetId).not.toBe(before.variants[id].snapshotAssetId); expect(writes.mock.calls).toHaveLength(n + 1);
    for (const [path, hash] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(hash); expect(journal.appendTransaction.mock.calls).toHaveLength(calls + 1); const metadata = journal.appendTransaction.mock.calls.at(-1)![1] as ProjectTransaction; expect(metadata.actor).toEqual(HUMAN_ACTOR); expect(metadata.operations.map(operation => operation.kind)).toEqual(['asset.add', 'variant.update']);
    const saved = JSON.parse(await readFile(writes.mock.calls[n][0], 'utf8')) as AIMuseProject; expect(saved.sections).toEqual(after.sections); expect(saved.sectionOrder).toEqual(after.sectionOrder); const row = (await compare(id)).variantSections!.find(section => section.sectionId === sectionId)!; expect(row).toEqual(observedSection(after, sectionId));
  });


  it('appends a duplicate-name overlapping section without overwriting or sorting existing records', async () => {
    const id = await prepared(originalSection, false), branch = (await projects.getBranch(id))!, body: AuthoredSection = { name: originalSection, color: '', startTick: 9600, endTick: 12000 };
    expect(await projects.manageHumanVariants(await request(id, body))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, [next] = additions(branch, after); expect(additions(branch, after)).toHaveLength(1); expect(after.sectionOrder).toEqual([...branch.sectionOrder, next]); for (const [key, section] of Object.entries(branch.sections)) expect(after.sections[key]).toEqual(section); expect(Object.values(after.sections).filter(section => section.name === originalSection)).toHaveLength(3);
  });


  it.each([[0, 1], [0, 9600], [Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]] as const)('authors the first section at %s through %s in a complete empty proposal without Main fallback or inferred bounds', async (startTick, endTick) => {
    const id = await prepared(originalSection, false); await emptyBranch(id); const before = structuredClone(main()), body: AuthoredSection = { ...authored, startTick, endTick };
    expect(await projects.manageHumanVariants(await request(id, body))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; expect(after.sectionOrder).toHaveLength(1); expect(Object.keys(after.sections)).toEqual(after.sectionOrder); expect(after.sections[after.sectionOrder[0]]).toMatchObject({ name: body.name.trim(), startTick, endTick, color: '' }); expect(after.sections[after.sectionOrder[0]]).not.toHaveProperty('energy'); expect(after.sections[after.sectionOrder[0]]).not.toHaveProperty('prompt'); unchangedMusic(before, main());
  });


  it('persists a safe maximum whole end with its explicit adjacent start without clamping', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, { ...authored, startTick: Number.MAX_SAFE_INTEGER - 1, endTick: Number.MAX_SAFE_INTEGER }))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, [next] = additions(branch, after); expect(after.sections[next].startTick).toBe(Number.MAX_SAFE_INTEGER - 1); expect(after.sections[next].endTick).toBe(Number.MAX_SAFE_INTEGER); expect(after.sectionOrder).toEqual([...branch.sectionOrder, next]);
  });


  it.each(['ordinary', 'maximum'])('reloads an authored %s section from immutable snapshot bytes after branch cache eviction', async mode => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, body = mode === 'ordinary' ? authored : { ...authored, startTick: Number.MAX_SAFE_INTEGER - 1, endTick: Number.MAX_SAFE_INTEGER };
    expect(await projects.manageHumanVariants(await request(id, body))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, bytes = await snapshotBytes(), [next] = additions(branch, after); (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id);
    const loaded = (await projects.getBranch(id))!; expect(loaded.sections).toEqual(after.sections); expect(loaded.sectionOrder).toEqual(after.sectionOrder); expect((await compare(id)).variantSections!.find(section => section.sectionId === next)).toEqual(observedSection(after, next)); expect(await snapshotBytes()).toEqual(bytes);
  });

  it.each(['ordinary', 'empty'])('restores the exact %s proposal section map order and snapshot reference through Undo Redo retaining all bytes', async mode => {
    const id = await prepared('Original proposal section'); if (mode === 'empty') await emptyBranch(id); const before = structuredClone(main()), branch = (await projects.getBranch(id))!, old = main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const next = main().variants[id].snapshotAssetId, after = (await projects.getBranch(id))!, bytes = await snapshotBytes(); expect(additions(branch, after)).toHaveLength(1);
    expect((await projects.undo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await projects.getBranch(id))!.sections).toEqual(branch.sections); expect((await projects.getBranch(id))!.sectionOrder).toEqual(branch.sectionOrder); expect(main().variants[id].snapshotAssetId).toBe(old); unchangedMusic(before, main());
    expect((await projects.redo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await projects.getBranch(id))!.sections).toEqual(after.sections); expect((await projects.getBranch(id))!.sectionOrder).toEqual(after.sectionOrder); expect(main().variants[id].snapshotAssetId).toBe(next); expect(main().variants[id].name).toBe(before.variants[id].name); expect(await snapshotBytes()).toEqual(bytes);
  });
  it('rechecks a queued Main writer without adding a snapshot or losing the peer edit', async () => {
    const id = await prepared(), value = await request(id); let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; }); audio.prepareProject.mockImplementationOnce(async () => { entered(); await gate; });
    const writer = projects.apply(transaction([{ kind: 'project.rename', name: 'Queued Main writer' }])); await ready; const edit = projects.manageHumanVariants(value); release(); expect((await writer).status).toBe('committed'); const bytes = await snapshotBytes(), n = writes.mock.calls.length; expect(await edit).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(writes.mock.calls).toHaveLength(n); expect(await snapshotBytes()).toEqual(bytes); expect(main().name).toBe('Queued Main writer'); expect(Object.keys((await projects.getBranch(id))!.sections)).toHaveLength(3);
  });
  it('rechecks a queued branch writer preserving the changed peer section and Main without another snapshot', async () => {
    const id = await prepared(), value = await request(id); let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; }); audio.prepareProject.mockImplementationOnce(async () => { entered(); await gate; });
    const writer = projects.applyBranch(id, transaction([{ kind: 'section.update', sectionId: peerId, changes: { color: 'Queued peer' } }]), HUMAN_ACTOR); await ready; const edit = projects.manageHumanVariants(value); release(); expect((await writer).status).toBe('committed'); const bytes = await snapshotBytes(), n = writes.mock.calls.length; expect(await edit).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(writes.mock.calls).toHaveLength(n); expect(await snapshotBytes()).toEqual(bytes); expect((await projects.getBranch(id))!.sections[peerId].color).toBe('Queued peer'); expect(main().sections[peerId].color).toBe('Color &🙂');
  });
  it('rechecks actual late replaced Main and retains provisional appended-section bytes without journal commit or branch installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), branch = (await projects.getBranch(id))!, n = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const peer = structuredClone(main()); peer.sections[targetId].startTick = 3600; state.projects.set(projectId, peer); expect(main().sections[targetId].startTick).toBe(3600); });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: expect.stringMatching(/changed|stale/i) } }); expect(writes.mock.calls).toHaveLength(n + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts + 1); expect(main().variants).toEqual(before.variants); expect(main().sections[targetId].startTick).toBe(3600); expect((await projects.getBranch(id))!.sections).toEqual(branch.sections);
    const provisional = JSON.parse(await readFile(writes.mock.calls[n][0], 'utf8')) as AIMuseProject, ids = additions(branch, provisional); expect(ids).toHaveLength(1); expect(provisional.sections[ids[0]]).toMatchObject({ name: authored.name.trim(), color: authored.color, startTick: authored.startTick, endTick: authored.endTick }); expect(provisional.sectionOrder).toEqual([...branch.sectionOrder, ids[0]]); for (const [key, section] of Object.entries(branch.sections)) expect(provisional.sections[key]).toEqual(section); unchangedMusic(branch, provisional, true);
  });
  it('keeps a proposal metadata rename separate from newly authored section music', async () => {
    const id = await prepared(), before = structuredClone(main()); expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const added = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants({ action: 'rename', ...frame(id), name: 'Metadata label' })).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(main().variants[id].name).toBe('Metadata label'); expect((await projects.getBranch(id))!.sections).toEqual(added.sections); expect((await projects.getBranch(id))!.sectionOrder).toEqual(added.sectionOrder); expect((await projects.getBranch(id))!.name).toBe(original); unchangedMusic(before, main());
  });

  it('retains raw canonical section.add as a passing read-only comparison compatibility control', async () => {
    const id = await prepared(originalSection, false), branch = (await projects.getBranch(id))!, before = structuredClone(main()), section: SongSection = { ...entityBase('section'), name: 'Canonical control', color: '', startTick: 0, endTick: 9600 };
    expect(await projects.applyBranch(id, transaction([{ kind: 'section.add', section }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const after = (await projects.getBranch(id))!; expect(after.sectionOrder).toEqual([...branch.sectionOrder, section.id]); unchangedMusic(before, main()); const row = (await compare(id)).sectionChanges!.find(value => value.sectionId === section.id)!; expect(row.values.base).toBeNull(); expect(row.values.main).toBeNull(); expect(row.values.variant).toMatchObject({ name: section.name, startTick: 0, endTick: 9600 }); expect(row.branchChange).toBe('added'); expect(row.conflict).toBe(false);
  });

  it('captures complete literal existing section values independently from detached complete review frames and context names', async () => {
    const name = ' \nOriginal <img src=x> &🙂 \n', id = await prepared(name), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant);
    expect(capture.sections).toEqual(h.review.comparison.variantSections); expect(capture.sections).not.toBe(h.review.comparison.variantSections); expect(capture.sections[1].name).toBe(name); expect(capture.projectName).toBe(original); expect(capture.variantName).toBe(h.variant.name); expect(capture.review.observedProject).toBe(h.project); expect(capture.review.expectedProject).not.toBe(h.review.expectedProject); expect(capture.review.expectedVariant).not.toBe(h.review.expectedVariant); expect(capture.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture); expect(capture.review.comparison.variantSections).not.toBe(capture.sections); expect(capture.review.comparison.variantSections![1]).not.toBe(capture.sections[1]);
  });
  it('produces only one detached strict authored section packet retaining the original capture and Main', async () => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), saved = structuredClone(capture), before = structuredClone(main()), value = produce(capture, h);
    expect(value).toEqual({ ...await request(id), name: authored.name.trim() }); expect(value.expectedProject).not.toBe(capture.review.expectedProject); expect(value.expectedVariant).not.toBe(capture.review.expectedVariant); expect(value.expectedComparison).not.toBe(capture.review.comparison.comparisonCapture); for (const key of ['sectionId', 'id', 'createdAt', 'revision', 'expectedSection', 'index', 'actor', 'operations', 'changes', 'lyrics', 'settings']) expect(value).not.toHaveProperty(key); expect(capture).toEqual(saved); expect(main()).toEqual(before);
  });

  it.each([[0, 1], [2400, 4800], [Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]] as const)('produces explicitly authored %s through %s with literal empty color and no inferred annotations', async (startTick, endTick) => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), value = produce(capture, h, { ...authored, color: '', startTick, endTick }); expect(value).toMatchObject({ action: 'add-section', color: '', startTick, endTick, name: authored.name.trim() }); expect(value).not.toHaveProperty('energy'); expect(value).not.toHaveProperty('prompt');
  });

  it('refuses missing complete section observations without guessing from Main or changed-only details', async () => {
    const id = await prepared(), h = await local(id), capture = captureFunction(), comparison = { ...h.review.comparison }; delete comparison.variantSections; expect(() => capture({ ...h.review, comparison }, h.project, h.variant)).toThrow(/Compare/i); expect(main().sectionOrder).toHaveLength(3);
  });

  it.each(['not-array', 'name-length', 'energy', 'prompt-length', 'color-length', 'range', 'duplicate-id'])('refuses malformed complete section observations %s before new drafting', async mode => {
    const id = await prepared(), h = await local(id), capture = captureFunction(), comparison = structuredClone(h.review.comparison), sections = comparison.variantSections!;
    if (mode === 'not-array') (comparison as unknown as Record<string, unknown>).variantSections = {}; else { if (mode === 'name-length') sections[1].name = '界'.repeat(201); if (mode === 'energy') sections[1].energy = Infinity; if (mode === 'prompt-length') sections[1].prompt = 'x'.repeat(10_001); if (mode === 'color-length') sections[1].color = 'c'.repeat(41); if (mode === 'range') sections[1].endTick = sections[1].startTick; if (mode === 'duplicate-id') sections[2].sectionId = sections[1].sectionId; }
    expect(() => capture({ ...h.review, comparison }, h.project, h.variant)).toThrow(/Compare/i);
  });

  it.each(['sectionId', 'createdAt', 'revision', 'name', 'color', 'startTick', 'endTick', 'energy', 'prompt'])('refuses a forged independently pinned original section %s without retargeting or mutating context', async field => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), saved = structuredClone(capture), before = structuredClone(main()), forged = { ...capture, sections: capture.sections.map(section => ({ ...section })) }, values = forged.sections[1] as unknown as Record<string, unknown>;
    values[field] = field === 'energy' ? Number(values[field]) + 0.1 : field === 'revision' || field === 'startTick' || field === 'endTick' ? Number(values[field]) + 1 : field === 'sectionId' ? peerId : field === 'createdAt' ? '2000-01-01T00:00:00.000Z' : 'Forged original';
    expect(() => produce(forged, h)).toThrow(/Compare/i); expect(capture).toEqual(saved); expect(main()).toEqual(before);
  });

  it.each(['sectionId', 'createdAt', 'revision', 'name', 'color', 'startTick', 'endTick', 'energy', 'prompt'])('refuses forged captured review section %s independently from pinned originals', async field => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), saved = structuredClone(capture), comparison = structuredClone(capture.review.comparison), values = comparison.variantSections![1] as unknown as Record<string, unknown>;
    values[field] = field === 'energy' ? Number(values[field]) + 0.1 : field === 'revision' || field === 'startTick' || field === 'endTick' ? Number(values[field]) + 1 : field === 'sectionId' ? 'Another ID' : field === 'createdAt' ? '2000-01-01T00:00:00.000Z' : 'Forged review';
    expect(() => produce({ ...capture, review: { ...capture.review, comparison } }, h)).toThrow(/Compare/i); expect(capture).toEqual(saved);
  });

  it.each(['missing-list', 'short-list', 'reordered-list'])('refuses a changed independent original %s without choosing other complete sections', async mode => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), forged = { ...capture, sections: capture.sections.map(section => ({ ...section })) };
    if (mode === 'missing-list') (forged as unknown as Record<string, unknown>).sections = undefined; if (mode === 'short-list') forged.sections.pop(); if (mode === 'reordered-list') forged.sections.reverse(); expect(() => produce(forged, h)).toThrow(/Compare/i);
  });
  it.each(['project-object', 'variant-revision'])('refuses stale pure new-section context %s retaining the capture and unsent authored values', async field => {
    const id = await prepared(), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), saved = structuredClone(capture); expect(() => producerFunction()(capture, field === 'project-object' ? structuredClone(h.project) : h.project, field === 'variant-revision' ? { ...h.variant, revision: h.variant.revision + 1 } : h.variant, authored.name, authored.color, authored.startTick, authored.endTick)).toThrow(/Compare/i); expect(capture).toEqual(saved);
  });
  it('refuses a complete comparison for another variant without retargeting new section music', async () => {
    const id = await prepared(), h = await local(id), capture = captureFunction(); expect(() => capture({ ...h.review, comparison: { ...h.review.comparison, variantId: 'Another variant' } }, h.project, h.variant)).toThrow(/Compare/i);
  });
  it.each(['fingerprint', 'version', 'project-frame'])('validates malformed private or project frames even for complete empty observations: %s', async mode => {
    const id = await prepared(originalSection, false); await emptyBranch(id); const h = await local(id), capture = captureFunction(), comparison = structuredClone(h.review.comparison), expectedProject = { ...h.review.expectedProject };
    if (mode === 'fingerprint') comparison.comparisonCapture.stateSha256 = 'bad'; if (mode === 'version') (comparison.comparisonCapture as unknown as Record<string, unknown>).version = 999; if (mode === 'project-frame') (expectedProject as unknown as Record<string, unknown>).revision = 'bad'; expect(() => capture({ ...h.review, expectedProject, comparison }, h.project, h.variant)).toThrow();
  });
  it('captures and produces against a complete empty branch with no Main section fallback', async () => {
    const id = await prepared(originalSection, false); await emptyBranch(id); const h = await local(id), capture = captureFunction()(h.review, h.project, h.variant); expect(capture.sections).toEqual([]); expect(capture.review.comparison.variantSections).toEqual([]); expect(produce(capture, h, { ...authored, startTick: 0, endTick: 1 })).toMatchObject({ action: 'add-section', startTick: 0, endTick: 1 }); expect(main().sectionOrder).toHaveLength(3);
  });

  it('retains all123 complete section originals in own-map order independently from canonical order and changed-only pages', async () => {
    const initial = structuredClone(main()); for (let i = 0; i < 120; i++) { const section: SongSection = { ...entityBase('section'), startTick: i * 960, endTick: (i + 1) * 960, name: 'Repeated section name', color: '' }; initial.sections[section.id] = section; initial.sectionOrder.push(section.id); } state.projects.set(projectId, initial);
    const id = await prepared(originalSection, false), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant); expect(capture.sections).toHaveLength(123); expect(capture.sections.map(section => section.sectionId)).toEqual(Object.keys(initial.sections)); expect(capture.sections.map(section => section.sectionId)).not.toEqual(initial.sectionOrder); expect(h.review.comparison.sectionChanges).toBeUndefined(); expect(capture.sections.at(-1)).toEqual(observedSection(initial, initial.sectionOrder.at(-1)!)); expect(produce(capture, h).action).toBe('add-section');
  });

  it.each(['unset', 'zero-empty', 'precise-whitespace', 'one-full', 'subnormal-prompt'])('retains all optional original annotations in %s through complete capture and new section creation', async mode => {
    const initial = structuredClone(main()), target = initial.sections[targetId]; if (mode === 'unset') { delete target.energy; delete target.prompt; } if (mode === 'zero-empty') { target.energy = 0; target.prompt = ''; } if (mode === 'precise-whitespace') { target.energy = 0.1234567890123456; target.prompt = ' \n\t \n'; } if (mode === 'one-full') { target.energy = 1; target.prompt = '界'.repeat(10_000); } if (mode === 'subnormal-prompt') { target.energy = Number.MIN_VALUE; target.prompt = 'Original <img src=x> &🙂\n'; } state.projects.set(projectId, initial);
    const id = await prepared(originalSection, false), h = await local(id), capture = captureFunction()(h.review, h.project, h.variant), before = (await projects.getBranch(id))!, pinned = capture.sections.find(section => section.sectionId === targetId)!; expect(pinned).toEqual(observedSection(before)); expect(capture.review.comparison.variantSections!.find(section => section.sectionId === targetId)).toEqual(pinned);
    expect(await projects.manageHumanVariants(produce(capture, h))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, [next] = additions(before, after); for (const [key, section] of Object.entries(before.sections)) expect(after.sections[key]).toEqual(section); expect(after.sectionOrder).toEqual([...before.sectionOrder, next]); expect(after.sections[next]).not.toHaveProperty('energy'); expect(after.sections[next]).not.toHaveProperty('prompt');
  });

});
