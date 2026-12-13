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

type RemovalTrack = HumanVariantTrackCreationContext['trackOrder'][number] & { parentId: string | null; clipIds: string[] };
type RemovalClip = { clipId: string; createdAt: string; revision: number; name: string; kind: 'audio' | 'midi'; trackId: string; startTick: number; durationTicks: number; assetId: string | null; takeLaneId: string | null; referencingTakeLaneIds: string[] };
type RemovalContext = { destination: HumanVariantTrackCreationContext; tracks: RemovalTrack[]; clips: RemovalClip[] };
type RemovalComparison = HumanVariantComparison & { variantClipRemovalContext?: RemovalContext };
interface RemovalRequest {
  action: 'delete-clip'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedClipRemoval: RemovalContext;
  expectedClip: { clipId: string; createdAt: string; revision: number };
}
interface RemovalCapture { review: model.VariantReview; context: RemovalContext; clip: RemovalClip; track: RemovalTrack; expectedClip: RemovalRequest['expectedClip']; projectName: string; variantName: string }
describe('trusted captured variant clip removal', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, audioId: string, folderId: string, emptyInstrumentId: string, audioClipId: string, midiClipId: string, childAudioClipId: string, peerClipId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_CLIP_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-clip-removal-')); await mkdir(root, { recursive: true });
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
    midiClipId = clip.id; const controlId = createId('control'), bendId = createId('bend'); clip.controls[controlId] = { ...entity(controlId), tick: 11, controller: 74, value: 0.2345678901234567, channel: 3 }; clip.controlOrder = [controlId]; clip.pitchBends[bendId] = { ...entity(bendId), tick: 12, value: -0.1234567890123456, channel: 3 }; clip.pitchBendOrder = [bendId];
    sourceFile = join(root, 'recorded-source.bin'); const source = Buffer.from('Existing recorded source bytes stay.');
    await writeFile(sourceFile, source); const assetId = createId('asset'); project.assets[assetId] = { ...entity(assetId), kind: 'audio', name: 'Recorded source stays', mimeType: 'audio/wav', sha256: createHash('sha256').update(source).digest('hex'), byteLength: source.length, storage: 'linked', externalPath: sourceFile, sampleRate: 48000, channels: 2, durationSamples: 8192, source: 'import' };
    const makeAudio = (id: string, trackId: string, name: string): Extract<Clip, { kind: 'audio' }> => ({ ...entity(id), kind: 'audio', trackId, name, color: '#00f', startTick: 2048, durationTicks: 1024, muted: false, gainDb: -1.2345678901234567,
      fadeIn: { durationTicks: 32, curve: 's-curve' }, fadeOut: { durationTicks: 48, curve: 'equal-power' }, loopEnabled: true, loopLengthTicks: 512, assetId, sourceStartSample: 128, sourceDurationSamples: 1024, transposeSemitones: -0.125, stretchMode: 'stretch', reverse: true,
      warpMarkers: [{ ...entity(createId('warp')), sourceSample: 0, projectTick: 0 }] });
    audioClipId = createId('clip'); peerClipId = createId('clip'); childAudioClipId = createId('clip');
    project.clips[audioClipId] = makeAudio(audioClipId, wave.id, ' Audio clip original <img src=x> &🙂 \\n');
    project.clips[peerClipId] = makeAudio(peerClipId, wave.id, ' Peer audio original &🙂 \\n'); project.clips[peerClipId].startTick = 4096;
    project.clips[childAudioClipId] = makeAudio(childAudioClipId, child.id, ' Nested audio original &🙂 \\n'); wave.clipIds = [peerClipId, audioClipId]; child.clipIds = [childAudioClipId];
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
  const prepared = async () => (await projects.createBranch(projectId, 'Clip proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  const originals = (project: AIMuseProject): HumanVariantTrackCreationContext => {
    const original = (trackId: string) => { const track = project.tracks[trackId]; return { trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }; };
    return { trackOrder: project.trackOrder.map(original), master: { ...original(masterId), kind: 'master' } };
  };
  function removalContext(project: AIMuseProject): RemovalContext {
    const destination = originals(project), roots = new Set(project.trackOrder), ordered = [...project.trackOrder.map(id => project.tracks[id]), ...Object.values(project.tracks).filter(track => !roots.has(track.id)).sort((a, b) => a.id.localeCompare(b.id))];
    return { destination, tracks: ordered.map(track => ({ trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind, parentId: track.parentId ?? null, clipIds: [...track.clipIds] })),
      clips: Object.values(project.clips).map(clip => ({ clipId: clip.id, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks,
        assetId: clip.kind === 'audio' ? clip.assetId : null, takeLaneId: clip.takeLaneId ?? null, referencingTakeLaneIds: Object.values(project.takeLanes).filter(lane => lane.clipIds.includes(clip.id)).map(lane => lane.id) })) };
  }
  async function request(id: string, target = audioClipId): Promise<RemovalRequest> {
    const comparison = await compare(id), branch = (await projects.getBranch(id))!, clip = branch.clips[target];
    return { action: 'delete-clip', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedClipRemoval: (comparison as RemovalComparison).variantClipRemovalContext ?? removalContext(branch),
      expectedClip: { clipId: target, createdAt: clip.createdAt, revision: clip.revision } };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantClipRemovalDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string) => RemovalCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantClipRemovalRequest; expect(typeof fn).toBe('function'); return fn as (capture: RemovalCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantClipRemovalDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, removedId?: string) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) {
      if (key === 'clips' && removedId) { const rest = { ...before.clips }; delete rest[removedId]; expect(after.clips).toEqual(rest); }
      else if (key === 'tracks' && removedId) { const tracks = structuredClone(before.tracks), track = tracks[before.clips[removedId].trackId]; track.clipIds = track.clipIds.filter(id => id !== removedId); expect(after.tracks).toEqual(tracks); }
      else expect(after[key]).toEqual(before[key]);
    }
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
  }
  it.each(['audio', 'midi'] as const)('removes one guarded HUMAN %s clip and only its original membership', async kind => {
    const id = await prepared(), target = kind === 'audio' ? audioClipId : midiClipId, before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id, target);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(saved.clips[target]).toBeUndefined(); music(branch, saved, target); music(before, main());
    expect(spy.mock.calls[0][1].actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    expect(spy.mock.calls[0][1].operations).toEqual([{ kind: 'clip.delete', clipId: target, expectedRevision: branch.clips[target].revision }]);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('removes a nested ordinary-track clip without changing its folder or other clips', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id, childAudioClipId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    music(branch, (await projects.getBranch(id))!, childAudioClipId);
  });
  it('removes an existing MIDI clip from a MIDI track', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), track = createTrack('midi', ' MIDI track original &🙂 \\n', '');
    track.routing.outputTrackId = masterId; track.clipIds = [midiClipId]; changed.tracks[instrumentId].clipIds = []; changed.clips[midiClipId].trackId = track.id; changed.tracks[track.id] = track; changed.trackOrder.push(track.id); entry.current = changed;
    expect(await projects.manageHumanVariants(await request(id, midiClipId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); music(changed, (await projects.getBranch(id))!, midiClipId);
  });
  it.each(['audio', 'midi'] as const)('undoes and redoes exact %s removal including musical originals and membership order', async kind => {
    const id = await prepared(), target = kind === 'audio' ? audioClipId : midiClipId, branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id, target))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect((await projects.getBranch(id))!.clips).toEqual(branch.clips); expect((await projects.getBranch(id))!.tracks).toEqual(branch.tracks);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); music(branch, (await projects.getBranch(id))!, target); expect((await projects.getBranch(id))!.clips).toEqual(saved.clips);
  });
  it('preserves a peer variant, Main, linked source bytes and retained asset records', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); music(before, main()); music(branch, (await projects.getBranch(id))!, audioClipId); expect(await projects.getBranch(peer)).toEqual(peerBefore);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('exposes every detached original clip and track with original source and take-lane references', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id), context = (comparison as RemovalComparison).variantClipRemovalContext!;
    expect(context).toEqual(removalContext(branch)); expect(context.clips).toHaveLength(4); expect(context.tracks).toHaveLength(6); expect(context.destination).toEqual(originals(branch));
    expect(context.tracks.find(row => row.trackId === emptyInstrumentId)).toMatchObject({ kind: 'instrument', parentId: null, clipIds: [] });
    expect(context.clips.find(row => row.clipId === audioClipId)).toMatchObject({ assetId: (branch.clips[audioClipId] as Extract<Clip, { kind: 'audio' }>).assetId, takeLaneId: null, referencingTakeLaneIds: [] });
    const original = structuredClone(context); context.tracks[0].clipIds.reverse(); context.clips[0].name = 'caller'; context.destination.master.name = 'caller';
    expect((await compare(id) as RemovalComparison).variantClipRemovalContext).toEqual(original); music(branch, (await projects.getBranch(id))!);
  });
  it('accepts only the strict captured HUMAN variant clip removal packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedClip', 'expectedClipRemoval', 'expectedComparison', 'expectedProject', 'expectedVariant']);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const calls = audio.prepareProject.mock.calls.length;
    const packet = withRejectedKeys(await request(id), {
      actor: HUMAN_ACTOR, clip: true, cascade: true, assetId: true, trackId: true, operations: true, clipId: true,
      removeAssets: true, takeLaneId: true,
    });
    await refuse(packet, id);
    expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['master', 'folder', 'aux'] as const)('refuses fresh %s owner targets without moving or repairing content', async kind => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), target = kind === 'master' ? changed.tracks[masterId] : kind === 'folder' ? changed.tracks[folderId] : createTrack('aux', 'Aux original', '');
    if (kind === 'aux') { target.routing.outputTrackId = masterId; changed.tracks[target.id] = target; changed.trackOrder.push(target.id); }
    changed.tracks[audioId].clipIds = changed.tracks[audioId].clipIds.filter(clipId => clipId !== audioClipId); target.clipIds.push(audioClipId); changed.clips[audioClipId].trackId = target.id; entry.current = changed;
    const calls = audio.prepareProject.mock.calls.length; await refuse(await request(id), id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['matching take lane', 'clip link only', 'lane membership only', 'foreign lane membership'] as const)('refuses fresh %s before any deletion or cleanup', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), laneId = createId('take');
    changed.takeLanes[laneId] = { ...entity(laneId), trackId: mode === 'foreign lane membership' ? instrumentId : audioId, name: 'Original linked take', clipIds: mode === 'clip link only' ? [] : [audioClipId], active: false };
    if (mode === 'matching take lane' || mode === 'clip link only') changed.clips[audioClipId].takeLaneId = laneId; entry.current = changed;
    const calls = audio.prepareProject.mock.calls.length; await refuse(await request(id), id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['missing own membership', 'duplicate own membership', 'foreign membership'] as const)('refuses fresh %s without repairing original lists', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    if (mode === 'missing own membership') changed.tracks[audioId].clipIds = changed.tracks[audioId].clipIds.filter(clipId => clipId !== audioClipId);
    else if (mode === 'duplicate own membership') changed.tracks[audioId].clipIds.push(audioClipId); else changed.tracks[instrumentId].clipIds.push(audioClipId); entry.current = changed;
    const calls = audio.prepareProject.mock.calls.length; await refuse(await request(id), id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['tracks missing', 'clips missing', 'takes missing', 'assets missing', 'clip key mismatch', 'asset key mismatch', 'hidden clip', 'inherited clips', 'sparse membership', 'hidden membership', 'inherited membership', 'hidden note', 'note key mismatch', 'note order missing', 'audio source outside asset', 'missing audio asset', 'nonfinite clip gain', 'accessor clip name', 'accessor nested note'] as const)('withholds context for malformed %s without invoking hidden readers', async mode => {
    const id = await prepared(), changed = structuredClone((await projects.getBranch(id))!), getter = vi.fn(() => 'hidden'), raw = changed as unknown as Record<string, unknown>, clip = changed.clips[audioClipId], midi = changed.clips[midiClipId] as Extract<Clip, { kind: 'midi' }>;
    if (mode === 'tracks missing') delete raw.tracks; else if (mode === 'clips missing') delete raw.clips; else if (mode === 'takes missing') delete raw.takeLanes; else if (mode === 'assets missing') delete raw.assets;
    else if (mode === 'clip key mismatch') clip.id = 'other_clip'; else if (mode === 'asset key mismatch') changed.assets[(clip as Extract<Clip, { kind: 'audio' }>).assetId].id = 'other_asset';
    else if (mode === 'hidden clip') Object.defineProperty(changed.clips, audioClipId, { value: clip, enumerable: false });
    else if (mode === 'inherited clips') Object.setPrototypeOf(changed.clips, { inherited: clip });
    else if (mode === 'sparse membership') delete changed.tracks[audioId].clipIds[0];
    else if (mode === 'hidden membership') Object.defineProperty(changed.tracks[audioId].clipIds, '0', { value: peerClipId, enumerable: false });
    else if (mode === 'inherited membership') Object.setPrototypeOf(changed.tracks[audioId].clipIds, Object.create(Array.prototype));
    else if (mode === 'hidden note') Object.defineProperty(midi.notes, midi.noteOrder[0], { value: midi.notes[midi.noteOrder[0]], enumerable: false });
    else if (mode === 'note key mismatch') midi.notes[midi.noteOrder[0]].id = 'wrong_note'; else if (mode === 'note order missing') midi.noteOrder = [];
    else if (mode === 'audio source outside asset') (clip as Extract<Clip, { kind: 'audio' }>).sourceStartSample = 99999;
    else if (mode === 'missing audio asset') delete changed.assets[(clip as Extract<Clip, { kind: 'audio' }>).assetId];
    else if (mode === 'nonfinite clip gain') clip.gainDb = Number.NaN;
    else if (mode === 'accessor clip name') Object.defineProperty(clip, 'name', { get: getter, enumerable: true });
    else Object.defineProperty(midi.notes[midi.noteOrder[0]], 'velocity', { get: getter, enumerable: true });
    const { buildHumanVariantClipRemovalContext } = await import('../../src/common/human-variant-clip-removal');
    expect(buildHumanVariantClipRemovalContext(changed)).toBeUndefined(); expect(getter).not.toHaveBeenCalled(); expect(audio.start).not.toHaveBeenCalled();
    if (mode === 'missing audio asset') {
      const assetId = (clip as Extract<Clip, { kind: 'audio' }>).assetId, original = (await projects.getBranch(id))!.assets[assetId];
      changed.assets[assetId] = { ...structuredClone(original), kind: 'midi' }; expect(buildHumanVariantClipRemovalContext(changed)).toBeUndefined();
    }
  });
  it.each(['track order', 'track membership order', 'clip order', 'missing clip', 'duplicate clip', 'master original', 'clip original', 'track original', 'clip creation', 'clip revision', 'incoming lane reference'] as const)('refuses changed expected %s originals before preparation', async mode => {
    const id = await prepared(), value = await request(id), context = value.expectedClipRemoval, target = context.clips.find(row => row.clipId === audioClipId)!, calls = audio.prepareProject.mock.calls.length;
    if (mode === 'track order') { context.destination.trackOrder.reverse(); const roots = context.tracks.filter(row => row.parentId === null).reverse(); context.tracks = [...roots, ...context.tracks.filter(row => row.parentId !== null)]; }
    else if (mode === 'track membership order') context.tracks.find(row => row.trackId === audioId)!.clipIds.reverse();
    else if (mode === 'clip order') context.clips.reverse(); else if (mode === 'missing clip') context.clips.pop(); else if (mode === 'duplicate clip') context.clips.push({ ...target });
    else if (mode === 'master original') context.destination.master.name = 'changed'; else if (mode === 'clip original') target.name = 'changed'; else if (mode === 'track original') context.tracks.find(row => row.trackId === audioId)!.name = 'changed';
    else if (mode === 'clip creation') value.expectedClip.createdAt = '2026-10-08T00:00:00.000Z'; else if (mode === 'clip revision') value.expectedClip.revision++; else target.referencingTakeLaneIds.push('changed_take');
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['project revision', 'project creation', 'variant revision', 'comparison hash'] as const)('refuses stale %s observations before preparation', async mode => {
    const id = await prepared(), value = await request(id), calls = audio.prepareProject.mock.calls.length;
    if (mode === 'project revision') value.expectedProject.revision++; else if (mode === 'project creation') value.expectedProject.createdAt = '2026-10-08T00:00:00.000Z'; else if (mode === 'variant revision') value.expectedVariant.revision++; else value.expectedComparison.stateSha256 = 'f'.repeat(64);
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('rechecks queued membership drift before preparing or installing removal', async () => {
    const id = await prepared(), value = await request(id), worker = projects as unknown as { mutateProject<T>(key: string, callback: () => Promise<T>): Promise<T> };
    let release!: () => void, enter!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const held = worker.mutateProject('branch:' + id, async () => { enter(); await gate; }); await entered; const pending = projects.manageHumanVariants(value), entry = privateBranch(id), changed = structuredClone(entry.current);
    changed.tracks[audioId].clipIds.reverse(); entry.current = changed; const before = structuredClone(main()), calls = audio.prepareProject.mock.calls.length, count = writes.mock.calls.length; release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(audio.prepareProject.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(count); expect(await projects.getBranch(id)).toEqual(changed);
  });
  it('aborts late original drift with the clip-specific comparison message before journal or installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.clips[peerClipId].name += 'changed'; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing the captured variant clip.' } });
    expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect((await projects.getBranch(id))!.clips[audioClipId]).toBeDefined();
  });
  it('captures detached complete clip originals and produces a strict removal packet', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, audioClipId), original = structuredClone(captured.context), value = producerFunction()(captured, project, variant);
    expect(value).toMatchObject({ action: 'delete-clip', expectedClip: captured.expectedClip, expectedClipRemoval: original }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedClipRemoval.clips.reverse(); value.expectedClipRemoval.destination.master.name = 'caller'; expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant).expectedClipRemoval).toEqual(original);
    (review.comparison as RemovalComparison).variantClipRemovalContext!.clips.reverse(); expect(producerFunction()(captured, project, variant).expectedClipRemoval).toEqual(original);
  });
  it('retains every literal clip beyond one hundred choices without truncation', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    for (let index = 0; index < 118; index++) { const clip = { ...structuredClone(changed.clips[midiClipId]), ...entity(createId('clip')), name: 'Literal clip ' + index }; changed.clips[clip.id] = clip; changed.tracks[instrumentId].clipIds.push(clip.id); } entry.current = changed;
    const { project, variant, review } = await local(id), context = contextFunction()(review, project, variant); expect(context.clips).toHaveLength(122); expect(context.clips.map(row => row.clipId)).toEqual(Object.keys(changed.clips));
    const captured = captureFunction()(review, project, variant, changed.tracks[instrumentId].clipIds.at(-1)!); expect(producerFunction()(captured, project, variant).expectedClipRemoval.clips).toHaveLength(122);
  });
  it.each(['missing', 'null', 'missing track', 'duplicate clip', 'bad revision', 'bad source', 'bad master', 'extra graph'] as const)('refuses incomplete %s whole removal context without fallback', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), comparison = review.comparison as RemovalComparison, context = comparison.variantClipRemovalContext!;
    if (mode === 'missing') delete comparison.variantClipRemovalContext; else if (mode === 'null') comparison.variantClipRemovalContext = null as unknown as RemovalContext; else if (mode === 'missing track') context.tracks.pop();
    else if (mode === 'duplicate clip') context.clips.push({ ...context.clips[0] }); else if (mode === 'bad revision') context.clips[0].revision = Number.MAX_SAFE_INTEGER + 1; else if (mode === 'bad source') context.clips.find(row => row.kind === 'audio')!.assetId = null;
    else if (mode === 'bad master') context.destination.master.name = 'different'; else Object.assign(context, { graph: project }); expect(() => captureFunction()(review, project, variant, audioClipId)).toThrow(/complete clip and track/);
  });
  it.each(['missing', 'take link', 'foreign member', 'duplicate member'] as const)('refuses local %s choices before producing a packet', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), context = (review.comparison as RemovalComparison).variantClipRemovalContext!;
    if (mode === 'take link') context.clips.find(row => row.clipId === audioClipId)!.takeLaneId = 'take';
    else if (mode === 'foreign member') context.tracks.find(row => row.trackId === instrumentId)!.clipIds.push(audioClipId);
    else if (mode === 'duplicate member') context.tracks.find(row => row.trackId === audioId)!.clipIds.push(audioClipId);
    expect(() => captureFunction()(review, project, variant, mode === 'missing' ? 'missing_clip' : audioClipId)).toThrow(/exact membership/);
  });
  it.each(['project', 'variant', 'comparison'] as const)('refuses stale local %s capture context', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id); if (mode === 'project') review.expectedProject.revision++; else if (mode === 'variant') review.expectedVariant.revision++; else review.comparison.comparisonCapture.projectRevision++;
    expect(() => captureFunction()(review, project, variant, audioClipId)).toThrow(/Compare/);
  });
  it.each(['project name', 'variant name', 'clip original', 'track original', 'order original', 'clip frame', 'take reference'] as const)('refuses changed captured %s without substituting Main originals', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, audioClipId);
    if (mode === 'project name') captured.projectName += 'changed'; else if (mode === 'variant name') captured.variantName += 'changed'; else if (mode === 'clip original') captured.clip.name += 'changed'; else if (mode === 'track original') captured.track.name += 'changed';
    else if (mode === 'order original') captured.context.clips.reverse(); else if (mode === 'clip frame') captured.expectedClip.revision++; else captured.clip.referencingTakeLaneIds.push('take');
    expect(() => producerFunction()(captured, project, variant)).toThrow(/reload|complete/);
  });
  it('refuses an inactive variant without reviving its captured removal draft', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, audioClipId); variant.status = 'discarded';
    expect(() => producerFunction()(captured, project, variant)).toThrow(/Compare/);
  });
});
