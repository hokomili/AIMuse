import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison, type HumanVariantMidiNoteCreationContext, type HumanVariantMidiNoteCreationClip, type HumanVariantMidiNoteCreationValue } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiClip = Extract<Clip, { kind: 'midi' }>;
type MidiNote = MidiClip['notes'][string];
type CreationContext = HumanVariantMidiNoteCreationContext;
interface CreationRequest {
  action: 'add-midi-note'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiNoteCreation: CreationContext;
  expectedClip: HumanVariantMidiNoteCreationClip; note: HumanVariantMidiNoteCreationValue;
}
interface CreationCapture { review: model.VariantReview; context: CreationContext; clip: HumanVariantMidiNoteCreationClip; projectName: string; variantName: string }
describe('trusted captured variant MIDI note creation', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, folderId: string, emptyInstrumentId: string, audioClipId: string, midiClipId: string, childAudioClipId: string, peerClipId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_NOTE_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-note-creation-')); await mkdir(root, { recursive: true });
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
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'MIDI note proposal', HUMAN_ACTOR)).variantId;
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
      notes: Object.values(clip.notes).map(note => ({ ...note })), noteOrder: [...clip.noteOrder], controls: Object.values(clip.controls).map(control => ({ ...control })), controlOrder: [...clip.controlOrder],
      pitchBends: Object.values(clip.pitchBends).map(bend => ({ ...bend })), pitchBendOrder: [...clip.pitchBendOrder] }]; }) };
  }
  const noteValue = (): HumanVariantMidiNoteCreationValue => ({ startTick: 999, durationTicks: 30, pitch: 72, velocity: 0.8765432109876543, releaseVelocity: 0.1234567890123456, channel: 15, probability: 0.3456789012345678 });
  async function request(id: string, target = midiClipId): Promise<CreationRequest> {
    const comparison = await compare(id), context = comparison.variantMidiNoteCreationContext ?? creationContext((await projects.getBranch(id))!);
    return { action: 'add-midi-note', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiNoteCreation: context,
      expectedClip: structuredClone(context.clips.find(clip => clip.original.clipId === target)!), note: noteValue() };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiNoteCreationDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string) => CreationCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiNoteCreationRequest; expect(typeof fn).toBe('function'); return fn as (capture: CreationCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, note: HumanVariantMidiNoteCreationValue) => CreationRequest; }
  function contextFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiNoteCreationDraftContext; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => CreationContext; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, added?: MidiNote) {
    const clips = structuredClone(before.clips);
    if (added) { const clip = clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip; clip.notes[added.id] = added; clip.noteOrder.push(added.id); clip.revision = saved.revision; clip.updatedAt = saved.updatedAt; clip.updatedBy = saved.updatedBy; }
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) expect(after[key]).toEqual(key === 'clips' ? clips : before[key]);
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function addedNote(before: AIMuseProject, after: AIMuseProject): MidiNote {
    const original = before.clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip, ids = Object.keys(saved.notes).filter(id => !Object.hasOwn(original.notes, id));
    expect(ids).toHaveLength(1); expect(saved.noteOrder).toEqual([...original.noteOrder, ids[0]]); expect(saved.revision).toBe(original.revision + 1); return saved.notes[ids[0]];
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
  it.each(['instrument', 'midi', 'nested midi'] as const)('appends one guarded HUMAN MIDI note to an original %s owner', async mode => {
    const id = await prepared(); await owner(id, mode); const before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!, note = addedNote(branch, saved); expect(note).toMatchObject({ ...value.note, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    expect(Object.hasOwn((branch.clips[midiClipId] as MidiClip).notes, note.id)).toBe(false); music(branch, saved, note); music(before, main());
    const tx = spy.mock.calls[0][1]; expect(tx.actor).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][2]).toEqual(HUMAN_ACTOR); expect(spy.mock.calls[0][3]).toEqual(HumanVariantRequestSchema.parse(value));
    expect(tx.operations).toEqual([{ kind: 'midi.note.add', clipId: midiClipId, note: expect.objectContaining(value.note), expectedRevision: branch.clips[midiClipId].revision }]);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash); await refuse(value, id);
  });
  it('undoes and redoes the exact authored note and all MIDI content', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const saved = (await projects.getBranch(id))!; addedNote(branch, saved); expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(branch.clips);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(saved.clips); expect((await projects.getBranch(id))!.tracks).toEqual(branch.tracks);
  });
  it('preserves a peer variant, Main, all existing MIDI events and exact linked source bytes', async () => {
    const peer = await prepared(), id = await prepared(), peerBefore = await projects.getBranch(peer), before = structuredClone(main()), branch = (await projects.getBranch(id))!, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; music(branch, saved, addedNote(branch, saved)); music(before, main()); expect(await projects.getBranch(peer)).toEqual(peerBefore);
    for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
  });
  it('exposes complete detached clip settings, note control bend originals and owner membership', async () => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, comparison = await compare(id), context = comparison.variantMidiNoteCreationContext!;
    expect(context).toEqual(creationContext(branch)); expect(context.clips).toHaveLength(1); expect(context.originals.tracks).toHaveLength(6); expect(context.originals.clips.map(clip => clip.clipId)).toEqual([midiClipId, audioClipId, peerClipId, childAudioClipId]); expect(context.originals.tracks.find(track => track.trackId === emptyInstrumentId)!.clipIds).toEqual([]);
    const original = structuredClone(context); context.clips[0].notes[0].velocity = 0; context.clips[0].controls[0].value = 0; context.clips[0].pitchBends[0].value = 1; context.originals.destination.master.name = 'caller';
    expect((await compare(id)).variantMidiNoteCreationContext).toEqual(original); music(branch, (await projects.getBranch(id))!);
  });
  it('accepts only the strict internally authored MIDI note packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedClip', 'expectedComparison', 'expectedMidiNoteCreation', 'expectedProject', 'expectedVariant', 'note']);
  });
  it('refuses caller-authored before preparation or graph effects', async () => {
    const id = await prepared();
    const keys = ['actor', 'id', 'clipId', 'trackId', 'operations', 'clip', 'notes', 'controls', 'pitchBends', 'createdBy'] as const;
    const extras = Object.fromEntries(keys.map(field => [field, 'caller']));
    await refuse(withRejectedAuthority(await request(id), extras), id);
  });
  it.each(['id', 'revision', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'operations'] as const)('refuses caller-authored note %s', async field => {
    const id = await prepared(), value = await request(id); await refuse({ ...value, note: { ...value.note, [field]: 'caller' } }, id);
  });
  it.each([
    ['startTick', -1], ['startTick', 0.5], ['startTick', Number.MAX_SAFE_INTEGER], ['startTick', '1'],
    ['durationTicks', 0], ['durationTicks', -1], ['durationTicks', 0.5], ['durationTicks', Number.MAX_SAFE_INTEGER], ['durationTicks', '1'],
    ['pitch', -1], ['pitch', 128], ['pitch', 60.5], ['velocity', -0.01], ['velocity', 1.01], ['velocity', Number.NaN],
    ['releaseVelocity', -0.01], ['releaseVelocity', 1.01], ['channel', -1], ['channel', 16], ['channel', 1.5],
    ['probability', -0.01], ['probability', 1.01], ['probability', Number.POSITIVE_INFINITY],
  ] as const)('refuses invalid musical %s = %s', async (field, value) => {
    const id = await prepared(), packet = await request(id); await refuse({ ...packet, note: { ...packet.note, [field]: value } }, id);
  });
  it.each([
    { startTick: 0, durationTicks: 1, pitch: 0, velocity: 0, releaseVelocity: 0, channel: 0, probability: 0 },
    { startTick: Number.MAX_SAFE_INTEGER - 1, durationTicks: 1, pitch: 127, velocity: 1, releaseVelocity: 1, channel: 15, probability: 1 },
  ])('keeps canonical normalized musical limits and safe tick end %j', async note => {
    const id = await prepared(), branch = (await projects.getBranch(id))!, packet = await request(id); packet.note = note; expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; expect(saved.clips[midiClipId]).toMatchObject({ kind: 'midi', durationTicks: 960 }); const added = addedNote(branch, saved); expect(added).toMatchObject(note); music(branch, saved, added);
  });
  it.each(['note value', 'note creator', 'control value', 'bend value', 'clip creator', 'clip color', 'clip revision', 'owner members', 'master name', 'cached base', 'Main content'] as const)('refuses same-frame %s drift without any append', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id), changed = structuredClone(entry.current), clip = changed.clips[midiClipId] as MidiClip;
    if (mode === 'note value') clip.notes[clip.noteOrder[0]].velocity = 0.99; else if (mode === 'note creator') clip.notes[clip.noteOrder[0]].createdBy = 'other';
    else if (mode === 'control value') clip.controls[clip.controlOrder[0]].value = 0.99; else if (mode === 'bend value') clip.pitchBends[clip.pitchBendOrder[0]].value = 0.99;
    else if (mode === 'clip creator') clip.createdBy = 'other'; else if (mode === 'clip color') clip.color = 'changed'; else if (mode === 'clip revision') clip.revision++;
    else if (mode === 'owner members') changed.tracks[instrumentId].clipIds = []; else if (mode === 'master name') changed.tracks[masterId].name = 'changed';
    else if (mode === 'cached base') (entry as unknown as { base: AIMuseProject }).base.name = 'changed base'; else changeStoredMain(project => { project.lyrics += 'unreviewed'; });
    if (mode !== 'cached base' && mode !== 'Main content') entry.current = changed; await refuse(value, id);
  });
  it.each(['project', 'variant', 'comparison', 'variant discarded'] as const)('refuses stale %s observations', async mode => {
    const id = await prepared(), value = await request(id);
    if (mode === 'project') value.expectedProject.revision++; else if (mode === 'variant') value.expectedVariant.revision++; else if (mode === 'comparison') value.expectedComparison.variantRevision++; else changeStoredMain(project => { project.variants[id].status = 'discarded'; }); await refuse(value, id);
  });
  it('captures a detached note proposal with exact originals and fresh returned packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, midiClipId), original = structuredClone(captured.context), note = noteValue(), value = producerFunction()(captured, project, variant, note);
    expect(value).toMatchObject({ action: 'add-midi-note', expectedClip: captured.clip, expectedMidiNoteCreation: original, note }); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    value.expectedClip.notes[0].velocity = 0; value.expectedMidiNoteCreation.originals.destination.master.name = 'caller'; value.note.pitch = 0; note.pitch = 1;
    expect(captured.context).toEqual(original); expect(producerFunction()(captured, project, variant, noteValue()).expectedMidiNoteCreation).toEqual(original);
    review.comparison.variantMidiNoteCreationContext!.clips[0].controls[0].value = 0; expect(producerFunction()(captured, project, variant, noteValue()).expectedMidiNoteCreation).toEqual(original);
  });
  it.each(['missing', 'null', 'missing clip', 'missing owner', 'missing note', 'duplicate order', 'missing control', 'missing bend', 'different clip', 'extra graph'] as const)('refuses incomplete %s capture without Main fallback', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), context = review.comparison.variantMidiNoteCreationContext!;
    if (mode === 'missing') delete review.comparison.variantMidiNoteCreationContext; else if (mode === 'null') review.comparison.variantMidiNoteCreationContext = null as unknown as CreationContext;
    else if (mode === 'missing clip') context.clips = []; else if (mode === 'missing owner') context.originals.tracks.shift(); else if (mode === 'missing note') context.clips[0].notes = [];
    else if (mode === 'duplicate order') context.clips[0].noteOrder.push(context.clips[0].noteOrder[0]); else if (mode === 'missing control') context.clips[0].controls = []; else if (mode === 'missing bend') context.clips[0].pitchBends = [];
    else if (mode === 'different clip') context.clips[0].original.name = 'different'; else Object.assign(context, { graph: project }); expect(() => captureFunction()(review, project, variant, midiClipId)).toThrow(/complete|Compare/);
  });
  it.each(['project name', 'variant name', 'clip creator', 'note value', 'control order', 'context owner', 'inactive'] as const)('refuses altered %s captured proposal', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, midiClipId);
    if (mode === 'project name') captured.projectName += 'changed'; else if (mode === 'variant name') captured.variantName += 'changed'; else if (mode === 'clip creator') captured.clip.createdBy = 'other'; else if (mode === 'note value') captured.clip.notes[0].velocity = 0;
    else if (mode === 'control order') captured.clip.controlOrder = []; else if (mode === 'context owner') captured.context.originals.tracks[0].name = 'changed'; else variant.status = 'discarded';
    expect(() => producerFunction()(captured, project, variant, noteValue())).toThrow(/Compare|reload|complete/);
  });
  it.each(['missing', 'audio'] as const)('refuses a local %s clip target', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, mode === 'audio' ? audioClipId : 'missing')).toThrow(/original MIDI/);
  });
  it('returns a complete empty MIDI target list without selecting an audio clip', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); delete changed.clips[midiClipId]; changed.tracks[instrumentId].clipIds = []; entry.current = changed;
    const { project, variant, review } = await local(id); expect(contextFunction()(review, project, variant).clips).toEqual([]); expect(() => captureFunction()(review, project, variant, audioClipId)).toThrow(/original MIDI/);
  });
  it('appends into a completely empty original MIDI clip without inventing controls or bends', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current), clip = changed.clips[midiClipId] as MidiClip;
    clip.notes = {}; clip.noteOrder = []; clip.controls = {}; clip.controlOrder = []; clip.pitchBends = {}; clip.pitchBendOrder = []; entry.current = changed;
    const branch = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const saved = (await projects.getBranch(id))!; music(branch, saved, addedNote(branch, saved));
  });
  it('retains all MIDI clips and musical originals beyond one hundred targets', async () => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current);
    for (let index = 0; index < 118; index++) { const clip = { ...structuredClone(changed.clips[midiClipId]), ...entity(createId('clip')), name: 'Literal MIDI clip ' + index }; changed.clips[clip.id] = clip; changed.tracks[instrumentId].clipIds.push(clip.id); } entry.current = changed;
    const { project, variant, review } = await local(id), context = contextFunction()(review, project, variant), lastId = changed.tracks[instrumentId].clipIds.at(-1)!;
    expect(context.clips).toHaveLength(119); const captured = captureFunction()(review, project, variant, lastId); expect(producerFunction()(captured, project, variant, noteValue()).expectedMidiNoteCreation).toEqual(context);
  });
  it.each(['note key', 'control key', 'bend key', 'note order', 'control order', 'bend order', 'hidden note', 'accessor velocity', 'accessor bend', 'extra note metadata'] as const)('withholds malformed %s context before hidden readers run', async mode => {
    const id = await prepared(), changed = structuredClone((await projects.getBranch(id))!), clip = changed.clips[midiClipId] as MidiClip, getter = vi.fn(() => 0.5);
    if (mode === 'note key') clip.notes[clip.noteOrder[0]].id = 'other'; else if (mode === 'control key') clip.controls[clip.controlOrder[0]].id = 'other'; else if (mode === 'bend key') clip.pitchBends[clip.pitchBendOrder[0]].id = 'other';
    else if (mode === 'note order') clip.noteOrder.push(clip.noteOrder[0]); else if (mode === 'control order') clip.controlOrder = []; else if (mode === 'bend order') clip.pitchBendOrder = [];
    else if (mode === 'hidden note') Object.defineProperty(clip.notes, clip.noteOrder[0], { value: clip.notes[clip.noteOrder[0]], enumerable: false });
    else if (mode === 'accessor velocity') Object.defineProperty(clip.notes[clip.noteOrder[0]], 'velocity', { get: getter, enumerable: true }); else if (mode === 'accessor bend') Object.defineProperty(clip.pitchBends[clip.pitchBendOrder[0]], 'value', { get: getter, enumerable: true }); else Object.assign(clip.notes[clip.noteOrder[0]], { graph: 'caller' });
    const helperModule = '../../src/common/' + 'human-variant-midi-note-creation'; const { buildHumanVariantMidiNoteCreationContext } = await import(helperModule);
    expect(buildHumanVariantMidiNoteCreationContext(changed)).toBeUndefined(); expect(getter).not.toHaveBeenCalled();
  });
  it.each(['MIDI content', 'Main content'] as const)('refuses %s drift while waiting for its serialized edit', async mode => {
    const id = await prepared(), value = await request(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length;
    const service = projects as unknown as { mutateProject: (key: string, action: () => Promise<unknown>) => Promise<unknown> }, original = service.mutateProject.bind(service); let changed = false, expectedMain: AIMuseProject | undefined, expectedBranch: AIMuseProject | undefined;
    vi.spyOn(service, 'mutateProject').mockImplementation((key, action) => {
      if (!changed && key === 'branch:' + id) { changed = true; if (mode === 'Main content') changeStoredMain(project => { project.lyrics += 'queued unreviewed'; }); else { const clip = privateBranch(id).current.clips[midiClipId] as MidiClip; clip.notes[clip.noteOrder[0]].velocity = 0.99; } expectedMain = structuredClone(main()); expectedBranch = structuredClone(privateBranch(id).current); }
      return original(key, action);
    });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(changed).toBe(true); expect(main()).toEqual(expectedMain); expect(await projects.getBranch(id)).toEqual(expectedBranch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it('aborts a prepared metadata candidate when Main changes before publication', async () => {
    const id = await prepared(), value = await request(id), before = structuredClone(main()), branch = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { changeStoredMain(project => { project.lyrics += 'late unreviewed'; }); });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual({ ...before, lyrics: before.lyrics + 'late unreviewed' });
    expect(await projects.getBranch(id)).toEqual(branch); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
});
