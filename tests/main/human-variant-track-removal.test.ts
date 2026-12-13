import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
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

type RemovalContext = { destination: HumanVariantTrackCreationContext; tracks: (HumanVariantTrackCreationContext['trackOrder'][number] & { empty: boolean; unreferenced: boolean })[] };
type RemovalComparison = HumanVariantComparison & { variantTrackRemovalContext?: RemovalContext };
interface RemovalRequest {
  action: 'delete-track'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedTrackRemoval: RemovalContext;
  expectedTrack: { trackId: string; createdAt: string; revision: number };
}
interface RemovalCapture { review: model.VariantReview; context: RemovalContext; track: RemovalContext['tracks'][number]; expectedTrack: RemovalRequest['expectedTrack']; projectName: string; variantName: string }
describe('trusted captured empty variant track removal', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, audioId: string, folderId: string, emptyInstrumentId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-removal-')); await mkdir(root, { recursive: true });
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
    const emptyInstrument = createTrack('instrument', ' Empty instrument &🙂 \n', ''); emptyInstrument.routing.outputTrackId = master.id; emptyInstrumentId = emptyInstrument.id; project.tracks[emptyInstrument.id] = emptyInstrument; project.trackOrder.push(emptyInstrument.id);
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
  async function request(id: string, target = audioId): Promise<RemovalRequest> {
    const comparison = await compare(id), branch = (await projects.getBranch(id))!, track = branch.tracks[target];
    const fallback: RemovalContext = { destination: originals(branch), tracks: originals(branch).trackOrder.map(original => ({ ...original, empty: branch.tracks[original.trackId].clipIds.length + branch.tracks[original.trackId].deviceIds.length + branch.tracks[original.trackId].automationLaneIds.length + branch.tracks[original.trackId].childTrackIds.length === 0, unreferenced: true })) };
    return { action: 'delete-track', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedTrackRemoval: (comparison as RemovalComparison).variantTrackRemovalContext ?? fallback,
      expectedTrack: { trackId: target, createdAt: track.createdAt, revision: track.revision } };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantTrackRemovalDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, trackId: string) => RemovalCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantTrackRemovalRequest; expect(typeof fn).toBe('function'); return fn as (capture: RemovalCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantTrackRemovalDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, removedId?: string) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) {
      if (key === 'tracks' && removedId) { const rest = { ...before.tracks }; delete rest[removedId]; expect(after.tracks).toEqual(rest); }
      else if (key === 'trackOrder' && removedId) expect(after.trackOrder).toEqual(before.trackOrder.filter(id => id !== removedId));
      else expect(after[key]).toEqual(before[key]);
    }
  }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
  }
  it.each(['audio', 'instrument'] as const)('removes one guarded HUMAN empty %s track without cascading other records', async kind => {
    const id = await prepared(), target = kind === 'audio' ? audioId : emptyInstrumentId, before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id, target);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(saved.tracks[target]).toBeUndefined(); music(branch, saved, target); music(before, main());
    const tx = spy.mock.calls[0][1]; expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    expect(tx.operations).toEqual([{ kind: 'track.delete', trackId: target, expectedRevision: branch.tracks[target].revision, cascade: false }]);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('undoes removal and redoes the exact original record and remaining order', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect((await projects.getBranch(id))!.tracks).toEqual(branch.tracks); expect((await projects.getBranch(id))!.trackOrder).toEqual(branch.trackOrder);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); music(branch, (await projects.getBranch(id))!, audioId); expect((await projects.getBranch(id))!.tracks).toEqual(saved.tracks);
  });
  it('preserves a peer variant, musical data, nested tracks and linked source bytes', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    music(before, main()); music(branch, (await projects.getBranch(id))!, audioId); expect(await projects.getBranch(peer)).toEqual(peerBefore);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('exposes complete detached originals and master with explicit empty and reference eligibility', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id), context = (comparison as RemovalComparison).variantTrackRemovalContext!;
    expect(context.destination).toEqual(originals(branch)); expect(context.tracks.map(row => row.trackId)).toEqual(branch.trackOrder);
    expect(context.tracks.find(row => row.trackId === audioId)).toMatchObject({ empty: true, unreferenced: true });
    expect(context.tracks.find(row => row.trackId === instrumentId)).toMatchObject({ empty: false, unreferenced: false });
    const original = structuredClone(context); context.tracks.reverse(); context.destination.master.name = 'caller';
    expect((await compare(id) as RemovalComparison).variantTrackRemovalContext).toEqual(original); expect((await projects.getBranch(id))!.trackOrder).toEqual(branch.trackOrder);
  });
  it('accepts only the strict captured HUMAN variant track removal packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedComparison', 'expectedProject', 'expectedTrack', 'expectedTrackRemoval', 'expectedVariant']);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const calls = audio.prepareProject.mock.calls.length;
    const packet = withRejectedKeys(await request(id), {
      actor: HUMAN_ACTOR, track: true, cascade: true, parentId: true, index: true, operations: true, trackId: true,
    });
    await refuse(packet, id);
    expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['master', 'folder', 'midi', 'aux', 'nested audio', 'nonempty instrument'] as const)('refuses unsupported %s removal targets', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); let target = masterId;
    if (mode === 'folder') target = folderId;
    else if (mode === 'nonempty instrument') target = instrumentId;
    else if (mode === 'nested audio') target = Object.values(changed.tracks).find(track => track.parentId === folderId)!.id;
    else if (mode === 'midi' || mode === 'aux') { const track = createTrack(mode, mode, ''); track.routing.outputTrackId = masterId; changed.tracks[track.id] = track; changed.trackOrder.push(track.id); target = track.id; }
    entry.current = changed; const value = await request(id, target), calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['clip list', 'device list', 'automation list', 'child list', 'orphan clip', 'orphan device', 'orphan automation', 'take lane', 'comp segment', 'incoming output', 'self output', 'folder child', 'send source', 'send destination', 'sidechain source'] as const)('refuses fresh %s content or reference without cleanup', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), target = changed.tracks[audioId], ref = createId('reference');
    if (mode === 'clip list') target.clipIds.push(ref); else if (mode === 'device list') target.deviceIds.push(ref);
    else if (mode === 'automation list') target.automationLaneIds.push(ref); else if (mode === 'child list') target.childTrackIds.push(ref);
    else if (mode === 'orphan clip') { const source = Object.values(changed.clips)[0]; changed.clips[ref] = { ...structuredClone(source), ...entity(ref), trackId: audioId }; }
    else if (mode === 'orphan device') changed.devices[ref] = { ...entity(ref), trackId: audioId, format: 'builtin', builtinKind: 'utility', name: 'Orphan', bypassed: false, degraded: false, latencySamples: 0, parameters: {} };
    else if (mode === 'orphan automation') changed.automationLanes[ref] = { ...entity(ref), trackId: audioId, target: { kind: 'track', parameter: 'pan' }, points: {}, pointOrder: [], armed: false, visible: true };
    else if (mode === 'take lane') changed.takeLanes[ref] = { ...entity(ref), trackId: audioId, name: 'Empty but referenced', clipIds: [], active: false };
    else if (mode === 'comp segment') changed.compSegments[ref] = { ...entity(ref), trackId: audioId, takeLaneId: createId('lane'), startTick: 0, endTick: 120 };
    else if (mode === 'incoming output') changed.tracks[emptyInstrumentId].routing.outputTrackId = audioId;
    else if (mode === 'self output') target.routing.outputTrackId = audioId;
    else if (mode === 'folder child') changed.tracks[folderId].childTrackIds.push(audioId);
    else if (mode === 'send source' || mode === 'send destination') changed.sends[ref] = { ...entity(ref), sourceTrackId: mode === 'send source' ? audioId : instrumentId, destinationTrackId: mode === 'send destination' ? audioId : masterId, gainDb: 0, preFader: false, enabled: true };
    else changed.sidechains[ref] = { ...entity(ref), sourceTrackId: audioId, destinationDeviceId: createId('device'), busIndex: 0, enabled: true };
    entry.current = changed; const value = await request(id), row = value.expectedTrackRemoval.tracks.find(record => record.trackId === audioId);
    expect(row && !(row.empty && row.unreferenced)).toBe(true); const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['missing master', 'second master', 'hidden root', 'inherited root', 'misbound root', 'duplicate order', 'hidden reference', 'inherited reference', 'hidden routing', 'inherited array'] as const)('refuses incomplete %s maps without Main or peer repair', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (mode === 'missing master') { delete changed.tracks[masterId]; changed.trackOrder = changed.trackOrder.filter(key => key !== masterId); }
    else if (mode === 'second master') { const master = createTrack('master', 'Other master', ''); changed.tracks[master.id] = master; changed.trackOrder.push(master.id); }
    else if (mode === 'hidden root') changed.trackOrder = changed.trackOrder.filter(key => key !== audioId);
    else if (mode === 'inherited root') { const track = changed.tracks[audioId]; delete changed.tracks[audioId]; Object.setPrototypeOf(changed.tracks, { [audioId]: track }); }
    else if (mode === 'misbound root') changed.tracks[audioId].id = 'other_record';
    else if (mode === 'duplicate order') changed.trackOrder.push(audioId);
    else if (mode === 'hidden reference') { const send = { ...entity('hidden_send'), sourceTrackId: instrumentId, destinationTrackId: audioId, gainDb: 0, preFader: false, enabled: true }; Object.defineProperty(changed.sends, send.id, { value: send, enumerable: false }); }
    else if (mode === 'inherited reference') Object.setPrototypeOf(changed.sends, { inherited_send: { ...entity('inherited_send'), sourceTrackId: instrumentId, destinationTrackId: audioId, gainDb: 0, preFader: false, enabled: true } });
    else if (mode === 'hidden routing') Object.defineProperty(changed.tracks[emptyInstrumentId].routing, 'outputTrackId', { value: audioId, enumerable: false });
    else { const ids = changed.tracks[audioId].clipIds; Object.setPrototypeOf(ids, Object.assign(Object.create(Array.prototype), { inherited: 'reference' })); }
    entry.current = changed; const comparison = await compare(id); expect((comparison as RemovalComparison).variantTrackRemovalContext).toBeUndefined(); value.expectedComparison = comparison.comparisonCapture;
    const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['reverse order', 'missing row', 'duplicate row', 'master name', 'target name', 'target creation', 'target revision', 'eligibility'] as const)('refuses changed expected %s originals', async mode => {
    const id = await prepared(), value = await request(id), context = value.expectedTrackRemoval, track = context.tracks.find(row => row.trackId === audioId)!, calls = audio.prepareProject.mock.calls.length;
    if (mode === 'reverse order') { context.tracks.reverse(); context.destination.trackOrder.reverse(); }
    else if (mode === 'missing row') context.tracks.pop(); else if (mode === 'duplicate row') context.tracks.push({ ...context.tracks[0] });
    else if (mode === 'master name') context.destination.master.name = 'changed';
    else if (mode === 'target name') { track.name = 'changed'; context.destination.trackOrder.find(row => row.trackId === audioId)!.name = 'changed'; }
    else if (mode === 'target creation') value.expectedTrack.createdAt = '2026-10-08T00:00:00.000Z'; else if (mode === 'target revision') value.expectedTrack.revision++; else track.unreferenced = false;
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('rechecks queued reference drift before preparing or installing removal', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value), entry = privateBranch(id), changed = structuredClone(entry.current);
    changed.tracks[emptyInstrumentId].routing.outputTrackId = audioId; entry.current = changed; const before = structuredClone(main()), calls = audio.prepareProject.mock.calls.length, count = writes.mock.calls.length; release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(count); expect(await projects.getBranch(id)).toEqual(changed);
  });
  it('aborts late incoming-reference drift before journal or branch installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.tracks[emptyInstrumentId].routing.outputTrackId = audioId; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the empty variant track.' } }); expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect((await projects.getBranch(id))!.tracks[audioId]).toBeDefined();
  });
  it('captures detached complete track originals and produces a strict removal packet', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, audioId), original = structuredClone(captured.context), value = producerFunction()(captured, project, variant);
    expect(value).toMatchObject({ action: 'delete-track', expectedTrack: captured.expectedTrack, expectedTrackRemoval: original }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedTrackRemoval.tracks.reverse(); value.expectedTrackRemoval.destination.master.name = 'caller'; expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant).expectedTrackRemoval).toEqual(original);
    (review.comparison as RemovalComparison).variantTrackRemovalContext!.tracks.reverse(); expect(producerFunction()(captured, project, variant).expectedTrackRemoval).toEqual(original);
  });
  it('retains every literal row beyond one hundred choices without truncation', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    for (let index = 0; index < 118; index++) { const track = createTrack('audio', 'Literal row ' + index, ''); track.routing.outputTrackId = masterId; changed.tracks[track.id] = track; changed.trackOrder.push(track.id); } entry.current = changed;
    const { project, variant, review } = await local(id), context = contextFunction()(review, project, variant); expect(context.destination.trackOrder).toHaveLength(123); expect(context.tracks).toHaveLength(123);
    expect(context.tracks.map(row => row.trackId)).toEqual(changed.trackOrder); const captured = captureFunction()(review, project, variant, changed.trackOrder.at(-1)!);
    expect(producerFunction()(captured, project, variant).expectedTrackRemoval.tracks).toHaveLength(123);
  });
  it.each(['missing', 'null', 'missing row', 'duplicate', 'bad revision', 'bad eligibility', 'bad master', 'extra graph'] as const)('refuses incomplete %s whole removal context without fallback', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), comparison = review.comparison as RemovalComparison, context = comparison.variantTrackRemovalContext!;
    if (mode === 'missing') delete comparison.variantTrackRemovalContext; else if (mode === 'null') comparison.variantTrackRemovalContext = null as unknown as RemovalContext;
    else if (mode === 'missing row') context.tracks.pop(); else if (mode === 'duplicate') context.tracks.push({ ...context.tracks[0] }); else if (mode === 'bad revision') context.tracks[0].revision = Number.MAX_SAFE_INTEGER + 1;
    else if (mode === 'bad eligibility') context.tracks[0].empty = 'true' as unknown as boolean; else if (mode === 'bad master') context.destination.master.name = 'different'; else Object.assign(context, { graph: project });
    expect(() => captureFunction()(review, project, variant, audioId)).toThrow(/complete track removal/);
  });
  it.each(['master', 'folder', 'nonempty', 'missing'] as const)('refuses local %s choices before producing a packet', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), target = mode === 'master' ? masterId : mode === 'folder' ? folderId : mode === 'nonempty' ? instrumentId : 'missing_track';
    expect(() => captureFunction()(review, project, variant, target)).toThrow(/empty top-level/);
  });
  it.each(['project', 'variant', 'comparison'] as const)('refuses stale local %s capture context', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id);
    if (mode === 'project') review.expectedProject.revision++; else if (mode === 'variant') review.expectedVariant.revision++; else review.comparison.comparisonCapture.projectRevision++;
    expect(() => captureFunction()(review, project, variant, audioId)).toThrow(/Compare/);
  });
  it.each(['project name', 'variant name', 'target original', 'order original', 'target frame', 'eligibility'] as const)('refuses changed captured %s without substituting Main originals', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, audioId);
    if (mode === 'project name') captured.projectName += 'changed'; else if (mode === 'variant name') captured.variantName += 'changed'; else if (mode === 'target original') captured.track.name += 'changed';
    else if (mode === 'order original') captured.context.tracks.reverse(); else if (mode === 'target frame') captured.expectedTrack.revision++; else captured.track.unreferenced = false;
    expect(() => producerFunction()(captured, project, variant)).toThrow(/reload|complete/);
  });
});
