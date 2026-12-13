import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison, type HumanVariantMidiNoteCreationContext, type HumanVariantMidiNoteCreationClip } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiClip = Extract<Clip, { kind: 'midi' }>;
type MidiPitchBend = MidiClip['pitchBends'][string];
type PitchBendCreationValue = Pick<MidiPitchBend, 'tick' | 'value' | 'channel'>;
type CreationContext = HumanVariantMidiNoteCreationContext;
interface CreationRequest {
  action: 'add-midi-pitch-bend'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiPitchBendCreation: CreationContext;
  expectedClip: HumanVariantMidiNoteCreationClip; pitchBend: PitchBendCreationValue;
}
interface CreationCapture { review: model.VariantReview; context: CreationContext; clip: HumanVariantMidiNoteCreationClip; projectName: string; variantName: string }
describe('trusted captured variant MIDI pitch-bend creation', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, folderId: string, emptyInstrumentId: string, audioClipId: string, midiClipId: string, childAudioClipId: string, peerClipId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_PITCH_BEND_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-pitch-bend-creation-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, instrument = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; instrumentId = instrument.id; master.name = ' Master <img src=x> &🙂 \n'; instrument.name = ' Instrument original &🙂 \n';
    const wave = createTrack('audio', ' Audio original &🙂 \n', '#008'), folder = createTrack('folder', 'Folder original', ''), child = createTrack('audio', 'Nested original', '#009');
    wave.routing.outputTrackId = master.id; child.routing.outputTrackId = master.id; child.parentId = folder.id; folder.childTrackIds = [child.id];
    folderId = folder.id; project.tracks[wave.id] = wave; project.tracks[folder.id] = folder; project.tracks[child.id] = child;
    project.trackOrder = [instrument.id, master.id, wave.id, folder.id];
    const emptyInstrument = createTrack('instrument', ' Empty instrument &🙂 \n', ''); emptyInstrument.routing.outputTrackId = master.id; emptyInstrumentId = emptyInstrument.id; project.tracks[emptyInstrument.id] = emptyInstrument; project.trackOrder.push(emptyInstrument.id);
    const clipId = createId('clip'), noteId = createId('note');
    const clip: Clip = { ...entity(clipId), kind: 'midi', trackId: instrument.id, name: 'MIDI originals', color: '', startTick: 13, durationTicks: 960, muted: false, gainDb: -2, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false,
      notes: { [noteId]: { ...entity(noteId), startTick: 17, durationTicks: 480, pitch: 61, velocity: 0.3456789012345678, releaseVelocity: 0, channel: 3, probability: 1 } }, noteOrder: [noteId], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; instrument.clipIds = [clip.id];
    midiClipId = clip.id; const controlId = createId('pitchBend'), bendId = createId('bend'); clip.controls[controlId] = { ...entity(controlId), tick: 11, controller: 74, value: 0.2345678901234567, channel: 3 }; clip.controlOrder = [controlId]; clip.pitchBends[bendId] = { ...entity(bendId), tick: 12, value: -0.1234567890123456, channel: 3 }; const precedingId = createId('bend'), followingId = createId('bend'); clip.pitchBends[precedingId] = { ...entity(precedingId), createdBy: 'original-bend-creator', updatedBy: 'original-bend-editor', revision: 2, tick: 12, value: -0.1234567890123456, channel: 3 }; clip.pitchBends[followingId] = { ...entity(followingId), tick: 12, value: -0.1234567890123456, channel: 3 }; clip.pitchBendOrder = [followingId, bendId, precedingId];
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
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'MIDI pitch-bend proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function creationContext(project: AIMuseProject): CreationContext {
    const originalTrack = (trackId: string) => { const track = project.tracks[trackId]; return { trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }; };
    const roots = new Set(project.trackOrder), ordered = [...project.trackOrder.map(id => project.tracks[id]), ...Object.values(project.tracks).filter(track => !roots.has(track.id)).sort((a, b) => a.id.localeCompare(b.id))];
    const originals = { destination: { trackOrder: project.trackOrder.map(originalTrack), master: { ...originalTrack(masterId), kind: 'master' as const } },
      tracks: ordered.map(track => ({ ...originalTrack(track.id), parentId: track.parentId ?? null, clipIds: [...track.clipIds], createdBy: track.createdBy })),
      clips: Object.values(project.clips).map(clip => ({ clipId: clip.id, createdAt: clip.createdAt, revision: clip.revision, name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks,
        assetId: clip.kind === 'audio' ? clip.assetId : null, takeLaneId: clip.takeLaneId ?? null, referencingTakeLaneIds: Object.values(project.takeLanes).filter(lane => lane.clipIds.includes(clip.id)).map(lane => lane.id) })) };
    return { originals, clips: originals.clips.flatMap(original => { const clip = project.clips[original.clipId]; return clip.kind !== 'midi' ? [] : [{ original, createdBy: clip.createdBy, updatedAt: clip.updatedAt, updatedBy: clip.updatedBy,
      color: clip.color, muted: clip.muted, gainDb: clip.gainDb, fadeIn: { ...clip.fadeIn }, fadeOut: { ...clip.fadeOut }, loopEnabled: clip.loopEnabled, loopLengthTicks: clip.loopLengthTicks ?? null,
      notes: Object.values(clip.notes).map(note => ({ ...note })), noteOrder: [...clip.noteOrder], controls: Object.values(clip.controls).map(pitchBend => ({ ...pitchBend })), controlOrder: [...clip.controlOrder],
      pitchBends: Object.values(clip.pitchBends).map(bend => ({ ...bend })), pitchBendOrder: [...clip.pitchBendOrder] }]; }) };
  }
  const pitchBendValue = (): PitchBendCreationValue => ({ tick: 999, value: -0.8765432109876543, channel: 15 });
  async function request(id: string, target = midiClipId): Promise<CreationRequest> {
    const comparison = await compare(id), context = comparison.variantMidiNoteCreationContext ?? creationContext((await projects.getBranch(id))!);
    return { action: 'add-midi-pitch-bend', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiPitchBendCreation: context,
      expectedClip: structuredClone(context.clips.find(clip => clip.original.clipId === target)!), pitchBend: pitchBendValue() };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiPitchBendCreationDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string) => CreationCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiPitchBendCreationRequest; expect(typeof fn).toBe('function'); return fn as (capture: CreationCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, pitchBend: PitchBendCreationValue) => CreationRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiPitchBendCreationDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => CreationContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, added?: MidiPitchBend) {
    const clips = structuredClone(before.clips);
    if (added) { const clip = clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip; clip.pitchBends[added.id] = added; clip.pitchBendOrder.push(added.id); clip.revision = saved.revision; clip.updatedAt = saved.updatedAt; clip.updatedBy = saved.updatedBy; }
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) expect(after[key]).toEqual(key === 'clips' ? clips : before[key]);
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function addedPitchBend(before: AIMuseProject, after: AIMuseProject): MidiPitchBend {
    const original = before.clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip, ids = Object.keys(saved.pitchBends).filter(id => !Object.hasOwn(original.pitchBends, id));
    expect(ids).toHaveLength(1); expect(saved.pitchBendOrder).toEqual([...original.pitchBendOrder, ids[0]]); expect(saved.revision).toBe(original.revision + 1); return saved.pitchBends[ids[0]];
  }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }
  async function owner(id: string, mode: 'instrument' | 'midi' | 'nested midi') {
    if (mode === 'instrument') return;
    const entry = privateBranch(id), changed = structuredClone(entry.current), track = createTrack('midi', ' Literal MIDI owner &🙂 \\n ', '');
    track.routing.outputTrackId = masterId; track.clipIds = [midiClipId]; changed.tracks[instrumentId].clipIds = [];
    if (mode === 'nested midi') { track.parentId = folderId; changed.tracks[folderId].childTrackIds.push(track.id); } else changed.trackOrder.push(track.id);
    changed.tracks[track.id] = track; changed.clips[midiClipId].trackId = track.id; entry.current = changed;
  }

  it('[377 baseline] accepts only a strict pitch-bend creation packet', async () => {
    const id = await prepared(), value = await request(id);
    expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedClip', 'expectedComparison', 'expectedMidiPitchBendCreation', 'expectedProject', 'expectedVariant', 'pitchBend']);
  });
  it('[377 baseline] produces detached pitch-bend requests from complete originals', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, midiClipId), original = structuredClone(captured.context), pitchBend = pitchBendValue(), value = producerFunction()(captured, project, variant, pitchBend);
    expect(value).toMatchObject({ action: 'add-midi-pitch-bend', expectedClip: captured.clip, expectedMidiPitchBendCreation: original, pitchBend }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedClip.notes[0].velocity = 0; value.expectedMidiPitchBendCreation.originals.destination.master.name = 'caller'; value.pitchBend.value = 0; pitchBend.tick = 1;
    expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant, pitchBendValue()).expectedMidiPitchBendCreation).toEqual(original);
    review.comparison.variantMidiNoteCreationContext!.clips[0].controls[0].value = 0; expect(producerFunction()(captured, project, variant, pitchBendValue()).expectedMidiPitchBendCreation).toEqual(original);
  });
  it.each(['instrument', 'midi', 'nested midi'] as const)('appends one guarded HUMAN pitch bend to an original %s owner', async mode => {
    const id = await prepared(); await owner(id, mode); const before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, pitchBend = addedPitchBend(branch, saved); expect(pitchBend).toMatchObject({ ...value.pitchBend, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id }); music(branch, saved, pitchBend); music(before, main());
    const tx = spy.mock.calls[0][1]; expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    expect(tx.operations).toEqual([{ kind: 'midi.pitch-bend.add', clipId: midiClipId, event: expect.objectContaining(value.pitchBend), expectedRevision: branch.clips[midiClipId].revision }]);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash); await refuse(value, id);
  });
  it('undoes and redoes exact pitch-bend identity position metadata and peer content', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), branch = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; music(branch, saved, addedPitchBend(branch, saved));
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(branch.clips);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(saved.clips); expect(await projects.getBranch(peer)).toEqual(peerBefore);
  });
  it.each([{ tick: 0, value: -1, channel: 0 }, { tick: Number.MAX_SAFE_INTEGER, value: 1, channel: 15 }, { tick: 961, value: 0, channel: 3 }, { tick: 0, value: Number.MIN_VALUE, channel: 0 }, { tick: 0, value: -Number.MIN_VALUE, channel: 15 }, { tick: 37, value: -0.1234567890123456, channel: 3 }])('preserves canonical scalar boundary and clip extent %j', async pitchBend => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, value = await request(id); value.pitchBend = pitchBend;
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!;
    expect(addedPitchBend(branch, saved)).toMatchObject(pitchBend); expect(saved.clips[midiClipId].durationTicks).toBe(branch.clips[midiClipId].durationTicks); music(branch, saved, addedPitchBend(branch, saved));
  });
  it.each([['tick', -1], ['tick', 0.5], ['tick', Number.MAX_SAFE_INTEGER + 1], ['tick', '1'], ['tick', Number.NaN], ['tick', Number.POSITIVE_INFINITY], ['value', -1.01], ['value', 1.01], ['value', Number.NaN], ['value', Number.POSITIVE_INFINITY], ['value', Number.NEGATIVE_INFINITY], ['value', '0'], ['value', null], ['channel', -1], ['channel', 16], ['channel', 1.5]] as const)('refuses invalid %s = %s before any effect', async (field, value) => {
    const id = await prepared(), packet = await request(id); await refuse({ ...packet, pitchBend: { ...packet.pitchBend, [field]: value } }, id);
  });
  it('refuses caller top-level authority', async () => {
    const id = await prepared();
    const keys = ['actor', 'operations', 'graph', 'id', 'notes'] as const;
    const extras = Object.fromEntries(keys.map(field => [field, 'caller']));
    await refuse(withRejectedAuthority(await request(id), extras), id);
  });
  it.each(['id', 'revision', 'createdBy', 'updatedAt'] as const)('refuses caller pitch-bend %s metadata', async field => {
    const id = await prepared(), value = await request(id); await refuse({ ...value, pitchBend: { ...value.pitchBend, [field]: 'caller' } }, id);
  });
  it('exposes complete originals and owner membership without a bend-only subset', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, context = (await compare(id)).variantMidiNoteCreationContext!;
    expect(context).toEqual(creationContext(branch)); expect(context.originals.clips.map(clip => clip.clipId)).toEqual([midiClipId, audioClipId, peerClipId, childAudioClipId]); expect(context.originals.tracks.find(track => track.trackId === emptyInstrumentId)!.clipIds).toEqual([]);
    expect(context.clips[0].notes).toHaveLength(1); expect(context.clips[0].controls).toHaveLength(1); expect(context.clips[0].pitchBends).toHaveLength(3);
  });
  it.each(['note', 'controller', 'bend', 'clip settings', 'owner', 'master', 'cached base', 'Main'] as const)('refuses same-frame %s drift', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current), clip = changed.clips[midiClipId] as MidiClip;
    if (mode === 'note') clip.notes[clip.noteOrder[0]].velocity = 0.9; else if (mode === 'controller') clip.controls[clip.controlOrder[0]].value = 0.9; else if (mode === 'bend') clip.pitchBends[clip.pitchBendOrder[0]].value = 0.9;
    else if (mode === 'clip settings') clip.gainDb = -5; else if (mode === 'owner') changed.tracks[instrumentId].clipIds = []; else if (mode === 'master') changed.tracks[masterId].name = 'Changed';
    else if (mode === 'cached base') (entry as unknown as { base: AIMuseProject }).base.name = 'Changed'; else changeStoredMain(project => { project.lyrics += 'unreviewed'; });
    if (mode !== 'cached base' && mode !== 'Main') entry.current = changed; await refuse(value, id);
  });
  it.each(['missing context', 'missing notes', 'missing controls', 'missing bends', 'duplicate order'] as const)('refuses incomplete %s captures', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), context = review.comparison.variantMidiNoteCreationContext!;
    if (mode === 'missing context') delete review.comparison.variantMidiNoteCreationContext;
    else if (mode === 'missing notes') context.clips[0].notes = []; else if (mode === 'missing controls') context.clips[0].controls = []; else if (mode === 'missing bends') context.clips[0].pitchBends = []; else context.clips[0].controlOrder.push(context.clips[0].controlOrder[0]);
    expect(() => captureFunction()(review, project, variant, midiClipId)).toThrow(/complete|Compare/);
  });
  it.each(['clip creator', 'owner', 'pitch bend order', 'project name', 'variant name'] as const)('refuses altered %s captured proposals', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, midiClipId);
    if (mode === 'clip creator') captured.clip.createdBy = 'caller'; else if (mode === 'owner') captured.context.originals.tracks[0].name = 'Caller'; else if (mode === 'pitch bend order') captured.clip.pitchBendOrder = []; else if (mode === 'project name') captured.projectName = 'Caller'; else captured.variantName = 'Caller';
    expect(() => producerFunction()(captured, project, variant, pitchBendValue())).toThrow(/Compare|reload|complete/);
  });
  it('returns an empty MIDI target list and never falls back to an audio clip', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); delete changed.clips[midiClipId]; changed.tracks[instrumentId].clipIds = []; entry.current = changed;
    const { project, variant, review } = await local(id); expect(contextFunction()(review, project, variant).clips).toEqual([]); expect(() => captureFunction()(review, project, variant, audioClipId)).toThrow(/original MIDI/);
  });
  it('adds to an empty clip while preserving its empty note and controller collections', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), clip = changed.clips[midiClipId] as MidiClip; clip.notes = {}; clip.noteOrder = []; clip.controls = {}; clip.controlOrder = []; clip.pitchBends = {}; clip.pitchBendOrder = []; entry.current = changed;
    const branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; music(branch, saved, addedPitchBend(branch, saved));
  });
  it.each(['MIDI content', 'Main content'] as const)('refuses %s changes during queue admission', async mode => {
    const id = await prepared(), value = await request(id), writesBefore = writes.mock.calls.length, journalBefore = journal.appendTransaction.mock.calls.length, preparesBefore = audio.prepareProject.mock.calls.length;
    const service = projects as unknown as { mutateProject: (key: string, action: () => Promise<unknown>) => Promise<unknown> }, original = service.mutateProject.bind(service); let changed = false;
    vi.spyOn(service, 'mutateProject').mockImplementation((key, action) => {
      if (!changed && key === 'branch:' + id) { changed = true; if (mode === 'Main content') changeStoredMain(project => { project.lyrics += 'queued'; }); else { const clip = privateBranch(id).current.clips[midiClipId] as MidiClip; clip.pitchBends[clip.pitchBendOrder[0]].value = 0.9; } }
      return original(key, action);
    });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(changed).toBe(true); expect(writes.mock.calls).toHaveLength(writesBefore); expect(journal.appendTransaction.mock.calls).toHaveLength(journalBefore); expect(audio.prepareProject.mock.calls).toHaveLength(preparesBefore);
  });
  it.each(['Main', 'MIDI'] as const)('aborts the prepared candidate when %s changes before publication', async mode => {
    const id = await prepared(), value = await request(id), branch = (await projects.getBranch(id))!, journalBefore = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += 'late'; }); else { const entry = privateBranch(id), changed = structuredClone(entry.current), clip = changed.clips[midiClipId] as MidiClip; clip.pitchBends[clip.pitchBendOrder[0]].value = 0.9; entry.current = changed; } });
    const response = await projects.manageHumanVariants(value); expect(response.kind === 'edit' && response.result.status, JSON.stringify(response)).toBe('conflict'); expect(journal.appendTransaction.mock.calls).toHaveLength(journalBefore); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    if (mode === 'Main') expect((await projects.getBranch(id))!.clips).toEqual(branch.clips);
    else { const current = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip; expect(current.pitchBendOrder).toEqual((branch.clips[midiClipId] as MidiClip).pitchBendOrder); expect(current.pitchBends[current.pitchBendOrder[0]].value).toBe(0.9); }
  });
});
