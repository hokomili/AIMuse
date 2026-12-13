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

type CreationTrack = HumanVariantTrackCreationContext['trackOrder'][number] & { parentId: string | null; clipIds: string[]; createdBy: string };
type CreationClip = { clipId: string; createdAt: string; revision: number; name: string; kind: 'audio' | 'midi'; trackId: string; startTick: number; durationTicks: number; assetId: string | null; takeLaneId: string | null; referencingTakeLaneIds: string[] };
type CreationContext = { destination: HumanVariantTrackCreationContext; tracks: CreationTrack[]; clips: CreationClip[] };
type CreationComparison = HumanVariantComparison & { variantMidiClipCreationContext?: CreationContext };
interface CreationRequest {
  action: 'add-midi-clip'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiClipCreation: CreationContext;
  expectedTrack: CreationTrack; name: string; range: { startTick: number; durationTicks: number };
}
interface CreationCapture { review: model.VariantReview; context: CreationContext; track: CreationTrack; projectName: string; variantName: string }
describe('trusted captured variant MIDI clip creation', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_CLIP_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-clip-creation-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => (await projects.createBranch(projectId, 'MIDI clip proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  const originals = (project: AIMuseProject): HumanVariantTrackCreationContext => {
    const original = (trackId: string) => { const track = project.tracks[trackId]; return { trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }; };
    return { trackOrder: project.trackOrder.map(original), master: { ...original(masterId), kind: 'master' } };
  };
  function creationContext(project: AIMuseProject): CreationContext {
    const destination = originals(project), roots = new Set(project.trackOrder), ordered = [...project.trackOrder.map(id => project.tracks[id]), ...Object.values(project.tracks).filter(track => !roots.has(track.id)).sort((a, b) => a.id.localeCompare(b.id))];
    return { destination, tracks: ordered.map(track => ({ trackId: track.id, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind, parentId: track.parentId ?? null, clipIds: [...track.clipIds], createdBy: track.createdBy })),
      clips: Object.values(project.clips).map(clip => ({ clipId: clip.id, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks,
        assetId: clip.kind === 'audio' ? clip.assetId : null, takeLaneId: clip.takeLaneId ?? null, referencingTakeLaneIds: Object.values(project.takeLanes).filter(lane => lane.clipIds.includes(clip.id)).map(lane => lane.id) })) };
  }
  async function request(id: string, target = instrumentId): Promise<CreationRequest> {
    const comparison = await compare(id), branch = (await projects.getBranch(id))!, context = (comparison as CreationComparison).variantMidiClipCreationContext ?? creationContext(branch);
    return { action: 'add-midi-clip', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiClipCreation: context,
      expectedTrack: structuredClone(context.tracks.find(track => track.trackId === target)!), name: ' Literal MIDI <img src=x> &🙂 \\n ', range: { startTick: 123, durationTicks: 1920 } };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiClipCreationDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, trackId: string) => CreationCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiClipCreationRequest; expect(typeof fn).toBe('function'); return fn as (capture: CreationCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, name: string, startTick: number, durationTicks: number) => CreationRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiClipCreationDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => CreationContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, added?: Extract<Clip, { kind: 'midi' }>) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) {
      if (key === 'clips' && added) expect(after.clips).toEqual({ ...before.clips, [added.id]: added });
      else if (key === 'tracks' && added) { const tracks = structuredClone(before.tracks); tracks[added.trackId].clipIds.push(added.id); expect(after.tracks).toEqual(tracks); }
      else expect(after[key]).toEqual(before[key]);
    }
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function addedClip(before: AIMuseProject, after: AIMuseProject) {
    const ids = Object.keys(after.clips).filter(id => !Object.hasOwn(before.clips, id)); expect(ids).toHaveLength(1);
    const clip = after.clips[ids[0]]; expect(clip.kind).toBe('midi'); return clip as Extract<Clip, { kind: 'midi' }>;
  }
  async function refuse(value: unknown, id: string) { const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
  }
  async function owner(id: string, mode: 'instrument' | 'empty instrument' | 'midi' | 'nested midi' | 'aux'): Promise<string> {
    if (mode === 'instrument') return instrumentId; if (mode === 'empty instrument') return emptyInstrumentId;
    const entry = privateBranch(id), changed = structuredClone(entry.current), track = createTrack(mode === 'aux' ? 'aux' : 'midi', ' Literal owner &🙂 \\n ', '');
    track.routing.outputTrackId = masterId;
    if (mode === 'nested midi') { track.parentId = folderId; changed.tracks[folderId].childTrackIds.push(track.id); } else changed.trackOrder.push(track.id);
    changed.tracks[track.id] = track; entry.current = changed; return track.id;
  }
  it.each(['instrument', 'empty instrument', 'midi', 'nested midi'] as const)('appends one guarded empty HUMAN MIDI clip to an original %s owner', async mode => {
    const id = await prepared(), target = await owner(id, mode), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id, target);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, clip = addedClip(branch, saved); music(branch, saved, clip); music(before, main());
    expect(clip).toMatchObject({ kind: 'midi', trackId: target, name: value.name, color: '#8b5cf6', startTick: 123, durationTicks: 1920, muted: false, gainDb: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id,
      fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] });
    expect(clip).not.toHaveProperty('assetId'); expect(clip).not.toHaveProperty('takeLaneId'); expect(clip).not.toHaveProperty('loopLengthTicks'); expect(Object.hasOwn(branch.clips, clip.id)).toBe(false);
    expect(saved.tracks[target].clipIds).toEqual([...branch.tracks[target].clipIds, clip.id]);
    const tx = spy.mock.calls[0][1]; expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    expect(tx.operations).toHaveLength(1); expect(tx.operations[0]).toMatchObject({ kind: 'clip.add', clip, index: branch.tracks[target].clipIds.length, expectedTrackReference: { revision: branch.tracks[target].revision, kind: branch.tracks[target].kind, createdAt: branch.tracks[target].createdAt, createdBy: branch.tracks[target].createdBy } });
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    await refuse(value, id);
  });
  it('undoes and redoes exact empty MIDI creation and original owner membership', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, clip = addedClip(branch, saved); expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect((await projects.getBranch(id))!.clips).toEqual(branch.clips); expect((await projects.getBranch(id))!.tracks).toEqual(branch.tracks);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); music(branch, (await projects.getBranch(id))!, clip); expect((await projects.getBranch(id))!.clips).toEqual(saved.clips);
  });
  it('preserves Main, a peer variant, existing notes and automation, retained assets and linked source bytes', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; music(before, main()); music(branch, saved, addedClip(branch, saved)); expect(await projects.getBranch(peer)).toEqual(peerBefore);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('exposes complete detached owner creator, clip membership and literal source originals', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id), context = (comparison as CreationComparison).variantMidiClipCreationContext!;
    expect(context).toEqual(creationContext(branch)); expect(context.tracks).toHaveLength(6); expect(context.clips).toHaveLength(4); expect(context.destination).toEqual(originals(branch));
    const original = structuredClone(context); context.tracks[0].createdBy = 'caller'; context.clips[0].name = 'caller'; context.destination.master.name = 'caller';
    expect((await compare(id) as CreationComparison).variantMidiClipCreationContext).toEqual(original); music(branch, (await projects.getBranch(id))!);
  });
  it('accepts only the strict captured HUMAN empty MIDI creation packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedComparison', 'expectedMidiClipCreation', 'expectedProject', 'expectedTrack', 'expectedVariant', 'name', 'range']);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const calls = audio.prepareProject.mock.calls.length;
    const packet = withRejectedKeys(await request(id), {
      actor: HUMAN_ACTOR, clip: true, kind: true, assetId: true, trackId: true, operations: true, clipId: true,
      notes: true, controls: true, pitchBends: true, color: true, takeLaneId: true,
    });
    await refuse(packet, id);
    expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['audio', 'master', 'folder', 'aux'] as const)('refuses a fresh %s owner without content conversion or repair', async kind => {
    const id = await prepared(), target = kind === 'audio' ? audioId : kind === 'master' ? masterId : kind === 'folder' ? folderId : await owner(id, 'aux'), calls = audio.prepareProject.mock.calls.length;
    await refuse(await request(id, target), id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it.each(['empty name', 'blank name', 'long name', 'negative start', 'fraction start', 'unsafe start', 'zero duration', 'negative duration', 'fraction duration', 'unsafe duration', 'unsafe end', 'nonfinite start', 'nonfinite duration', 'extra range'] as const)('refuses invalid %s proposal before preparation', async mode => {
    const id = await prepared(), value = await request(id), calls = audio.prepareProject.mock.calls.length;
    if (mode === 'empty name') value.name = ''; else if (mode === 'blank name') value.name = ' \t\n '; else if (mode === 'long name') value.name = 'x'.repeat(201);
    else if (mode === 'negative start') value.range.startTick = -1; else if (mode === 'fraction start') value.range.startTick = 1.5; else if (mode === 'unsafe start') value.range.startTick = Number.MAX_SAFE_INTEGER + 1;
    else if (mode === 'zero duration') value.range.durationTicks = 0; else if (mode === 'negative duration') value.range.durationTicks = -1; else if (mode === 'fraction duration') value.range.durationTicks = 1.5;
    else if (mode === 'unsafe duration') value.range.durationTicks = Number.MAX_SAFE_INTEGER + 1; else if (mode === 'unsafe end') value.range.startTick = Number.MAX_SAFE_INTEGER;
    else if (mode === 'nonfinite start') value.range.startTick = Number.NaN; else if (mode === 'nonfinite duration') value.range.durationTicks = Number.POSITIVE_INFINITY; else Object.assign(value.range, { endTick: 1 });
    expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('accepts the safe end boundary and preserves the reviewed literal name', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, value = await request(id); value.range = { startTick: Number.MAX_SAFE_INTEGER - 1, durationTicks: 1 };
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!, clip = addedClip(branch, saved); expect(clip.name).toBe(value.name); expect(clip.startTick + clip.durationTicks).toBe(Number.MAX_SAFE_INTEGER); music(branch, saved, clip);
  });
  it.each(['root order', 'owner members', 'clip order', 'missing clip', 'duplicate clip', 'master original', 'clip original', 'owner name', 'owner creator', 'owner creation', 'owner revision', 'incoming take'] as const)('refuses changed expected %s originals before preparation', async mode => {
    const id = await prepared(), value = await request(id), context = value.expectedMidiClipCreation, calls = audio.prepareProject.mock.calls.length;
    if (mode === 'root order') { context.destination.trackOrder.reverse(); context.tracks = [...context.tracks.filter(row => row.parentId === null).reverse(), ...context.tracks.filter(row => row.parentId !== null)]; }
    else if (mode === 'owner members') context.tracks.find(row => row.trackId === audioId)!.clipIds.reverse(); else if (mode === 'clip order') context.clips.reverse();
    else if (mode === 'missing clip') context.clips.pop(); else if (mode === 'duplicate clip') context.clips.push({ ...context.clips[0] });
    else if (mode === 'master original') context.destination.master.name = 'changed'; else if (mode === 'clip original') context.clips[0].name = 'changed'; else if (mode === 'owner name') value.expectedTrack.name += 'changed';
    else if (mode === 'owner creator') value.expectedTrack.createdBy += 'changed'; else if (mode === 'owner creation') value.expectedTrack.createdAt = '2026-10-08T00:00:00.000Z'; else if (mode === 'owner revision') value.expectedTrack.revision++; else context.clips[0].referencingTakeLaneIds.push('changed_take');
    await refuse(value, id); expect(audio.prepareProject.mock.calls).toHaveLength(calls);
  });
  it('aborts late original drift with the MIDI creation comparison message before journal or installation', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { const entry = privateBranch(id), changed = structuredClone(entry.current); changed.tracks[instrumentId].createdBy += 'changed'; entry.current = changed; });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant before editing a new MIDI clip.' } });
    expect(main()).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(Object.keys((await projects.getBranch(id))!.clips)).toHaveLength(4);
  });
  it('captures detached complete MIDI owner originals and produces a strict creation packet', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, instrumentId), original = structuredClone(captured.context), value = producerFunction()(captured, project, variant, ' Literal &🙂 \\n ', 960, 1920);
    expect(value).toMatchObject({ action: 'add-midi-clip', expectedTrack: captured.track, expectedMidiClipCreation: original, name: ' Literal &🙂 \\n ', range: { startTick: 960, durationTicks: 1920 } }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedMidiClipCreation.clips.reverse(); value.expectedMidiClipCreation.destination.master.name = 'caller'; value.expectedTrack.createdBy = 'caller'; value.range.startTick = 0;
    expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant, 'Clip', 0, 1).expectedMidiClipCreation).toEqual(original);
    (review.comparison as CreationComparison).variantMidiClipCreationContext!.clips.reverse(); expect(producerFunction()(captured, project, variant, 'Clip', 0, 1).expectedMidiClipCreation).toEqual(original);
  });
  it('retains every owner and literal clip beyond one hundred choices without truncation', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    for (let index = 0; index < 118; index++) { const track = createTrack('midi', 'Literal owner ' + index, ''); track.routing.outputTrackId = masterId; changed.tracks[track.id] = track; changed.trackOrder.push(track.id);
      const clip = { ...structuredClone(changed.clips[midiClipId]), ...entity(createId('clip')), trackId: track.id, name: 'Literal clip ' + index }; changed.clips[clip.id] = clip; track.clipIds.push(clip.id); } entry.current = changed;
    const { project, variant, review } = await local(id), context = contextFunction()(review, project, variant); expect(context.clips).toHaveLength(122); expect(context.tracks).toHaveLength(124); expect(context.clips.map(row => row.clipId)).toEqual(Object.keys(changed.clips));
    const captured = captureFunction()(review, project, variant, changed.trackOrder.at(-1)!); expect(producerFunction()(captured, project, variant, 'Clip', 0, 1).expectedMidiClipCreation.clips).toHaveLength(122);
  });
  it.each(['missing', 'null', 'missing owner', 'duplicate clip', 'bad revision', 'missing creator', 'bad master', 'extra graph', 'missing membership', 'duplicate membership', 'foreign membership'] as const)('refuses incomplete %s whole creation context without fallback', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), comparison = review.comparison as CreationComparison, context = comparison.variantMidiClipCreationContext!;
    if (mode === 'missing') delete comparison.variantMidiClipCreationContext; else if (mode === 'null') comparison.variantMidiClipCreationContext = null as unknown as CreationContext; else if (mode === 'missing owner') context.tracks.pop();
    else if (mode === 'duplicate clip') context.clips.push({ ...context.clips[0] }); else if (mode === 'bad revision') context.clips[0].revision = Number.MAX_SAFE_INTEGER + 1;
    else if (mode === 'missing creator') delete (context.tracks[0] as unknown as Record<string, unknown>).createdBy; else if (mode === 'bad master') context.destination.master.name = 'different'; else if (mode === 'extra graph') Object.assign(context, { graph: project });
    else if (mode === 'missing membership') context.tracks.find(row => row.trackId === instrumentId)!.clipIds = []; else if (mode === 'duplicate membership') context.tracks.find(row => row.trackId === instrumentId)!.clipIds.push(midiClipId); else context.tracks.find(row => row.trackId === emptyInstrumentId)!.clipIds.push(midiClipId);
    expect(() => captureFunction()(review, project, variant, instrumentId)).toThrow(/complete MIDI owner/);
  });
  it.each(['missing', 'audio', 'master', 'folder'] as const)('refuses local %s owner choices before producing a packet', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, mode === 'missing' ? 'missing_owner' : mode === 'audio' ? audioId : mode === 'master' ? masterId : folderId)).toThrow(/instrument or MIDI/);
  });
  it.each(['project', 'variant', 'comparison'] as const)('refuses stale local %s capture context', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id); if (mode === 'project') review.expectedProject.revision++; else if (mode === 'variant') review.expectedVariant.revision++; else review.comparison.comparisonCapture.projectRevision++;
    expect(() => captureFunction()(review, project, variant, instrumentId)).toThrow(/Compare/);
  });
  it.each(['project name', 'variant name', 'owner name', 'owner creator', 'owner frame', 'owner members', 'order original', 'clip original'] as const)('refuses changed captured %s without substituting Main originals', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, instrumentId);
    if (mode === 'project name') captured.projectName += 'changed'; else if (mode === 'variant name') captured.variantName += 'changed'; else if (mode === 'owner name') captured.track.name += 'changed'; else if (mode === 'owner creator') captured.track.createdBy += 'changed';
    else if (mode === 'owner frame') captured.track.revision++; else if (mode === 'owner members') captured.track.clipIds = []; else if (mode === 'order original') captured.context.clips.reverse(); else captured.context.clips[0].name += 'changed';
    expect(() => producerFunction()(captured, project, variant, 'Clip', 0, 1)).toThrow(/reload|complete/);
  });
  it('refuses an inactive variant without reviving its captured creation draft', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, instrumentId); variant.status = 'discarded';
    expect(() => producerFunction()(captured, project, variant, 'Clip', 0, 1)).toThrow(/Compare/);
  });
  it.each(['tracks missing', 'clips missing', 'takes missing', 'assets missing', 'clip key mismatch', 'hidden clip', 'inherited clips', 'sparse membership', 'hidden note', 'note key mismatch', 'audio source outside asset', 'nonfinite clip gain', 'accessor creator', 'accessor nested note'] as const)('withholds creation context for malformed %s without invoking hidden readers', async mode => {
    const id = await prepared(), changed = structuredClone((await projects.getBranch(id))!), getter = vi.fn(() => 'hidden'), raw = changed as unknown as Record<string, unknown>, clip = changed.clips[audioClipId], midi = changed.clips[midiClipId] as Extract<Clip, { kind: 'midi' }>;
    if (mode === 'tracks missing') delete raw.tracks; else if (mode === 'clips missing') delete raw.clips; else if (mode === 'takes missing') delete raw.takeLanes; else if (mode === 'assets missing') delete raw.assets;
    else if (mode === 'clip key mismatch') clip.id = 'other_clip'; else if (mode === 'hidden clip') Object.defineProperty(changed.clips, audioClipId, { value: clip, enumerable: false });
    else if (mode === 'inherited clips') Object.setPrototypeOf(changed.clips, { inherited: clip }); else if (mode === 'sparse membership') delete changed.tracks[audioId].clipIds[0];
    else if (mode === 'hidden note') Object.defineProperty(midi.notes, midi.noteOrder[0], { value: midi.notes[midi.noteOrder[0]], enumerable: false });
    else if (mode === 'note key mismatch') midi.notes[midi.noteOrder[0]].id = 'wrong_note'; else if (mode === 'audio source outside asset') (clip as Extract<Clip, { kind: 'audio' }>).sourceStartSample = 99999;
    else if (mode === 'nonfinite clip gain') clip.gainDb = Number.NaN; else if (mode === 'accessor creator') Object.defineProperty(changed.tracks[instrumentId], 'createdBy', { get: getter, enumerable: true }); else Object.defineProperty(midi.notes[midi.noteOrder[0]], 'velocity', { get: getter, enumerable: true });
    const { buildHumanVariantMidiClipCreationContext } = await import('../../src/common/human-variant-midi-clip-creation');
    expect(buildHumanVariantMidiClipCreationContext(changed)).toBeUndefined(); expect(getter).not.toHaveBeenCalled(); expect(audio.start).not.toHaveBeenCalled();
  });
});
