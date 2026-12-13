import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type TakeLane, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison } from '../../src/common/human-variants';
import * as humanVariants from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type LaneValues = Pick<TakeLane, 'createdAt' | 'revision' | 'name' | 'trackId' | 'active' | 'clipIds'> & { takeLaneId: string };
type LaneComparison = HumanVariantComparison & { variantTakeLaneNames?: LaneValues[] };
interface LaneCapture { review: model.VariantReview & { comparison: LaneComparison }; lane: LaneValues; expectedTakeLane: { takeLaneId: string; createdAt: string; revision: number }; projectName: string; variantName: string }
interface LaneRequest { action: 'edit-take-lane-clip-order'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant']; expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedTakeLane: LaneCapture['expectedTakeLane']; clipIds: string[] }
const original = 'Main project name stays.', originalClip = ' Original <img src=x> &🙂 \n', originalLane = ' Original <img src=x> &🙂 \n';
describe('trusted captured existing variant take lane clip order proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, midiId: string, audioId: string, instrumentId: string, audioTrackId: string, sourceFile: string, instrumentLaneId: string, audioLaneId: string, emptyLaneId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_TAKE_LANE_CLIP_ORDER_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-take-lane-clip-order-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) }; projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = original; project.lyrics = 'Main lyrics remain.\n';
    const master = createTrack('master', 'Master stays', '#123456'), instrument = createTrack('instrument', 'Instrument stays', ''), audioTrack = createTrack('audio', 'Audio stays', 'Color &🙂'); instrument.routing.outputTrackId = master.id; audioTrack.routing.outputTrackId = master.id; instrumentId = instrument.id; audioTrackId = audioTrack.id;
    midiId = createId('clip'); audioId = createId('clip'); targetId = midiId; peerId = audioId; const assetId = createId('asset');
    const base = (id: string, trackId: string) => ({ ...entity(id), trackId, name: originalClip, color: '', startTick: 123, durationTicks: 2880, muted: false, gainDb: -12.123456789012344, fadeIn: { durationTicks: 41, curve: 's-curve' as const }, fadeOut: { durationTicks: 37, curve: 'equal-power' as const }, loopEnabled: false, loopLengthTicks: 1920 });
    const note = { ...entity(createId('note')), startTick: 17, durationTicks: 831, pitch: 63, velocity: 0.1234567890123456, releaseVelocity: 0, channel: 13, probability: 0.91 }, control = { ...entity(createId('cc')), tick: 3, controller: 64, value: 0.875, channel: 13 }, bend = { ...entity(createId('bend')), tick: 7, value: -0.1234567890123456, channel: 13 };
    const midi: Clip = { ...base(midiId, instrument.id), kind: 'midi', notes: { [note.id]: note }, noteOrder: [note.id], controls: { [control.id]: control }, controlOrder: [control.id], pitchBends: { [bend.id]: bend }, pitchBendOrder: [bend.id] };
    const warp = { ...entity(createId('warp')), sourceSample: 11, projectTick: 19 };
    const wave: Clip = { ...base(audioId, audioTrack.id), kind: 'audio', assetId, sourceStartSample: 123, sourceDurationSamples: 4567, transposeSemitones: -0.125, stretchMode: 'repitch', reverse: true, warpMarkers: [warp] };
    instrument.clipIds = [midiId]; audioTrack.clipIds = [audioId]; project.tracks = Object.fromEntries([master, instrument, audioTrack].map(track => [track.id, track])); project.trackOrder = [instrument.id, master.id, audioTrack.id]; project.clips = Object.fromEntries([wave, midi].map(clip => [clip.id, clip]));
    instrumentLaneId = createId('take'); audioLaneId = createId('take'); emptyLaneId = createId('take');
    const companion = { ...structuredClone(midi), ...entity(createId('clip')), name: 'Independent companion MIDI clip stays' }; instrument.clipIds.push(companion.id); project.clips[companion.id] = companion;
    midi.takeLaneId = instrumentLaneId; companion.takeLaneId = instrumentLaneId; wave.takeLaneId = audioLaneId;
    const audioCompanion = { ...structuredClone(wave), ...entity(createId('clip')), name: 'Independent companion audio clip stays', takeLaneId: audioLaneId }; audioTrack.clipIds.push(audioCompanion.id); project.clips[audioCompanion.id] = audioCompanion;
    project.takeLanes = Object.fromEntries([
      { ...entity(instrumentLaneId), name: originalLane, trackId: instrumentId, active: true, clipIds: [companion.id, midiId] },
      { ...entity(audioLaneId), name: originalLane, trackId: audioTrackId, active: false, clipIds: [audioCompanion.id, audioId] },
      { ...entity(emptyLaneId), name: originalLane, trackId: instrumentId, active: false, clipIds: [] },
    ].map(lane => [lane.id, lane])); targetId = instrumentLaneId; peerId = audioLaneId;
    const segment = { ...entity(createId('comp')), trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 240, endTick: 960 }; project.compSegments[segment.id] = segment;
    sourceFile = join(root, 'recorded-source.bin'); const source = Buffer.from('Recorded source bytes remain exact.'); await writeFile(sourceFile, source);
    project.assets[assetId] = { ...entity(assetId), kind: 'audio', name: 'Recorded audio', mimeType: 'audio/wav', sha256: createHash('sha256').update(source).digest('hex'), byteLength: source.length, storage: 'linked', externalPath: sourceFile, sampleRate: 48000, channels: 2, durationSamples: 8192, source: 'import' };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try { expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); }
    finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  const transaction = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Variant take lane clip order source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  function frame(variantId: string) { const project = main(), variant = project.variants[variantId]; return { expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: variant.status as 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  function observedLane(branch: AIMuseProject, takeLaneId = targetId): LaneValues { const lane = branch.takeLanes[takeLaneId]; return { takeLaneId, createdAt: lane.createdAt, revision: lane.revision, name: lane.name, trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds] }; }
  async function prepared(kind: 'instrument' | 'audio' = 'instrument', change = true, name = 'Variant <img src=x> &🙂') { targetId = kind === 'instrument' ? instrumentLaneId : audioLaneId; peerId = kind === 'instrument' ? audioLaneId : instrumentLaneId; const result = await projects.createBranch(projectId, 'Take lane clip order proposal', HUMAN_ACTOR); if (change) expect(await projects.applyBranch(result.variantId, transaction([{ kind: 'take-lane.update', laneId: targetId, changes: { name } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); return result.variantId; }
  async function compare(variantId: string): Promise<LaneComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(variantId) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(variantId: string, clipIds?: string[]): Promise<LaneRequest> { const branch = (await projects.getBranch(variantId))!, lane = branch.takeLanes[targetId]; return { action: 'edit-take-lane-clip-order', ...frame(variantId), expectedComparison: (await compare(variantId)).comparisonCapture, expectedTakeLane: { takeLaneId: targetId, createdAt: lane.createdAt, revision: lane.revision }, clipIds: clipIds === undefined ? [...lane.clipIds].reverse() : [...clipIds] }; }
  async function local(variantId: string) { const comparison = await compare(variantId), project = main(), variant = project.variants[variantId]; return { project, variant, review: { observedProject: project, expectedProject: frame(variantId).expectedProject, expectedVariant: frame(variantId).expectedVariant as model.VariantReview['expectedVariant'], comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantTakeLaneClipOrderDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, takeLaneId: string) => LaneCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantTakeLaneClipOrderEditRequest; expect(typeof fn).toBe('function'); return fn as (capture: LaneCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipIds: string[]) => LaneRequest; }
  function music(before: AIMuseProject, after: AIMuseProject, exceptLane?: string) { for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) { if (key === 'takeLanes' && exceptLane) { const a = { ...after.takeLanes }, b = { ...before.takeLanes }; delete a[exceptLane]; delete b[exceptLane]; expect(a).toEqual(b); const originalRecord = { ...before.takeLanes[exceptLane] }, changed = { ...after.takeLanes[exceptLane] }; for (const field of ['clipIds', 'revision', 'updatedAt', 'updatedBy'] as const) { delete (originalRecord as unknown as Record<string, unknown>)[field]; delete (changed as unknown as Record<string, unknown>)[field]; } expect(changed).toEqual(originalRecord); } else expect(after[key]).toEqual(before[key]); } }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string, message?: string) { const before = structuredClone(main()), branch = (await projects.getBranch(id))!, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes(); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', ...(message ? { message } : {}) } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes); }


  it.each(['instrument', 'audio'] as const)('commits a strict HUMAN %s permutation preserving all names flags assignments sound records Main and source bytes', async kind => {
    const id = await prepared(kind), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(saved.takeLanes[targetId].clipIds).toEqual(value.clipIds); expect(saved.takeLanes[targetId].revision).toBe(branch.takeLanes[targetId].revision + 1);
    expect(saved.takeLanes[targetId].updatedBy).toBe(HUMAN_ACTOR.id); music(branch, saved, targetId); music(before, main()); expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
    expect(spy).toHaveBeenCalledTimes(1); expect(spy.mock.calls[0][1].operations).toEqual([{ kind: 'take-lane.update', laneId: targetId, changes: { clipIds: value.clipIds }, expectedRevision: branch.takeLanes[targetId].revision, expectedTrackId: branch.takeLanes[targetId].trackId, expectedCreatedAt: branch.takeLanes[targetId].createdAt }]);
    expect(spy.mock.calls[0][1].actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toMatchObject({ action: 'edit-take-lane-clip-order', expectedTakeLane: value.expectedTakeLane, expectedComparison: value.expectedComparison });
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    const capture = (await compare(id)).comparisonCapture, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length;
    expect(capture.variantRevision).toBe(main().variants[id].revision); await refuse(value, id); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  it.each(['instrument', 'audio'] as const)('allows the observed %s lane whose name and records were unchanged before the proposal', async kind => {
    const id = await prepared(kind, false), old = (await projects.getBranch(id))!, value = await request(id); expect((await compare(id)).takeLaneChanges).toBeUndefined();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!;
    expect(saved.takeLanes[targetId].clipIds).toEqual(value.clipIds); music(old, saved, targetId);
  });
  it.each(['instrument', 'audio'] as const)('reloads the durable %s permutation after evicting the branch cache', async kind => {
    const id = await prepared(kind), value = await request(id); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id);
    expect(await projects.getBranch(id)).toEqual(saved); expect((await projects.getBranch(id))!.takeLanes[targetId].clipIds).toEqual(value.clipIds);
    const observation = await compare(id); expect(observation.variantTakeLaneNames!.find(lane => lane.takeLaneId === targetId)!.clipIds).toEqual(value.clipIds);
  });
  it('serializes two proposals with one captured revision and rejects the second without replacing the committed order', async () => {
    const id = await prepared(), value = await request(id), results = await Promise.all([projects.manageHumanVariants(value), projects.manageHumanVariants(structuredClone(value))]);
    expect(results.map(result => result.kind === 'edit' ? result.result.status : result.kind)).toEqual(['committed', 'conflict']); expect((await projects.getBranch(id))!.takeLanes[targetId].clipIds).toEqual(value.clipIds);
  });
  it('aborts the provisional order after late Main content changes without journaling or installing it', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), branch = (await projects.getBranch(id))!, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const replacement = structuredClone(main()); replacement.takeLanes[targetId].clipIds.reverse(); state.projects.set(projectId, replacement); });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the take lane clip order.' } });
    expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts + 1);
    expect(main().variants).toEqual(before.variants); expect(await projects.getBranch(id)).toEqual(branch);
    const provisional = JSON.parse(await readFile(writes.mock.calls[count][0], 'utf8')) as AIMuseProject; expect(provisional.takeLanes[targetId].clipIds).toEqual(value.clipIds); music(branch, provisional, targetId);
  });
  it.each([
    ['append foreign clip', (ids: string[]) => [...ids, 'foreign']],
    ['remove member', (ids: string[]) => ids.slice(1)],
    ['replace member', (ids: string[]) => ['foreign', ...ids.slice(1)]],
    ['duplicate one member', (ids: string[]) => [ids[0], ids[0]]],
    ['empty membership', () => []],
    ['same order', (ids: string[]) => [...ids]],
  ] as const)('refuses %s without graph journal canonical or branch effects', async (_label, change) => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, value = await request(id); value.clipIds = change(branch.takeLanes[targetId].clipIds);
    const graphs = audio.prepareProject.mock.calls.length; await refuse(value, id, 'Choose a different order of the same existing take lane clips.'); expect(audio.prepareProject.mock.calls).toHaveLength(graphs);
  });
  it.each([
    ['missing clips', undefined], ['null clips', null], ['string clips', 'clip'], ['Boolean clips', false], ['number clips', 1], ['object clips', {}],
    ['null member', [null]], ['number member', [1]], ['empty member', ['']], ['too many members', Array.from({ length: 100_001 }, () => 'clip')],
  ] as Array<[string, unknown]>)('rejects strict request schema %s without any write', async (_label, bad) => {
    const id = await prepared(), value = await request(id), packet = { ...value, clipIds: bad }; expect(HumanVariantRequestSchema.safeParse(packet).success).toBe(false); await refuse(packet, id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: { kind: 'ai', id: 'forged' }, operations: true, transaction: true, applyToMain: true,
      exclusiveSelection: true,
    });
    await refuse(packet, id);
  });
  it.each(['name', 'active', 'trackId', 'clipIds'] as const)('refuses privately changed branch lane %s with an unchanged captured revision', async field => {
    const id = await prepared(), value = await request(id), entry = (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!, actual = structuredClone(entry.current); entry.current = actual;
    if (field === 'name') actual.takeLanes[targetId].name = 'Private changed title';
    else if (field === 'active') actual.takeLanes[targetId].active = !actual.takeLanes[targetId].active;
    else if (field === 'trackId') actual.takeLanes[targetId].trackId = audioTrackId;
    else actual.takeLanes[targetId].clipIds.reverse();
    await refuse(value, id);
  });
  it.each(['projectRevision', 'variantRevision', 'comparisonId', 'projectId', 'variantId'] as const)('refuses stale or replaced comparison %s', async field => {
    const id = await prepared(), value = await request(id), capture = value.expectedComparison as unknown as Record<string, unknown>;
    capture[field] = typeof capture[field] === 'number' ? Number(capture[field]) + 1 : 'replaced'; await refuse(value, id);
  });
  it.each(['takeLaneId', 'createdAt', 'revision'] as const)('refuses replaced captured lane identity %s', async field => {
    const id = await prepared(), value = await request(id);
    if (field === 'revision') value.expectedTakeLane.revision += 1; else value.expectedTakeLane[field] = field === 'createdAt' ? '2026-10-01T00:00:00.000Z' : peerId;
    await refuse(value, id);
  });
  it.each(['instrument', 'audio'] as const)('captures a detached complete %s lane and produces only the clip order action with original scope frames', async kind => {
    const id = await prepared(kind), observed = await local(id), branch = (await projects.getBranch(id))!, capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), proposed = [...capture.lane.clipIds].reverse();
    expect(capture.lane).toEqual(observedLane(branch)); expect(Object.keys(capture.lane).sort()).toEqual(['active', 'clipIds', 'createdAt', 'name', 'revision', 'takeLaneId', 'trackId']);
    const packet = producerFunction()(capture, observed.project, observed.variant, proposed); expect(packet).toEqual({ action: 'edit-take-lane-clip-order', ...frame(id), expectedComparison: observed.review.comparison.comparisonCapture, expectedTakeLane: capture.expectedTakeLane, clipIds: proposed });
    proposed.reverse(); packet.clipIds.reverse(); expect(capture.lane.clipIds).toEqual(branch.takeLanes[targetId].clipIds); expect(observed.review.comparison.variantTakeLaneNames!.find(lane => lane.takeLaneId === targetId)!.clipIds).toEqual(branch.takeLanes[targetId].clipIds);
    expect(await projects.getBranch(id)).toEqual(branch);
  });
  it.each(['takeLaneId', 'createdAt', 'revision', 'name', 'trackId', 'active', 'clipIds'] as const)('rejects a forged local original %s and retains the caller draft', async field => {
    const id = await prepared(), observed = await local(id), capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), proposed = [...capture.lane.clipIds].reverse(), changed = structuredClone(capture);
    const lane = changed.lane as unknown as Record<string, unknown>; lane[field] = field === 'revision' ? Number(lane[field]) + 1 : field === 'active' ? !lane[field] : field === 'clipIds' ? [...changed.lane.clipIds].reverse() : field === 'createdAt' ? '2026-10-01T00:00:00.000Z' : 'forged';
    expect(() => producerFunction()(changed, observed.project, observed.variant, proposed)).toThrow(); expect(proposed).toEqual([...capture.lane.clipIds].reverse());
  });
  it.each(['projectName', 'variantName', 'expectedProject', 'expectedVariant', 'comparisonCapture'] as const)('rejects a replaced local capture %s without normalizing the proposal', async field => {
    const id = await prepared(), observed = await local(id), capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), changed = structuredClone(capture), proposed = [...capture.lane.clipIds].reverse();
    if (field === 'projectName' || field === 'variantName') changed[field] = 'Replaced literal name';
    else if (field === 'expectedProject') changed.review.expectedProject.revision += 1;
    else if (field === 'expectedVariant') changed.review.expectedVariant.revision += 1;
    else changed.review.comparison.comparisonCapture.variantRevision += 1;
    expect(() => producerFunction()(changed, observed.project, observed.variant, proposed)).toThrow(); expect(proposed).toEqual([...capture.lane.clipIds].reverse());
  });
  it.each(['name', 'active', 'trackId', 'clipIds'] as const)('keeps a stale local %s proposal after the current comparison row changed', async field => {
    const id = await prepared(), observed = await local(id), capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), current = structuredClone(observed), proposed = [...capture.lane.clipIds].reverse();
    const lane = current.review.comparison.variantTakeLaneNames!.find(value => value.takeLaneId === targetId)!;
    if (field === 'name') lane.name = 'Current changed title'; else if (field === 'active') lane.active = !lane.active; else if (field === 'trackId') lane.trackId = audioTrackId; else lane.clipIds.reverse();
    expect(() => producerFunction()({ ...capture, review: current.review }, current.project, current.variant, proposed)).toThrow(); expect(proposed).toEqual([...capture.lane.clipIds].reverse());
  });
  it.each([
    ['same order', (ids: string[]) => [...ids]], ['remove member', (ids: string[]) => ids.slice(1)], ['add member', (ids: string[]) => [...ids, 'foreign']],
    ['replace member', (ids: string[]) => ['foreign', ids[1]]], ['duplicate member', (ids: string[]) => [ids[0], ids[0]]],
  ] as const)('refuses the local %s proposal while preserving the input array', async (_label, change) => {
    const id = await prepared(), observed = await local(id), capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), proposal = change(capture.lane.clipIds), exact = [...proposal];
    expect(() => producerFunction()(capture, observed.project, observed.variant, proposal)).toThrow('Choose a different order'); expect(proposal).toEqual(exact);
  });
  it('does not invent a permutation for an observed empty lane', async () => {
    const id = await prepared(), observed = await local(id), capture = captureFunction()(observed.review, observed.project, observed.variant, emptyLaneId), proposal: string[] = [];
    expect(() => producerFunction()(capture, observed.project, observed.variant, proposal)).toThrow('Choose a different order'); expect(proposal).toEqual([]);
  });
  it.each([
    ['exact multiplicities', ['a', 'a', 'b'], ['b', 'a', 'a'], true],
    ['changed multiplicities', ['a', 'a', 'b'], ['b', 'b', 'a'], false],
    ['removed repeat', ['a', 'a', 'b'], ['b', 'a'], false],
    ['same empty arrays', [], [], true],
    ['foreign member', ['a', 'b'], ['a', 'c'], false],
  ] as Array<[string, string[], string[], boolean]>)('multiset predicate checks %s without sorting or deduplicating either array', (_label, before, proposed, expected) => {
    const fn = (humanVariants as unknown as { sameVariantTakeLaneClipMembers?: (before: readonly string[], proposed: readonly string[]) => boolean }).sameVariantTakeLaneClipMembers;
    expect(typeof fn).toBe('function'); const originalBefore = [...before], originalProposed = [...proposed]; expect(fn!(before, proposed)).toBe(expected); expect(before).toEqual(originalBefore); expect(proposed).toEqual(originalProposed);
  });
  it('preserves repeated observed occurrences in the local packet without claiming invalid duplicate project records can commit', async () => {
    const id = await prepared(), observed = await local(id), row = observed.review.comparison.variantTakeLaneNames!.find(lane => lane.takeLaneId === targetId)!; row.clipIds = [row.clipIds[0], row.clipIds[0], row.clipIds[1]];
    const capture = captureFunction()(observed.review, observed.project, observed.variant, targetId), proposal = [row.clipIds[2], row.clipIds[0], row.clipIds[1]];
    expect(producerFunction()(capture, observed.project, observed.variant, proposal).clipIds).toEqual(proposal); expect(capture.lane.clipIds).toEqual(row.clipIds);
  });
});
