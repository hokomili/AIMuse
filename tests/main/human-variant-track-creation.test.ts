import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison, type HumanVariantTrackCreationContext } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

interface CreationRequest {
  action: 'add-track'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedTrackCreation: HumanVariantTrackCreationContext;
  kind: 'audio' | 'instrument'; name: string; color: string;
}
interface CreationCapture { review: model.VariantReview; context: HumanVariantTrackCreationContext; projectName: string; variantName: string }
describe('trusted captured empty variant track creation', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, audioId: string, folderId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-creation-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, instrument = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; instrumentId = instrument.id; master.name = ' Master <img src=x> &🙂 \n'; instrument.name = ' Instrument original &🙂 \n';
    const wave = createTrack('audio', ' Audio original &🙂 \n', '#008'), folder = createTrack('folder', 'Folder original', ''), child = createTrack('audio', 'Nested original', '#009');
    wave.routing.outputTrackId = master.id; child.routing.outputTrackId = master.id; child.parentId = folder.id; folder.childTrackIds = [child.id];
    audioId = wave.id; folderId = folder.id; project.tracks[wave.id] = wave; project.tracks[folder.id] = folder; project.tracks[child.id] = child;
    project.trackOrder = [instrument.id, master.id, wave.id, folder.id];
    const clipId = createId('clip'), noteId = createId('note');
    const clip: Clip = { ...entity(clipId), kind: 'midi', trackId: instrument.id, name: 'MIDI originals', color: '', startTick: 13, durationTicks: 960, muted: false, gainDb: -2, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false,
      notes: { [noteId]: { ...entity(noteId), startTick: 17, durationTicks: 480, pitch: 61, velocity: 0.3456789012345678, releaseVelocity: 0, channel: 3, probability: 1 } }, noteOrder: [noteId], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; instrument.clipIds = [clip.id];
    sourceFile = join(root, 'recorded-source.bin'); const source = Buffer.from('Existing recorded source bytes stay.');
    await writeFile(sourceFile, source); const assetId = createId('asset'); project.assets[assetId] = { ...entity(assetId), kind: 'audio', name: 'Recorded source stays', mimeType: 'audio/wav', sha256: createHash('sha256').update(source).digest('hex'), byteLength: source.length, storage: 'linked', externalPath: sourceFile, sampleRate: 48000, channels: 2, durationSamples: 8192, source: 'import' };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try {
      expect(audio.start).not.toHaveBeenCalled();
      await recordVariantSubjects(root, [sourceFile, ...writes.mock.calls.map(call => call[0])],
        expect.getState().currentTestName!, evidenceRoot, labels);
    } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'Track proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  const originals = (project: AIMuseProject): HumanVariantTrackCreationContext => {
    const original = (trackId: string) => { const track = project.tracks[trackId]; return { trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }; };
    return { trackOrder: project.trackOrder.map(original), master: { ...original(masterId), kind: 'master' } };
  };
  async function request(id: string, kind: CreationRequest['kind'] = 'audio', name = ' New track <img src=x> &🙂 \n', color = 'Color &🙂'): Promise<CreationRequest> {
    return { action: 'add-track', ...frame(id), expectedComparison: (await compare(id)).comparisonCapture, expectedTrackCreation: originals((await projects.getBranch(id))!), kind, name, color };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantTrackCreationDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => CreationCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantTrackCreationRequest; expect(typeof fn).toBe('function'); return fn as (capture: CreationCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, kind: CreationRequest['kind'], name: string, color: string) => CreationRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantTrackCreationDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => HumanVariantTrackCreationContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, addedId?: string) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) {
      if (key === 'tracks' && addedId) { const rest = { ...after.tracks }; delete rest[addedId]; expect(rest).toEqual(before.tracks); }
      else if (key === 'trackOrder' && addedId) expect(after.trackOrder).toEqual([...before.trackOrder, addedId]);
      else expect(after[key]).toEqual(before[key]);
    }
  }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
  }
  it.each(['audio', 'instrument'] as const)('creates one guarded HUMAN empty %s track with reviewed order and master routing', async kind => {
    const id = await prepared(), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id, kind);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.keys(saved.tracks).filter(key => !Object.hasOwn(branch.tracks, key)); expect(added).toHaveLength(1); const track = saved.tracks[added[0]];
    expect(track).toMatchObject({ id: added[0], kind, name: value.name.trim(), color: value.color, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, clipIds: [], deviceIds: [], automationLaneIds: [], childTrackIds: [], gainDb: 0, pan: 0, mute: false, solo: false, armed: false, frozen: false, collapsed: false, routing: { outputTrackId: masterId, monitor: 'auto' } }); expect(track.parentId).toBeUndefined();
    music(branch, saved, track.id); music(before, main()); const tx = spy.mock.calls[0][1]; expect(tx.operations).toHaveLength(1); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    const authoredTrack = { ...track }; delete authoredTrack.parentId;
    expect(tx.operations[0]).toEqual({ kind: 'track.add', track: authoredTrack, expectedDestinationOrder: branch.trackOrder }); expect(Object.keys(tx.operations[0]).sort()).toEqual(['expectedDestinationOrder', 'kind', 'track']);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('undoes track creation and redoes the exact internally created record and order', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, track = Object.values(saved.tracks).find(row => !Object.hasOwn(branch.tracks, row.id))!;
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.tracks).toEqual(branch.tracks); expect((await projects.getBranch(id))!.trackOrder).toEqual(branch.trackOrder);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); const redone = (await projects.getBranch(id))!; expect(redone.tracks[track.id]).toEqual(track); music(branch, redone, track.id);
  });
  it('keeps a peer variant, existing nested tracks, devices and source bytes unchanged', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), before = structuredClone(main()), branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id, 'instrument', branch.tracks[instrumentId].name, ''))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.values(saved.tracks).find(row => !Object.hasOwn(branch.tracks, row.id))!;
    expect(added.name).toBe(branch.tracks[instrumentId].name.trim()); expect(added.color).toBe(''); music(before, main()); music(branch, saved, added.id); expect(await projects.getBranch(peer)).toEqual(peerBefore);
  });
  it('exposes the complete detached literal top-level order and single original master', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id), expected = originals(branch);
    expect(comparison.variantTrackCreationContext).toEqual(expected); expect(comparison.variantTrackCreationContext!.trackOrder.map(row => row.trackId)).toEqual(branch.trackOrder);
    comparison.variantTrackCreationContext!.trackOrder.reverse(); comparison.variantTrackCreationContext!.master.name = 'caller'; expect((await compare(id)).variantTrackCreationContext).toEqual(expected); expect((await projects.getBranch(id))!.trackOrder).toEqual(branch.trackOrder);
  });
  it('accepts only the strict captured HUMAN variant track creation packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    const parsed = HumanVariantRequestSchema.parse(value); expect(Object.keys(parsed).sort()).toEqual(['action', 'color', 'expectedComparison', 'expectedProject', 'expectedTrackCreation', 'expectedVariant', 'kind', 'name']); expect(parsed).toMatchObject({ name: value.name.trim(), kind: 'audio', color: value.color });
  });
  it.each(['actor', 'track', 'trackId', 'devices', 'parentId', 'index'] as const)('refuses caller-authored %s instead of accepting a track graph', async field => { const id = await prepared(), value = await request(id); const calls = audio.prepareProject.mock.calls.length; await refuse({ ...value, [field]: field === 'actor' ? HUMAN_ACTOR : 'caller' }, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls); });
  it.each(['midi', 'folder', 'aux', 'master'] as const)('refuses unsupported new %s kind', async kind => { const id = await prepared(), value = await request(id), calls = audio.prepareProject.mock.calls.length; await refuse({ ...value, kind }, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls); });
  it.each(['empty name', 'blank name', 'long name', 'long color', 'missing color'] as const)('refuses %s before graph effects', async mode => {
    const id = await prepared(), value: Record<string, unknown> = { ...await request(id) }, calls = audio.prepareProject.mock.calls.length;
    if (mode === 'empty name') value.name = ''; else if (mode === 'blank name') value.name = ' \n'; else if (mode === 'long name') value.name = 'x'.repeat(201); else if (mode === 'long color') value.color = 'x'.repeat(41); else delete value.color;
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['reverse order', 'missing row', 'duplicate row', 'master name', 'master creation', 'master revision'] as const)('refuses changed expected %s originals', async mode => {
    const id = await prepared(), value = await request(id), context = value.expectedTrackCreation, calls = audio.prepareProject.mock.calls.length;
    if (mode === 'reverse order') context.trackOrder.reverse(); else if (mode === 'missing row') context.trackOrder.pop(); else if (mode === 'duplicate row') context.trackOrder.push({ ...context.trackOrder[0] });
    else { const master = context.trackOrder.find(row => row.trackId === context.master.trackId)!; if (mode === 'master name') master.name = context.master.name = 'caller'; else if (mode === 'master creation') master.createdAt = context.master.createdAt = '2026-10-08T00:00:00.000Z'; else master.revision = ++context.master.revision; }
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['project revision', 'project identity', 'variant revision', 'hash'] as const)('refuses stale %s observation', async mode => {
    const id = await prepared(), value = await request(id), calls = audio.prepareProject.mock.calls.length;
    if (mode === 'project revision') value.expectedProject.revision++; else if (mode === 'project identity') value.expectedProject.createdAt = '2026-10-08T00:00:00.000Z'; else if (mode === 'variant revision') value.expectedVariant.revision++; else value.expectedComparison.stateSha256 = 'f'.repeat(64);
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['root order', 'master name', 'track name', 'master routing'] as const)('refuses same-revision cached %s drift', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current), calls = audio.prepareProject.mock.calls.length;
    if (mode === 'root order') changed.trackOrder.reverse(); else if (mode === 'master name') changed.tracks[masterId].name += 'changed'; else if (mode === 'track name') changed.tracks[audioId].name += 'changed'; else changed.tracks[masterId].routing.monitor = 'off';
    entry.current = changed; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['missing master', 'second master', 'nested master', 'hidden root', 'inherited root', 'misbound root'] as const)('refuses freshly compared incomplete %s destination', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (mode === 'missing master') { delete changed.tracks[masterId]; changed.trackOrder = changed.trackOrder.filter(key => key !== masterId); }
    else if (mode === 'second master') { const master = createTrack('master', 'Other master', ''); changed.tracks[master.id] = master; changed.trackOrder.push(master.id); }
    else if (mode === 'nested master') changed.tracks[masterId].parentId = folderId;
    else if (mode === 'hidden root') changed.trackOrder = changed.trackOrder.filter(key => key !== audioId);
    else if (mode === 'inherited root') { const track = changed.tracks[audioId]; delete changed.tracks[audioId]; Object.setPrototypeOf(changed.tracks, { [audioId]: track }); }
    else changed.tracks[audioId].id = 'different_record';
    entry.current = changed; value.expectedComparison = (await compare(id)).comparisonCapture; const calls = audio.prepareProject.mock.calls.length;
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls); expect((await compare(id)).variantTrackCreationContext).toBeUndefined();
  });
  it('rechecks queued order before creating or installing the proposed track', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value), entry = privateBranch(id), changed = structuredClone(entry.current); changed.trackOrder.reverse(); entry.current = changed;
    const before = structuredClone(main()), calls = audio.prepareProject.mock.calls.length, count = writes.mock.calls.length; release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(count); expect(await projects.getBranch(id)).toEqual(changed);
  });
  it('aborts late master drift before journal or branch installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.tracks[masterId].name += ' late'; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(Object.keys((await projects.getBranch(id))!.tracks)).toHaveLength(5);
  });
  it('captures complete detached track originals and produces a strict creation packet', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant), original = structuredClone(captured.context), value = producerFunction()(captured, project, variant, 'instrument', ' New &🙂 ', 'Color &🙂');
    expect(value).toMatchObject({ action: 'add-track', name: 'New &🙂', color: 'Color &🙂', kind: 'instrument', expectedTrackCreation: original }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedTrackCreation.trackOrder.reverse(); value.expectedTrackCreation.master.name = 'caller'; expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant, 'audio', 'Next', '').expectedTrackCreation).toEqual(original);
    review.comparison.variantTrackCreationContext!.trackOrder.reverse(); review.comparison.variantTrackCreationContext!.master.name = 'review caller'; expect(producerFunction()(captured, project, variant, 'audio', 'Next', '').expectedTrackCreation).toEqual(original);
  });
  it('retains every literal row beyond one hundred choices without clipping', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    for (let index = 0; index < 119; index++) { const track = createTrack('audio', 'Literal row ' + index, ''); track.routing.outputTrackId = masterId; changed.tracks[track.id] = track; changed.trackOrder.push(track.id); } entry.current = changed;
    const { project, variant, review } = await local(id), context = contextFunction()(review, project, variant); expect(context.trackOrder).toHaveLength(123); expect(context.trackOrder.map(row => row.trackId)).toEqual(changed.trackOrder); const captured = captureFunction()(review, project, variant);
    expect(producerFunction()(captured, project, variant, 'audio', 'New', '').expectedTrackCreation.trackOrder).toHaveLength(123);
  });
  it.each(['missing', 'null', 'duplicate', 'bad revision', 'bad kind', 'bad master', 'extra graph'] as const)('refuses incomplete %s whole creation context without Main fallback', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), context = review.comparison.variantTrackCreationContext!;
    if (mode === 'missing') delete review.comparison.variantTrackCreationContext; else if (mode === 'null') review.comparison.variantTrackCreationContext = null as unknown as HumanVariantTrackCreationContext;
    else if (mode === 'duplicate') context.trackOrder.push({ ...context.trackOrder[0] }); else if (mode === 'bad revision') context.trackOrder[0].revision = Number.MAX_SAFE_INTEGER + 1;
    else if (mode === 'bad kind') context.trackOrder[0].kind = 'bus' as HumanVariantTrackCreationContext['trackOrder'][number]['kind']; else if (mode === 'bad master') context.master.name = 'different'; else Object.assign(context, { tracks: project.tracks });
    expect(() => captureFunction()(review, project, variant)).toThrow(/complete variant track order and master/);
  });
  it.each(['project', 'variant', 'comparison'] as const)('refuses a stale %s capture context', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id);
    if (mode === 'project') review.expectedProject.revision++; else if (mode === 'variant') review.expectedVariant.revision++; else review.comparison.comparisonCapture.projectRevision++;
    expect(() => captureFunction()(review, project, variant)).toThrow(/Compare/);
  });
  it.each(['project name', 'variant name', 'master original', 'order original'] as const)('retains the draft but refuses changed captured %s', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant);
    if (mode === 'project name') captured.projectName += 'changed'; else if (mode === 'variant name') captured.variantName += 'changed'; else if (mode === 'master original') captured.context.master.name += 'changed'; else captured.context.trackOrder.reverse();
    expect(() => producerFunction()(captured, project, variant, 'audio', 'Still raw', '')).toThrow(/reload|complete/);
  });
});
