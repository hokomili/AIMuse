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

type SegmentValues = Pick<CompSegment, 'createdAt' | 'revision' | 'trackId' | 'takeLaneId' | 'startTick' | 'endTick'> & { segmentId: string };
type SegmentComparison = HumanVariantComparison & { variantCompSegments?: SegmentValues[] };
interface SegmentCapture { review: model.VariantReview & { comparison: SegmentComparison }; segment: SegmentValues; expectedCompSegment: { segmentId: string; createdAt: string; revision: number }; projectName: string; variantName: string }
interface SegmentRequest { action: 'edit-comp-segment-range'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant']; expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedCompSegment: SegmentCapture['expectedCompSegment']; startTick: number; endTick: number }
const original = 'Main project name stays.', originalClip = ' Original <img src=x> &🙂 \n', originalLane = ' Original <img src=x> &🙂 \n';
describe('trusted captured existing variant audio comp range proposals', () => {
  let root: string, serial = 0, projectId: string, midiId: string, audioId: string, instrumentId: string, audioTrackId: string, sourceFile: string, instrumentLaneId: string, audioLaneId: string, emptyLaneId: string;
  let primarySegmentId: string, peerSegmentId: string, instrumentSegmentId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_AUDIO_COMP_RANGE_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-audio-comp-range-')); await mkdir(root, { recursive: true });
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
    project.takeLanes = Object.fromEntries([
      { ...entity(instrumentLaneId), name: originalLane, trackId: instrumentId, active: true, clipIds: [companion.id, midiId] },
      { ...entity(audioLaneId), name: originalLane, trackId: audioTrackId, active: false, clipIds: [audioCompanion.id, audioId] },
      { ...entity(emptyLaneId), name: originalLane, trackId: instrumentId, active: false, clipIds: [] },
    ].map(lane => [lane.id, lane]));
    const segment = { ...entity(createId('comp')), trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 240, endTick: 960 }; project.compSegments[segment.id] = segment; primarySegmentId = segment.id; const peerSegment = { ...entity(createId('comp')), trackId: audioTrackId, takeLaneId: audioLaneId, startTick: 1920, endTick: 2880 }; peerSegmentId = peerSegment.id; project.compSegments[peerSegment.id] = peerSegment; const instrumentSegment = { ...entity(createId('comp')), trackId: instrumentId, takeLaneId: instrumentLaneId, startTick: 0, endTick: 1 }; instrumentSegmentId = instrumentSegment.id; project.compSegments[instrumentSegment.id] = instrumentSegment;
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
  const observedSegment = (project: AIMuseProject, segmentId = primarySegmentId): SegmentValues => { const segment = project.compSegments[segmentId]; return { segmentId, createdAt: segment.createdAt, revision: segment.revision, trackId: segment.trackId, takeLaneId: segment.takeLaneId, startTick: segment.startTick, endTick: segment.endTick }; };
  const prepared = async () => (await projects.createBranch(projectId, 'Audio comp range proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<SegmentComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id: string, startTick = 300, endTick = 1080): Promise<SegmentRequest> { const branch = (await projects.getBranch(id))!, segment = branch.compSegments[primarySegmentId]; return { action: 'edit-comp-segment-range', ...frame(id), expectedComparison: (await compare(id)).comparisonCapture, expectedCompSegment: { segmentId: segment.id, createdAt: segment.createdAt, revision: segment.revision }, startTick, endTick }; }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, expectedProject: frame(id).expectedProject, expectedVariant: frame(id).expectedVariant as model.VariantReview['expectedVariant'], comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantCompSegmentRangeDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, segmentId: string) => SegmentCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantCompSegmentRangeEditRequest; expect(typeof fn).toBe('function'); return fn as (capture: SegmentCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, startTick: number, endTick: number) => SegmentRequest; }
  function music(before: AIMuseProject, after: AIMuseProject, exceptSegment?: string) { for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) { if (key === 'compSegments' && exceptSegment) { const a = { ...after.compSegments }, b = { ...before.compSegments }; delete a[exceptSegment]; delete b[exceptSegment]; expect(a).toEqual(b); const old = { ...before.compSegments[exceptSegment] }, next = { ...after.compSegments[exceptSegment] }; for (const field of ['startTick', 'endTick', 'revision', 'updatedAt', 'updatedBy'] as const) { delete (old as unknown as Record<string, unknown>)[field]; delete (next as unknown as Record<string, unknown>)[field]; } expect(next).toEqual(old); } else expect(after[key]).toEqual(before[key]); } }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = (await projects.getBranch(id))!, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes(); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes); }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }

  it('commits one guarded HUMAN audio range preserving its lane peers all sound records Main and retained source bytes', async () => {
    const id = await prepared(), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, selected = saved.compSegments[primarySegmentId]; expect(selected).toMatchObject({ startTick: 300, endTick: 1080, takeLaneId: audioLaneId, trackId: audioTrackId, revision: branch.compSegments[primarySegmentId].revision + 1, updatedBy: HUMAN_ACTOR.id });
    music(branch, saved, primarySegmentId); music(before, main()); expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
    const operation = spy.mock.calls[0][1].operations[0]; expect(spy).toHaveBeenCalledTimes(1); expect(spy.mock.calls[0][1].operations).toHaveLength(1); expect(operation).toMatchObject({ kind: 'comp-segment.upsert', segment: { ...branch.compSegments[primarySegmentId], startTick: 300, endTick: 1080 }, expectedRevision: branch.compSegments[primarySegmentId].revision, expectedAudioComp: { projectId, track: { id: audioTrackId }, segments: expect.any(Array), lanes: expect.any(Array), clips: expect.any(Array) } });
    expect(spy.mock.calls[0][1].actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(value);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('returns complete seven-field originals for all unchanged audio comp segments and excludes instrument segments', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id);
    expect(comparison.variantCompSegments).toEqual([observedSegment(branch, primarySegmentId), observedSegment(branch, peerSegmentId)]);
    expect(comparison.variantCompSegments?.some(row => row.segmentId === instrumentSegmentId)).toBe(false);
    comparison.variantCompSegments![0].startTick = 999; expect((await projects.getBranch(id))!.compSegments[primarySegmentId].startTick).toBe(240);
  });
  it('restores the prior variant range through project Undo and Redo without changing sound bytes', async () => {
    const id = await prepared(), originalRange = (await projects.getBranch(id))!.compSegments[primarySegmentId], bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.compSegments[primarySegmentId]).toEqual(originalRange);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.compSegments[primarySegmentId]).toMatchObject({ startTick: 300, endTick: 1080 });
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it.each([[240, 960], [300, 2000]] as const)('refuses unchanged or overlapping range %s..%s without graph preparation or installation', async (start, end) => {
    const id = await prepared(), count = audio.prepareProject.mock.calls.length; await refuse(await request(id, start, end), id); expect(audio.prepareProject.mock.calls).toHaveLength(count);
  });
  it('refuses a current instrument segment instead of expanding audio comp authority', async () => {
    const id = await prepared(), value = await request(id), segment = (await projects.getBranch(id))!.compSegments[instrumentSegmentId];
    value.expectedCompSegment = { segmentId: segment.id, createdAt: segment.createdAt, revision: segment.revision }; value.startTick = 1; value.endTick = 2; await refuse(value, id);
  });
  it.each(['segmentId', 'createdAt', 'revision'] as const)('refuses a changed selected comp segment %s frame', async field => {
    const id = await prepared(), value = await request(id); if (field === 'segmentId') value.expectedCompSegment.segmentId = 'missing-segment'; else if (field === 'createdAt') value.expectedCompSegment.createdAt = '2026-10-07T00:00:00.000Z'; else value.expectedCompSegment.revision++; await refuse(value, id);
  });
  it.each(['startTick', 'endTick', 'peerRange'] as const)('refuses same-revision cached branch %s drift before graph preparation', async field => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (field === 'startTick') changed.compSegments[primarySegmentId].startTick++; else if (field === 'endTick') changed.compSegments[primarySegmentId].endTick++; else changed.compSegments[peerSegmentId].endTick++;
    entry.current = changed; const count = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(count);
  });
  it('rechecks the captured owner after queued work before producing the comp operation', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value);
    const entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].endTick++; entry.current = changed; const count = audio.prepareProject.mock.calls.length, before = structuredClone(main()); release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(count);
  });
  it('refuses stale owner drift during graph preparation and aborts the candidate without journal installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].endTick++; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
  it('admits a strict packet with exact frames and a changed safe whole range', async () => { const id = await prepared(); expect(HumanVariantRequestSchema.safeParse(await request(id, 0, 1)).success).toBe(true); });
  const invalidBounds: Array<[string, unknown, unknown]> = [['negative start', -1, 1], ['negative end', 0, -1], ['fraction start', 0.25, 1], ['fraction end', 0, 1.5], ['same bounds', 1, 1], ['reversed bounds', 2, 1], ['unsafe start', Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER], ['unsafe end', 0, Number.MAX_SAFE_INTEGER + 1], ['string start', '0', 1], ['string end', 0, '1'], ['NaN start', Number.NaN, 1], ['infinite end', 0, Number.POSITIVE_INFINITY]];
  it.each(invalidBounds)('refuses strict request %s without coercion', async (_label, startTick, endTick) => { const id = await prepared(), value = { ...await request(id), startTick, endTick }; expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id); });
  it.each(['operations', 'takeLaneId'] as const)('rejects extra packet %s instead of accepting replacement lane or operation authority', async field => { const id = await prepared(), value = { ...await request(id), [field]: field === 'operations' ? [] : instrumentLaneId }; expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id); });

  it('captures complete detached originals and literal owners then produces a detached guarded range packet', async () => {
    const id = await prepared(), current = await local(id), branch = (await projects.getBranch(id))!, capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId);
    expect(capture.segment).toEqual(observedSegment(branch)); expect(capture.projectName).toBe(current.project.name); expect(capture.variantName).toBe(current.variant.name);
    const packet = producerFunction()(capture, current.project, current.variant, 300, 1080); expect(packet).toEqual(await request(id));
    packet.expectedCompSegment.revision++; packet.expectedComparison.stateSha256 = 'e'.repeat(64); capture.segment.startTick++;
    expect(current.review.comparison.variantCompSegments![0]).toEqual(observedSegment(branch)); expect(current.review.comparison.comparisonCapture.stateSha256).not.toBe('e'.repeat(64));
  });
  it.each(['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const)('refuses malformed compared original %s without Main fallback', async field => {
    const id = await prepared(), current = await local(id), fn = captureFunction(), comparison = { ...current.review.comparison, variantCompSegments: [(await projects.getBranch(id))!.compSegments[primarySegmentId]].map(segment => observedSegment({ ...current.project, compSegments: { [segment.id]: segment } })) };
    const row = comparison.variantCompSegments[0] as unknown as Record<string, unknown>; row[field] = field === 'revision' ? -1 : field === 'startTick' ? -1 : field === 'endTick' ? 0 : field === 'createdAt' ? 'bad-date' : '';
    expect(() => fn({ ...current.review, comparison }, current.project, current.variant, primarySegmentId)).toThrow();
  });
  it.each(['missing', 'duplicate'] as const)('refuses %s compared choices without substitution', async mode => {
    const id = await prepared(), current = await local(id), fn = captureFunction(), row = observedSegment((await projects.getBranch(id))!), comparison = { ...current.review.comparison, variantCompSegments: mode === 'missing' ? undefined : [row, { ...row }] };
    expect(() => fn({ ...current.review, comparison }, current.project, current.variant, primarySegmentId)).toThrow();
  });
  it.each(['projectName', 'variantName', 'segmentRange'] as const)('preserves the local input when captured %s changed before Save', async field => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId);
    if (field === 'projectName') capture.projectName = 'different owner'; else if (field === 'variantName') capture.variantName = 'different variant'; else capture.segment.endTick++;
    const before = structuredClone(capture); expect(() => producerFunction()(capture, current.project, current.variant, 300, 1080)).toThrow(); expect(capture).toEqual(before);
  });
  it.each([[240, 960], [-1, 960], [240, 240], [960, 240], [0, Number.POSITIVE_INFINITY]] as const)('refuses unchanged or invalid authored pure range %s..%s without mutating the capture', async (start, end) => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId), before = structuredClone(capture); expect(() => producerFunction()(capture, current.project, current.variant, start, end)).toThrow(); expect(capture).toEqual(before);
  });
  it('refuses MIDI content on the selected audio take lane through the existing comp validation without engine effects', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), midi = changed.clips[midiId];
    if (midi.kind !== 'midi') throw new Error('Expected the retained MIDI fixture.');
    changed.clips[audioId] = { ...midi, id: audioId, trackId: audioTrackId, takeLaneId: audioLaneId }; entry.current = changed;
    const value = await request(id, 0, 1), calls = audio.prepareProject.mock.calls.length;
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
});
