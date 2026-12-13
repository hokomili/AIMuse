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
interface SegmentRequest { action: 'delete-comp-segment'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant']; expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedCompSegment: SegmentCapture['expectedCompSegment'] }
const original = 'Main project name stays.', originalClip = ' Original <img src=x> &🙂 \n', originalLane = ' Original <img src=x> &🙂 \n';
describe('trusted captured existing variant audio comp segment removal proposals', () => {
  let root: string, serial = 0, projectId: string, midiId: string, audioId: string, instrumentId: string, audioTrackId: string, sourceFile: string, instrumentLaneId: string, audioLaneId: string, emptyLaneId: string, targetAudioLaneId: string, emptyAudioLaneId: string, targetAudioClipId: string;
  let primarySegmentId: string, peerSegmentId: string, instrumentSegmentId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_AUDIO_COMP_REMOVAL_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-audio-comp-removal-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => (await projects.createBranch(projectId, 'Audio comp removal proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<SegmentComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id: string, segmentId = primarySegmentId): Promise<SegmentRequest> { const branch = (await projects.getBranch(id))!, segment = branch.compSegments[segmentId]; return { action: 'delete-comp-segment', ...frame(id), expectedComparison: (await compare(id)).comparisonCapture, expectedCompSegment: { segmentId: segment.id, createdAt: segment.createdAt, revision: segment.revision } }; }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, expectedProject: frame(id).expectedProject, expectedVariant: frame(id).expectedVariant as model.VariantReview['expectedVariant'], comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantCompSegmentRemovalDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, segmentId: string) => SegmentCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantCompSegmentRemovalRequest; expect(typeof fn).toBe('function'); return fn as (capture: SegmentCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => SegmentRequest; }
  function optionsFunction() { const fn = (model as unknown as Record<string, unknown>).variantCompSegmentRemovalDraftOptions; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => SegmentValues[]; }
  function music(before: AIMuseProject, after: AIMuseProject, exceptSegment?: string) { for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) { if (key === 'compSegments' && exceptSegment) { const a = { ...after.compSegments }, b = { ...before.compSegments }; delete b[exceptSegment]; expect(a).toEqual(b); expect(Object.hasOwn(after.compSegments, exceptSegment)).toBe(false); } else expect(after[key]).toEqual(before[key]); } }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = (await projects.getBranch(id))!, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes(); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes); }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }


