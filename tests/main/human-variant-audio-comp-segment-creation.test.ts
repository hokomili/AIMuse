import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type CompSegment, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type LaneValues = { takeLaneId: string; createdAt: string; revision: number; name: string; trackId: string; active: boolean; clipIds: string[]; track: { trackId: string; createdAt: string; revision: number; name: string; kind: 'audio' } };
type CreationComparison = HumanVariantComparison & { variantAudioCompTakeLanes?: LaneValues[] };
interface CreationCapture { review: model.VariantReview & { comparison: CreationComparison }; lane: LaneValues; expectedTrack: { trackId: string; createdAt: string; revision: number }; expectedTakeLane: { takeLaneId: string; createdAt: string; revision: number }; projectName: string; variantName: string }
interface CreationRequest { action: 'add-comp-segment'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant']; expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedTrack: CreationCapture['expectedTrack']; expectedTakeLane: CreationCapture['expectedTakeLane']; startTick: number; endTick: number }
const original = 'Main project name stays.', originalClip = ' Original <img src=x> &🙂 \n', originalLane = ' Original <img src=x> &🙂 \n';
describe('trusted captured new variant audio comp segment proposals', () => {
  let root: string, serial = 0, projectId: string, midiId: string, audioId: string, instrumentId: string, audioTrackId: string, sourceFile: string, instrumentLaneId: string, audioLaneId: string, emptyLaneId: string, targetAudioLaneId: string, emptyAudioLaneId: string, targetAudioClipId: string;
  let primarySegmentId: string, peerSegmentId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_AUDIO_COMP_CREATION_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-audio-comp-creation-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) }; projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = original; project.lyrics = 'Main lyrics remain.\n';
    const master = createTrack('master', 'Master stays', '#123456'), instrument = createTrack('instrument', 'Instrument stays', ''), audioTrack = createTrack('audio', 'Audio stays', 'Color &🙂'); instrument.routing.outputTrackId = master.id; audioTrack.routing.outputTrackId = master.id; instrumentId = instrument.id; audioTrackId = audioTrack.id;
    midiId = createId('clip'); audioId = createId('clip'); const assetId = createId('asset');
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
    targetAudioLaneId = createId('take'); emptyAudioLaneId = createId('take'); targetAudioClipId = createId('clip');
    const targetWave = { ...structuredClone(wave), ...entity(targetAudioClipId), name: 'Other audio take stays', takeLaneId: targetAudioLaneId }, targetCompanion = { ...structuredClone(wave), ...entity(createId('clip')), name: 'Other audio companion stays', takeLaneId: targetAudioLaneId }; audioTrack.clipIds.push(targetWave.id, targetCompanion.id); project.clips[targetWave.id] = targetWave; project.clips[targetCompanion.id] = targetCompanion;
    project.takeLanes = Object.fromEntries([
      { ...entity(instrumentLaneId), name: originalLane, trackId: instrumentId, active: true, clipIds: [companion.id, midiId] },
      { ...entity(audioLaneId), name: originalLane, trackId: audioTrackId, active: false, clipIds: [audioCompanion.id, audioId] },
      { ...entity(emptyLaneId), name: originalLane, trackId: instrumentId, active: false, clipIds: [] },
      { ...entity(targetAudioLaneId), name: ' Different <b> take &🙂 \n', trackId: audioTrackId, active: true, clipIds: [targetCompanion.id, targetWave.id] },
      { ...entity(emptyAudioLaneId), name: 'Empty same-track audio take', trackId: audioTrackId, active: false, clipIds: [] },
    ].map(lane => [lane.id, lane]));
    const segment = { ...entity(createId('comp')), trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 240, endTick: 960 }; project.compSegments[segment.id] = segment; primarySegmentId = segment.id; const peerSegment = { ...entity(createId('comp')), trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 1920, endTick: 2880 }; peerSegmentId = peerSegment.id; project.compSegments[peerSegment.id] = peerSegment; const instrumentSegment = { ...entity(createId('comp')), trackId: instrumentId, takeLaneId: instrumentLaneId, startTick: 0, endTick: 1 }; project.compSegments[instrumentSegment.id] = instrumentSegment;
    sourceFile = join(root, 'recorded-source.bin'); const source = Buffer.from('Recorded source bytes remain exact.'); await writeFile(sourceFile, source);
    project.assets[assetId] = { ...entity(assetId), kind: 'audio', name: 'Recorded audio', mimeType: 'audio/wav', sha256: createHash('sha256').update(source).digest('hex'), byteLength: source.length, storage: 'linked', externalPath: sourceFile, sampleRate: 48000, channels: 2, durationSamples: 8192, source: 'import' };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try { expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); }
    finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });

  const main = () => projects.getProject(projectId)!;
  function frame(variantId: string) { const project = main(), variant = project.variants[variantId]; return { expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: variant.status as 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  const observedLane = (project: AIMuseProject, laneId = audioLaneId): LaneValues => { const lane = project.takeLanes[laneId], track = project.tracks[lane.trackId]; return { takeLaneId: lane.id, createdAt: lane.createdAt, revision: lane.revision, name: lane.name, trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds], track: { trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: 'audio' } }; };
  const prepared = async () => (await projects.createBranch(projectId, 'Audio comp creation proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<CreationComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id: string, laneId = audioLaneId, startTick = 960, endTick = 1920): Promise<CreationRequest> { const branch = (await projects.getBranch(id))!, lane = branch.takeLanes[laneId], track = branch.tracks[lane.trackId]; return { action: 'add-comp-segment', ...frame(id), expectedComparison: (await compare(id)).comparisonCapture, expectedTrack: { trackId: track.id, createdAt: track.createdAt, revision: track.revision }, expectedTakeLane: { takeLaneId: lane.id, createdAt: lane.createdAt, revision: lane.revision }, startTick, endTick }; }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, expectedProject: frame(id).expectedProject, expectedVariant: frame(id).expectedVariant as model.VariantReview['expectedVariant'], comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantCompSegmentCreationDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, takeLaneId: string) => CreationCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantCompSegmentCreationRequest; expect(typeof fn).toBe('function'); return fn as (capture: CreationCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, startTick: number, endTick: number) => CreationRequest; }
  function optionsFunction() { const fn = (model as unknown as Record<string, unknown>).variantCompSegmentCreationDraftOptions; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => LaneValues[]; }
  function music(before: AIMuseProject, after: AIMuseProject, exceptSegment?: string) { for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) { if (key === 'compSegments' && exceptSegment) { const a = { ...after.compSegments }, b = { ...before.compSegments }; delete a[exceptSegment]; expect(a).toEqual(b); expect(Object.hasOwn(after.compSegments, exceptSegment)).toBe(true); } else expect(after[key]).toEqual(before[key]); } }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = (await projects.getBranch(id))!, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes(); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes); }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }


  it('creates one guarded HUMAN segment preserving lanes clips peers Main and retained source bytes', async () => {
    const id = await prepared(), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.keys(saved.compSegments).filter(key => !Object.hasOwn(branch.compSegments, key)); expect(added).toHaveLength(1);
    const segment: CompSegment = saved.compSegments[added[0]]; expect(segment).toMatchObject({ id: added[0], trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 960, endTick: 1920 });
    expect(segment.id).not.toBe(primarySegmentId); music(branch, saved, segment.id); music(before, main()); expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
    const tx = spy.mock.calls[0][1]; expect(tx.operations).toHaveLength(1); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(value);
    expect(tx.operations[0]).toMatchObject({ kind: 'comp-segment.upsert', segment: { id: segment.id, trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 960, endTick: 1920 }, expectedAudioComp: { projectId, track: { id: audioTrackId }, segments: expect.any(Array), lanes: expect.any(Array), clips: expect.any(Array) } });
    expect(Object.keys(tx.operations[0]).sort()).toEqual(['expectedAudioComp', 'kind', 'segment']);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('undoes creation and redoes the exact new segment identity and record', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.values(saved.compSegments).find(row => !Object.hasOwn(branch.compSegments, row.id))!;
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.compSegments).toEqual(branch.compSegments);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); const redone = (await projects.getBranch(id))!; expect(redone.compSegments[added.id]).toEqual(added); music(branch, redone, added.id);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('permits a compared empty audio take without creating or moving clips', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id, emptyAudioLaneId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.values(saved.compSegments).find(row => !Object.hasOwn(branch.compSegments, row.id))!; expect(added.takeLaneId).toBe(emptyAudioLaneId); music(branch, saved, added.id);
  });
  it('creates the first audio comp segment without requiring an existing audio segment', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); delete changed.compSegments[primarySegmentId]; delete changed.compSegments[peerSegmentId]; entry.current = changed;
    const branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.values(saved.compSegments).find(row => row.trackId === audioTrackId)!; music(branch, saved, added.id);
  });
  it('retains safe authored bounds beyond clip coverage without silently cropping', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, audioLaneId, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, added = Object.values(saved.compSegments).find(row => !Object.hasOwn(branch.compSegments, row.id))!; expect(added.endTick).toBe(Number.MAX_SAFE_INTEGER); music(branch, saved, added.id);
  });
  it.each(['trackId', 'trackCreation', 'trackRevision', 'laneId', 'laneCreation', 'laneRevision'] as const)('refuses changed %s captured owner frame before graph effects', async field => {
    const id = await prepared(), value = await request(id);
    if (field === 'trackId') value.expectedTrack.trackId = 'missing'; else if (field === 'trackCreation') value.expectedTrack.createdAt = '2026-10-07T00:00:00.000Z'; else if (field === 'trackRevision') value.expectedTrack.revision++;
    else if (field === 'laneId') value.expectedTakeLane.takeLaneId = 'missing'; else if (field === 'laneCreation') value.expectedTakeLane.createdAt = '2026-10-07T00:00:00.000Z'; else value.expectedTakeLane.revision++;
    const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('refuses instrument lane creation even with freshly compared frames', async () => { const id = await prepared(), value = await request(id, instrumentLaneId), calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls); });
  it('refuses a lane captured on a different track', async () => { const id = await prepared(), value = await request(id, instrumentLaneId); value.expectedTrack = (await request(id)).expectedTrack; await refuse(value, id); });
  it.each(['laneName', 'laneOrder', 'laneActive', 'trackName', 'peerRange'] as const)('refuses same-revision cached %s drift before preparation', async field => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (field === 'laneName') changed.takeLanes[audioLaneId].name += 'changed'; else if (field === 'laneOrder') changed.takeLanes[audioLaneId].clipIds.reverse(); else if (field === 'laneActive') changed.takeLanes[audioLaneId].active = !changed.takeLanes[audioLaneId].active; else if (field === 'trackName') changed.tracks[audioTrackId].name += 'changed'; else changed.compSegments[peerSegmentId].endTick++;
    entry.current = changed; const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['stateSha256', 'extraCaptureId'] as const)('refuses forged opaque comparison %s', async field => { const id = await prepared(), value = await request(id); (value.expectedComparison as unknown as Record<string, unknown>)[field === 'extraCaptureId' ? 'captureId' : field] = field === 'stateSha256' ? 'f'.repeat(64) : 'forged'; await refuse(value, id); });
  it('rechecks the comparison after queued work before adding a record', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; }); const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value);
    const entry = privateBranch(id), changed = structuredClone(entry.current); changed.takeLanes[audioLaneId].active = !changed.takeLanes[audioLaneId].active; entry.current = changed; const before = structuredClone(main()), calls = audio.prepareProject.mock.calls.length; release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(calls); expect(await projects.getBranch(id)).toEqual(changed);
  });
  it('aborts late owner drift during graph preparation before journal installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].endTick++; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
  it.each(['duplicate lane clip', 'missing clip', 'reciprocal lane', 'MIDI selected', 'overlap peer'] as const)('refuses invalid complete audio subject %s before effects', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (mode === 'duplicate lane clip') changed.takeLanes[audioLaneId].clipIds.push(audioId); else if (mode === 'missing clip') delete changed.clips[audioId]; else if (mode === 'reciprocal lane') changed.clips[audioId].takeLaneId = targetAudioLaneId;
    else if (mode === 'MIDI selected') changed.clips[audioId] = { ...changed.clips[audioId], kind: 'midi', notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] } as Clip;
    else changed.compSegments[peerSegmentId].startTick = 1800;
    entry.current = changed; const value = await request(id), calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each([[-1, 10], [0.5, 10], [10, 10], [20, 10], [0, Infinity], [0, Number.MAX_SAFE_INTEGER + 1]])('rejects invalid authored bounds %s to %s', async (start, end) => { const id = await prepared(), value = await request(id, audioLaneId, start, end); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id); });
  it('admits only captured owner frames and bounds without raw operation or identity authority', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    for (const field of ['operations', 'segmentId', 'takeLaneId', 'expectedAudioComp']) { const invalid = { ...value, [field]: field === 'operations' ? [] : field === 'expectedAudioComp' ? {} : 'caller-selected' }; expect(HumanVariantRequestSchema.safeParse(invalid).success).toBe(false); await refuse(invalid, id); }
    for (const field of ['expectedProject', 'expectedVariant', 'expectedComparison', 'expectedTrack', 'expectedTakeLane']) { const invalid = { ...value } as Record<string, unknown>; delete invalid[field]; expect(HumanVariantRequestSchema.safeParse(invalid).success).toBe(false); await refuse(invalid, id); }
  });
  it('compares only own audio lanes including empty ones and complete detached track originals', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id); expect(comparison.variantAudioCompTakeLanes).toEqual([audioLaneId, targetAudioLaneId, emptyAudioLaneId].map(laneId => observedLane(branch, laneId)));
    comparison.variantAudioCompTakeLanes![0].clipIds.reverse(); comparison.variantAudioCompTakeLanes![0].track.name = 'Detached'; expect((await projects.getBranch(id))!.takeLanes[audioLaneId]).toEqual(branch.takeLanes[audioLaneId]); expect((await projects.getBranch(id))!.tracks[audioTrackId].name).toBe(branch.tracks[audioTrackId].name);
  });
  it('captures complete detached lane track originals and literal owners then produces detached creation frames', async () => {
    const id = await prepared(), current = await local(id), branch = (await projects.getBranch(id))!, capture = captureFunction()(current.review, current.project, current.variant, audioLaneId);
    expect(capture.lane).toEqual(observedLane(branch)); expect(capture.projectName).toBe(current.project.name); expect(capture.variantName).toBe(current.variant.name);
    const packet = producerFunction()(capture, current.project, current.variant, 960, 1920); expect(packet).toEqual(await request(id)); expect(Object.keys(packet).sort()).toEqual(['action', 'endTick', 'expectedComparison', 'expectedProject', 'expectedTakeLane', 'expectedTrack', 'expectedVariant', 'startTick']);
    packet.expectedTrack.revision++; packet.expectedTakeLane.revision++; packet.expectedProject.revision++; packet.expectedVariant.revision++; packet.expectedComparison.stateSha256 = 'e'.repeat(64);
    expect(capture.expectedTrack.revision).toBe(branch.tracks[audioTrackId].revision); expect(capture.expectedTakeLane.revision).toBe(branch.takeLanes[audioLaneId].revision); expect(capture.review.expectedProject.revision).toBe(current.project.revision); expect(capture.review.expectedVariant.revision).toBe(current.variant.revision);
    capture.lane.clipIds.reverse(); capture.lane.track.name = 'Detached'; capture.review.comparison.variantAudioCompTakeLanes![0].active = true; expect(current.review.comparison.variantAudioCompTakeLanes![0]).toEqual(observedLane(branch));
  });
  it('keeps all 123 compared audio lane choices without truncation or Main substitution', async () => {
    const id = await prepared(), current = await local(id), first = current.review.comparison.variantAudioCompTakeLanes![0], rows = Array.from({ length: 123 }, (_, i) => ({ ...structuredClone(first), takeLaneId: 'literal audio lane ' + i + ' &🙂' }));
    const review = { ...current.review, comparison: { ...current.review.comparison, variantAudioCompTakeLanes: rows } }, options = optionsFunction()(review, current.project, current.variant); expect(options).toEqual(rows); expect(options).toHaveLength(123); options[122].clipIds.reverse(); expect(rows[122].clipIds).toEqual(first.clipIds);
  });
  it.each(['missing', 'duplicate', 'wrong track', 'inconsistent track'] as const)('refuses %s compared choices without fallback', async mode => {
    const id = await prepared(), current = await local(id), comparison = structuredClone(current.review.comparison);
    if (mode === 'missing') comparison.variantAudioCompTakeLanes = undefined; else if (mode === 'duplicate') comparison.variantAudioCompTakeLanes!.push(structuredClone(comparison.variantAudioCompTakeLanes![0])); else if (mode === 'wrong track') comparison.variantAudioCompTakeLanes![0].trackId = 'wrong'; else comparison.variantAudioCompTakeLanes![1].track.name = 'Inconsistent';
    expect(() => captureFunction()({ ...current.review, comparison }, current.project, current.variant, audioLaneId)).toThrow();
  });
  it.each(['projectName', 'variantName', 'laneOrder', 'trackName', 'expectedLane', 'expectedTrack'] as const)('retains the unsent capture when %s changes', async field => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, audioLaneId);
    if (field === 'projectName') capture.projectName = 'another owner'; else if (field === 'variantName') capture.variantName = 'another variant'; else if (field === 'laneOrder') capture.lane.clipIds.reverse(); else if (field === 'trackName') capture.lane.track.name = 'Changed'; else if (field === 'expectedLane') capture.expectedTakeLane.revision++; else capture.expectedTrack.revision++;
    const before = structuredClone(capture); expect(() => producerFunction()(capture, current.project, current.variant, 960, 1920)).toThrow(); expect(capture).toEqual(before);
  });
  it.each(['project revision', 'project creation', 'variant revision', 'variant creation'] as const)('refuses stale %s retaining authored capture', async field => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, audioLaneId), before = structuredClone(capture), project = structuredClone(current.project), variant = { ...current.variant };
    if (field === 'project revision') project.revision++; else if (field === 'project creation') project.createdAt = '2026-10-07T00:00:00.000Z'; else if (field === 'variant revision') variant.revision++; else variant.createdAt = '2026-10-07T00:00:00.000Z';
    expect(() => producerFunction()(capture, project, variant, 960, 1920)).toThrow(); expect(capture).toEqual(before);
  });
  it.each(['active', 'clip identity', 'track kind'] as const)('refuses incomplete compared %s original', async field => {
    const id = await prepared(), current = await local(id), comparison = structuredClone(current.review.comparison), row = comparison.variantAudioCompTakeLanes![0];
    if (field === 'active') delete (row as Partial<LaneValues>).active; else if (field === 'clip identity') row.clipIds[0] = ''; else (row.track as { kind: string }).kind = 'instrument';
    expect(() => captureFunction()({ ...current.review, comparison }, current.project, current.variant, audioLaneId)).toThrow();
  });
  it('requires the exact chosen compared lane and never substitutes an instrument or peer lane', async () => { const id = await prepared(), current = await local(id); expect(() => captureFunction()(current.review, current.project, current.variant, instrumentLaneId)).toThrow(); expect(() => captureFunction()(current.review, current.project, current.variant, 'removed-lane')).toThrow(); });
});
