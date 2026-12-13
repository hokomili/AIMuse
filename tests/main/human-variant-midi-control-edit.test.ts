import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantComparison, type HumanVariantMidiNoteCreationContext, type HumanVariantMidiNoteCreationClip } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiClip = Extract<Clip, { kind: 'midi' }>;
type MidiControl = MidiClip['controls'][string];
type ControlEditValue = Pick<MidiControl, 'tick' | 'controller' | 'value' | 'channel'>;
type EditContext = HumanVariantMidiNoteCreationContext;
interface EditRequest {
  action: 'edit-midi-control'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiControlEdit: EditContext;
  expectedClip: HumanVariantMidiNoteCreationClip; expectedControl: MidiControl; control: ControlEditValue;
}
interface EditCapture { review: model.VariantReview; context: EditContext; clip: HumanVariantMidiNoteCreationClip; control: MidiControl; controlId: string; projectName: string; variantName: string }
describe('trusted captured variant MIDI controller editing', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, instrumentId: string, folderId: string, audioClipId: string, midiClipId: string, childAudioClipId: string, peerClipId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T03:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_CONTROL_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-control-edit-')); await mkdir(root, { recursive: true });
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
    const emptyInstrument = createTrack('instrument', ' Empty instrument &🙂 \n', ''); emptyInstrument.routing.outputTrackId = master.id; project.tracks[emptyInstrument.id] = emptyInstrument; project.trackOrder.push(emptyInstrument.id);
    const clipId = createId('clip'), noteId = createId('note');
    const clip: Clip = { ...entity(clipId), kind: 'midi', trackId: instrument.id, name: 'MIDI originals', color: '', startTick: 13, durationTicks: 960, muted: false, gainDb: -2, fadeIn: { durationTicks: 0, curve: 'equal-power' }, fadeOut: { durationTicks: 0, curve: 'equal-power' }, loopEnabled: false,
      notes: { [noteId]: { ...entity(noteId), startTick: 17, durationTicks: 480, pitch: 61, velocity: 0.3456789012345678, releaseVelocity: 0, channel: 3, probability: 1 } }, noteOrder: [noteId], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; instrument.clipIds = [clip.id];
    midiClipId = clip.id; const controlId = createId('control'), bendId = createId('bend'); clip.controls[controlId] = { ...entity(controlId), tick: 11, controller: 74, value: 0.2345678901234567, channel: 3 }; clip.controlOrder = [controlId]; clip.pitchBends[bendId] = { ...entity(bendId), tick: 12, value: -0.1234567890123456, channel: 3 }; clip.pitchBendOrder = [bendId];
    const target = clip.controls[controlId]; target.createdBy = 'original-controller-creator'; target.updatedBy = 'original-controller-editor'; target.revision = 2;
    const beforeId = createId('control'), afterId = createId('control'); clip.controls[beforeId] = { ...target, id: beforeId }; clip.controls[afterId] = { ...target, id: afterId }; clip.controlOrder = [beforeId, controlId, afterId];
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
  const prepared = async () => (await projects.createBranch(projectId, 'MIDI controller proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function creationContext(project: AIMuseProject): EditContext {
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
  const controlValue = (): ControlEditValue => ({ tick: 999, controller: 127, value: 0.8765432109876543, channel: 15 });
  async function request(id: string, target = midiClipId, controlId?: string): Promise<EditRequest> {
    const comparison = await compare(id), context = comparison.variantMidiNoteCreationContext ?? creationContext((await projects.getBranch(id))!), clip = context.clips.find(row => row.original.clipId === target)!;
    return { action: 'edit-midi-control', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiControlEdit: context, expectedClip: structuredClone(clip), expectedControl: structuredClone(clip.controls.find(row => row.id === (controlId ?? clip.controlOrder[1]))!), control: controlValue() };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiControlEditDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string, controlId: string) => EditCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiControlEditRequest; expect(typeof fn).toBe('function'); return fn as (capture: EditCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, control: ControlEditValue) => EditRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, edited?: MidiControl) {
    const clips = structuredClone(before.clips);
    if (edited) { const clip = clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip; clip.controls[edited.id] = edited; clip.revision = saved.revision; clip.updatedAt = saved.updatedAt; clip.updatedBy = saved.updatedBy; }
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) expect(after[key]).toEqual(key === 'clips' ? clips : before[key]);
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function editedControl(before: AIMuseProject, after: AIMuseProject): MidiControl {
    const original = before.clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip, id = original.controlOrder[1];
    expect(Object.keys(saved.controls)).toEqual(Object.keys(original.controls)); expect(saved.controlOrder).toEqual(original.controlOrder); expect(saved.revision).toBe(original.revision + 1);
    for (const peer of original.controlOrder.filter(key => key !== id)) expect(saved.controls[peer]).toEqual(original.controls[peer]); return saved.controls[id];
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


  it('[373 baseline] accepts one strict captured controller edit packet', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'control', 'expectedClip', 'expectedComparison', 'expectedControl', 'expectedMidiControlEdit', 'expectedProject', 'expectedVariant'].sort());
  });
  it('[373 baseline] captures a detached exact original and returns fresh controller edits', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), original = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, controlId = original.controlOrder[1], captured = captureFunction()(review, project, variant, midiClipId, controlId), context = structuredClone(captured.context), expected = structuredClone(captured.control), input = controlValue();
    const first = producerFunction()(captured, project, variant, input), second = producerFunction()(captured, project, variant, input);
    expect(first).toMatchObject({ expectedControl: expected, expectedMidiControlEdit: context, control: input }); expect(first).not.toBe(second); expect(first.expectedControl).not.toBe(second.expectedControl); expect(first.expectedClip).not.toBe(second.expectedClip);
    input.value = 0; first.expectedControl.value = 0; first.expectedClip.controls[0].value = 0; first.expectedMidiControlEdit.clips[0].controls[0].value = 0;
    expect(second.expectedControl).toEqual(expected); expect(captured.control).toEqual(expected); expect(captured.context).toEqual(context); expect(review.comparison.variantMidiNoteCreationContext).toEqual(context);
  });
  it.each(['instrument', 'midi', 'nested midi'] as const)('edits one exact original controller on an original %s owner', async mode => {
    const id = await prepared(); await owner(id, mode); const value = await request(id), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, source = await readFile(sourceFile);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, control = editedControl(before, after);
    expect(control).toMatchObject({ ...value.control, id: value.expectedControl.id, createdBy: value.expectedControl.createdBy, createdAt: value.expectedControl.createdAt, updatedBy: HUMAN_ACTOR.id, updatedAt: nowIso(), revision: value.expectedControl.revision + 1 });
    music(before, after, control); music(beforeMain, main()); expect(await readFile(sourceFile)).toEqual(source);
  });
  it.each(['tick', 'controller', 'value', 'channel'] as const)('changes only the requested %s scalar and canonical update metadata', async field => {
    const id = await prepared(), value = await request(id), before = (await projects.getBranch(id))!, original = value.expectedControl;
    value.control = { tick: original.tick, controller: original.controller, value: original.value, channel: original.channel, [field]: controlValue()[field] };
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, saved = editedControl(before, after); expect(saved).toMatchObject(value.control); music(before, after, saved);
  });
  it('refuses unchanged values in both the strict service and captured producer before effects', async () => {
    const id = await prepared(), value = await request(id), original = value.expectedControl; value.control = { tick: original.tick, controller: original.controller, value: original.value, channel: original.channel }; await refuse(value, id);
    const { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, midiClipId, original.id); expect(() => producerFunction()(captured, project, variant, value.control)).toThrow(/Change at least one/);
  });
  it('undoes and redoes exact controller identity creator metadata position and peer content', async () => {
    const id = await prepared(), peerId = await prepared(), peer = (await projects.getBranch(peerId))!, beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, value = await request(id);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; music(before, after, editedControl(before, after)); music(beforeMain, main());
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(before.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(after.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
  });
  it.each([{ tick: 0, controller: 0, value: 0, channel: 0 }, { tick: Number.MAX_SAFE_INTEGER, controller: 127, value: 1, channel: 15 }, { tick: 961, controller: 64, value: Number.MIN_VALUE, channel: 3 }])('retains canonical scalar boundaries and clip extent %j', async control => {
    const id = await prepared(), value = await request(id), before = (await projects.getBranch(id))!; value.control = control;
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, saved = editedControl(before, after); expect(saved).toMatchObject(control); music(before, after, saved);
  });
  const invalidValues: [keyof ControlEditValue, number][] = [['tick', -1], ['tick', 0.5], ['tick', Number.MAX_SAFE_INTEGER + 1], ['tick', Infinity], ['controller', -1], ['controller', 128], ['controller', 0.5], ['value', -0.01], ['value', 1.01], ['value', NaN], ['value', Infinity], ['channel', -1], ['channel', 16], ['channel', 0.5]];
  it.each(invalidValues)('refuses invalid %s = %s before effects', async (field, scalar) => { const id = await prepared(), value = await request(id); value.control[field] = scalar; await refuse(value, id); });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'caller', operations: [{ kind: 'midi.control.update' }], graph: 'caller',
    });
    await refuse(packet, id);
  });
  it.each(['id', 'revision', 'createdBy', 'updatedBy'] as const)('refuses replacement controller %s metadata', async claim => { const id = await prepared(), value = await request(id); Object.assign(value.control, { [claim]: claim === 'revision' ? 0 : 'caller' }); await refuse(value, id); });
  it.each(['creator', 'revision', 'value'] as const)('refuses altered expected controller %s originals', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'creator') value.expectedControl.createdBy = 'caller'; else if (mode === 'revision') value.expectedControl.revision++; else value.expectedControl.value = 0.25; await refuse(value, id);
  });
  it.each(['controller value', 'controller order', 'peer note', 'owner', 'master', 'cached base'] as const)('refuses same-frame unreviewed %s drift', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id) as { current: AIMuseProject; base: AIMuseProject }, changed = structuredClone(mode === 'cached base' ? entry.base : entry.current), clip = changed.clips[midiClipId] as MidiClip;
    if (mode === 'controller value') clip.controls[clip.controlOrder[1]].value = 0.9; else if (mode === 'controller order') clip.controlOrder.reverse(); else if (mode === 'peer note') clip.notes[clip.noteOrder[0]].velocity = 0.9;
    else if (mode === 'owner') changed.tracks[instrumentId].name += ' drift'; else if (mode === 'master') changed.tracks[masterId].name += ' drift'; else changed.lyrics += 'base drift';
    if (mode === 'cached base') entry.base = changed; else entry.current = changed; await refuse(value, id);
  });
  it.each(['missing context', 'controller order', 'master'] as const)('refuses incomplete %s controller edit context', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'missing context') delete (value as Partial<EditRequest>).expectedMidiControlEdit; else if (mode === 'controller order') value.expectedMidiControlEdit.clips[0].controlOrder = []; else delete (value.expectedMidiControlEdit.originals.destination as Partial<EditContext['originals']['destination']>).master; await refuse(value, id);
  });
  it.each(['target identity', 'creator', 'project name'] as const)('refuses altered captured %s before producing an edit', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), clip = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, captured = captureFunction()(review, project, variant, midiClipId, clip.controlOrder[1]);
    if (mode === 'target identity') captured.controlId = clip.controlOrder[0]; else if (mode === 'creator') captured.control.createdBy = 'caller'; else captured.projectName += ' altered';
    expect(() => producerFunction()(captured, project, variant, controlValue())).toThrow(/Compare|reload/);
  });
  it.each(['MIDI content', 'Main content'] as const)('refuses %s changes during queue admission', async mode => {
    const id = await prepared(), value = await request(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length;
    const service = projects as unknown as { mutateProject: (key: string, action: () => Promise<unknown>) => Promise<unknown> }, original = service.mutateProject.bind(service); let changed = false;
    vi.spyOn(service, 'mutateProject').mockImplementation((key, action) => { if (!changed && key === 'branch:' + id) { changed = true; if (mode === 'Main content') changeStoredMain(project => { project.lyrics += 'queued'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip; clip.controls[clip.controlOrder[1]].value = 0.9; entry.current = next; } } return original(key, action); });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(changed).toBe(true); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it.each(['Main', 'MIDI'] as const)('aborts a prepared candidate after late %s changes', async mode => {
    const id = await prepared(), value = await request(id), branch = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += 'late'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip; clip.controls[clip.controlOrder[1]].value = 0.9; entry.current = next; } });
    const response = await projects.manageHumanVariants(value); expect(response.kind === 'edit' && response.result.status, JSON.stringify(response)).toBe('conflict'); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    if (mode === 'Main') expect((await projects.getBranch(id))!.clips).toEqual(branch.clips); else { const current = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, before = branch.clips[midiClipId] as MidiClip; expect(current.controlOrder).toEqual(before.controlOrder); expect(current.controls[value.expectedControl.id].value).toBe(0.9); expect(current.controls[value.expectedControl.id].revision).toBe(value.expectedControl.revision); }
  });
  it.each(['missing controller', 'non-controller identity'] as const)('refuses an uncaptured %s while preserving all originals', async mode => {
    const id = await prepared(), value = await request(id); value.expectedControl.id = mode === 'missing controller' ? 'missing-control' : value.expectedClip.noteOrder[0]; await refuse(value, id);
    const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, midiClipId, value.expectedControl.id)).toThrow(/original MIDI/);
  });
});