  it('deletes one guarded HUMAN segment preserving all lanes clips peers Main and retained source bytes', async () => {
    const id = await prepared(), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(Object.hasOwn(saved.compSegments, primarySegmentId)).toBe(false); music(branch, saved, primarySegmentId); music(before, main());
    expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
    expect(spy).toHaveBeenCalledTimes(1); expect(spy.mock.calls[0][1].operations).toHaveLength(1);
    const operation = spy.mock.calls[0][1].operations[0];
    expect(operation).toMatchObject({ kind: 'comp-segment.delete', segmentId: primarySegmentId, expectedRevision: branch.compSegments[primarySegmentId].revision, expectedAudioComp: { projectId, track: { id: audioTrackId, revision: branch.tracks[audioTrackId].revision }, segments: expect.any(Array), lanes: expect.any(Array), clips: expect.any(Array) } });
    expect(Object.keys(operation).sort()).toEqual(['expectedAudioComp', 'expectedRevision', 'kind', 'segmentId']);
    expect(spy.mock.calls[0][1].actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(value);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('restores the exact removed segment through project Undo and Redo while preserving source bytes', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, segment = branch.compSegments[primarySegmentId], bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.compSegments[primarySegmentId]).toEqual(segment);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); const saved = (await projects.getBranch(id))!; expect(Object.hasOwn(saved.compSegments, primarySegmentId)).toBe(false); music(branch, saved, primarySegmentId);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('removes an overlapping segment through the admitted removal helper without requiring prior playback-plan repair', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].startTick = 480; entry.current = changed;
    const before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; music(before, saved, primarySegmentId); expect(saved.compSegments[peerSegmentId]).toEqual(before.compSegments[peerSegmentId]);
  });
  it('allows removal of the final audio segment while preserving instrument records and all lane content', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); delete changed.compSegments[peerSegmentId]; entry.current = changed;
    const before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(Object.values(saved.compSegments).filter(row => row.trackId === audioTrackId)).toHaveLength(0); music(before, saved, primarySegmentId);
  });
  it('refuses an instrument comp segment before graph preparation', async () => {
    const id = await prepared(), value = await request(id), segment = (await projects.getBranch(id))!.compSegments[instrumentSegmentId];
    value.expectedCompSegment = { segmentId: segment.id, createdAt: segment.createdAt, revision: segment.revision }; const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['segmentId', 'createdAt', 'revision'] as const)('refuses a changed selected segment %s frame', async field => {
    const id = await prepared(), value = await request(id); if (field === 'segmentId') value.expectedCompSegment.segmentId = 'missing-segment'; else if (field === 'createdAt') value.expectedCompSegment.createdAt = '2026-10-07T00:00:00.000Z'; else value.expectedCompSegment.revision++; await refuse(value, id);
  });
  it.each(['startTick', 'endTick', 'lane', 'laneActive', 'laneOrder', 'peerRange'] as const)('refuses same-revision cached branch %s drift before graph preparation', async field => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (field === 'startTick') changed.compSegments[primarySegmentId].startTick++; else if (field === 'endTick') changed.compSegments[primarySegmentId].endTick++;
    else if (field === 'lane') changed.compSegments[primarySegmentId].takeLaneId = targetAudioLaneId; else if (field === 'laneActive') changed.takeLanes[audioLaneId].active = !changed.takeLanes[audioLaneId].active;
    else if (field === 'laneOrder') changed.takeLanes[audioLaneId].clipIds.reverse(); else changed.compSegments[peerSegmentId].endTick++;
    entry.current = changed; const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['captureId', 'stateSha256', 'variantId'] as const)('refuses a forged opaque comparison %s without effects', async field => {
    const id = await prepared(), value = await request(id); (value.expectedComparison as unknown as Record<string, unknown>)[field] = field === 'stateSha256' ? 'f'.repeat(64) : 'unknown-owner-capture'; const calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('rechecks the owner after queued work before deleting the record', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value);
    const entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].endTick++; entry.current = changed; const calls = audio.prepareProject.mock.calls.length, before = structuredClone(main()); release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('refuses owner drift during preparation and aborts before journal installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.compSegments[peerSegmentId].endTick++; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
  it.each(['duplicate lane clip', 'unsafe peer end'] as const)('refuses %s in the complete captured audio subject before graph effects', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (mode === 'duplicate lane clip') changed.takeLanes[audioLaneId].clipIds.push(changed.takeLanes[audioLaneId].clipIds[0]); else changed.compSegments[peerSegmentId].endTick = Number.MAX_SAFE_INTEGER + 1;
    entry.current = changed; const value = await request(id), calls = audio.prepareProject.mock.calls.length; await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('admits only the strict captured deletion packet', async () => { const id = await prepared(); expect(HumanVariantRequestSchema.safeParse(await request(id)).success).toBe(true); });
  it.each(['operations', 'segmentId', 'takeLaneId', 'startTick', 'endTick', 'expectedAudioComp'] as const)('rejects extra packet %s rather than accepting raw operation authority', async field => {
    const id = await prepared(), value = { ...await request(id), [field]: field === 'operations' ? [] : field === 'expectedAudioComp' ? {} : field.endsWith('Id') ? 'raw-id' : 1 }; expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id);
  });
  it.each(['expectedProject', 'expectedVariant', 'expectedComparison', 'expectedCompSegment'] as const)('rejects a packet without %s', async field => {
    const id = await prepared(), value = { ...await request(id) } as Record<string, unknown>; delete value[field]; expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id);
  });
  it('captures all seven detached segment originals and literal owners then produces a detached deletion packet', async () => {
    const id = await prepared(), current = await local(id), branch = (await projects.getBranch(id))!, capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId);
    expect(capture.segment).toEqual(observedSegment(branch)); expect(capture.projectName).toBe(current.project.name); expect(capture.variantName).toBe(current.variant.name);
    const packet = producerFunction()(capture, current.project, current.variant); expect(packet).toEqual(await request(id)); expect(Object.keys(packet).sort()).toEqual(['action', 'expectedCompSegment', 'expectedComparison', 'expectedProject', 'expectedVariant']);
    packet.expectedCompSegment.revision++; packet.expectedProject.revision++; packet.expectedVariant.revision++; packet.expectedComparison.stateSha256 = 'e'.repeat(64);
    expect(capture.expectedCompSegment.revision).toBe(branch.compSegments[primarySegmentId].revision); expect(capture.review.expectedProject.revision).toBe(current.project.revision); expect(capture.review.expectedVariant.revision).toBe(current.variant.revision);
    capture.segment.startTick++; capture.review.comparison.variantCompSegments!.find(row => row.segmentId === primarySegmentId)!.endTick++;
    expect(current.review.comparison.variantCompSegments!.find(row => row.segmentId === primarySegmentId)).toEqual(observedSegment(branch)); expect(current.review.comparison.comparisonCapture.stateSha256).not.toBe('e'.repeat(64));
  });
  it('keeps all 123 complete compared choices with detached exact identifiers instead of truncation or Main substitution', async () => {
    const id = await prepared(), current = await local(id), first = current.review.comparison.variantCompSegments!.find(row => row.segmentId === primarySegmentId)!;
    const rows = Array.from({ length: 123 }, (_, i) => ({ ...first, segmentId: 'literal segment ' + i + ' &🙂', startTick: i * 3, endTick: i * 3 + 2 }));
    const review = { ...current.review, comparison: { ...current.review.comparison, variantCompSegments: rows } }, options = optionsFunction()(review, current.project, current.variant);
    expect(options).toEqual(rows); expect(options).toHaveLength(123); options[122].startTick++; expect(rows[122].startTick).toBe(366);
  });
  it.each(['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const)('refuses malformed compared segment original %s without Main fallback', async field => {
    const id = await prepared(), current = await local(id), comparison = structuredClone(current.review.comparison), row = comparison.variantCompSegments!.find(row => row.segmentId === primarySegmentId)! as unknown as Record<string, unknown>;
    row[field] = field === 'revision' || field === 'startTick' ? -1 : field === 'endTick' ? 0 : field === 'createdAt' ? 'bad-date' : '';
    expect(() => captureFunction()({ ...current.review, comparison }, current.project, current.variant, primarySegmentId)).toThrow();
  });
  it.each(['missing', 'duplicate'] as const)('refuses %s compared segment choices without substitution', async mode => {
    const id = await prepared(), current = await local(id), comparison = structuredClone(current.review.comparison);
    if (mode === 'missing') comparison.variantCompSegments = undefined; else comparison.variantCompSegments!.push({ ...comparison.variantCompSegments![0] });
    expect(() => captureFunction()({ ...current.review, comparison }, current.project, current.variant, primarySegmentId)).toThrow();
  });
  it.each(['projectName', 'variantName', 'segmentRange', 'segmentTrack', 'expectedFrame'] as const)('preserves the captured removal draft when %s changes', async field => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId);
    if (field === 'projectName') capture.projectName = 'different owner'; else if (field === 'variantName') capture.variantName = 'different variant'; else if (field === 'segmentRange') capture.segment.endTick++; else if (field === 'segmentTrack') capture.segment.trackId = instrumentId; else capture.expectedCompSegment.revision++;
    const before = structuredClone(capture); expect(() => producerFunction()(capture, current.project, current.variant)).toThrow(); expect(capture).toEqual(before);
  });
  it.each(['project revision', 'project creation', 'variant revision', 'variant creation'] as const)('refuses stale %s while retaining the unsent capture', async field => {
    const id = await prepared(), current = await local(id), capture = captureFunction()(current.review, current.project, current.variant, primarySegmentId), before = structuredClone(capture), project = structuredClone(current.project), variant = { ...current.variant };
    if (field === 'project revision') project.revision++; else if (field === 'project creation') project.createdAt = '2026-10-07T00:00:00.000Z'; else if (field === 'variant revision') variant.revision++; else variant.createdAt = '2026-10-07T00:00:00.000Z';
    expect(() => producerFunction()(capture, project, variant)).toThrow(); expect(capture).toEqual(before);
  });
});
