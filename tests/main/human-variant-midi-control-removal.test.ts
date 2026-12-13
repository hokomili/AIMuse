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
type RemovalContext = HumanVariantMidiNoteCreationContext;
interface RemovalRequest {
  action: 'delete-midi-control'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiControlRemoval: RemovalContext;
  expectedClip: HumanVariantMidiNoteCreationClip; expectedControl: MidiControl;
}
interface RemovalCapture { review: model.VariantReview; context: RemovalContext; clip: HumanVariantMidiNoteCreationClip; control: MidiControl; controlId: string; projectName: string; variantName: string }
describe('trusted captured variant MIDI controller removal', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_CONTROL_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-control-removal-')); await mkdir(root, { recursive: true });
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
  function creationContext(project: AIMuseProject): RemovalContext {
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
  async function request(id: string, target = midiClipId, controlId?: string): Promise<RemovalRequest> {
    const comparison = await compare(id), context = comparison.variantMidiNoteCreationContext ?? creationContext((await projects.getBranch(id))!), clip = context.clips.find(row => row.original.clipId === target)!;
    return { action: 'delete-midi-control', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiControlRemoval: context, expectedClip: structuredClone(clip), expectedControl: structuredClone(clip.controls.find(row => row.id === (controlId ?? clip.controlOrder[1]))!) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiControlRemovalDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string, controlId: string) => RemovalCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiControlRemovalRequest; expect(typeof fn).toBe('function'); return fn as (capture: RemovalCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, removedId?: string) {
    const clips = structuredClone(before.clips);
    if (removedId) { const clip = clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip; delete clip.controls[removedId]; clip.controlOrder = clip.controlOrder.filter(id => id !== removedId); clip.revision = saved.revision; clip.updatedAt = saved.updatedAt; clip.updatedBy = saved.updatedBy; }
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) expect(after[key]).toEqual(key === 'clips' ? clips : before[key]);
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function removedControl(before: AIMuseProject, after: AIMuseProject, id: string) {
    const original = before.clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip;
    expect(saved.controls[id]).toBeUndefined(); expect(Object.keys(saved.controls)).toEqual(Object.keys(original.controls).filter(key => key !== id)); expect(saved.controlOrder).toEqual(original.controlOrder.filter(key => key !== id)); expect(saved.revision).toBe(original.revision + 1); expect(saved.updatedBy).toBe(HUMAN_ACTOR.id); expect(saved.updatedAt).toBe(nowIso());
    for (const peer of original.controlOrder.filter(key => key !== id)) expect(saved.controls[peer]).toEqual(original.controls[peer]);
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
  it('[375 baseline] accepts one strict captured controller removal packet without replacements', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedClip', 'expectedComparison', 'expectedControl', 'expectedMidiControlRemoval', 'expectedProject', 'expectedVariant'].sort());
  });
  it('[375 baseline] captures a detached exact original and returns fresh controller removals', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), clip = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, captured = captureFunction()(review, project, variant, midiClipId, clip.controlOrder[1]), context = structuredClone(captured.context), original = structuredClone(captured.control);
    const first = producerFunction()(captured, project, variant), second = producerFunction()(captured, project, variant);
    expect(first).toMatchObject({ expectedControl: original, expectedMidiControlRemoval: context }); expect(first).not.toBe(second); expect(first.expectedControl).not.toBe(second.expectedControl); expect(first.expectedClip).not.toBe(second.expectedClip);
    first.expectedControl.value = 0; first.expectedClip.controls[0].value = 0; first.expectedMidiControlRemoval.clips[0].controls[0].value = 0;
    expect(second.expectedControl).toEqual(original); expect(captured.control).toEqual(original); expect(captured.context).toEqual(context); expect(review.comparison.variantMidiNoteCreationContext).toEqual(context);
  });
  it.each(['instrument', 'midi', 'nested midi'] as const)('removes one exact original controller on an original %s owner', async mode => {
    const id = await prepared(); await owner(id, mode); const value = await request(id), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, source = await readFile(sourceFile);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedControl(before, after, value.expectedControl.id); music(before, after, value.expectedControl.id); music(beforeMain, main()); expect(await readFile(sourceFile)).toEqual(source);
  });
  it.each([0, 1, 2])('removes only explicit ordered identity %s among musically identical controllers', async index => {
    const id = await prepared(), entry = privateBranch(id), next = structuredClone(entry.current); (next.clips[midiClipId] as MidiClip).controlOrder.reverse(); entry.current = next;
    const before = (await projects.getBranch(id))!, clip = before.clips[midiClipId] as MidiClip, controlId = clip.controlOrder[index], value = await request(id, midiClipId, controlId);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedControl(before, after, controlId); music(before, after, controlId);
  });
  it.each(['peer events', 'empty MIDI content'] as const)('retains the MIDI clip and membership after its final controller with %s', async mode => {
    const id = await prepared(), entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip, controlId = clip.controlOrder[1]; clip.controls = { [controlId]: clip.controls[controlId] }; clip.controlOrder = [controlId];
    if (mode === 'empty MIDI content') { clip.notes = {}; clip.noteOrder = []; clip.pitchBends = {}; clip.pitchBendOrder = []; } entry.current = next; const before = (await projects.getBranch(id))!, value = await request(id, midiClipId, controlId);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedControl(before, after, controlId); music(before, after, controlId); expect(after.tracks[clip.trackId].clipIds).toContain(midiClipId); expect(after.clips[midiClipId].durationTicks).toBe(clip.durationTicks);
  });
  it('undoes and redoes exact removed controller identity creator metadata position and peer content', async () => {
    const id = await prepared(), peerId = await prepared(), peer = (await projects.getBranch(peerId))!, beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, value = await request(id);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedControl(before, after, value.expectedControl.id); music(before, after, value.expectedControl.id); music(beforeMain, main());
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(before.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(after.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'caller', operations: [{ kind: 'midi.control.update' }], graph: 'caller',
    });
    await refuse(packet, id);
  });
  it.each(['control', 'tick', 'controller', 'value', 'channel'] as const)('refuses replacement %s values on a removal', async claim => { const id = await prepared(), value = await request(id); Object.assign(value, { [claim]: claim === 'control' ? { tick: 0, controller: 7, value: 0.5, channel: 0 } : 0 }); await refuse(value, id); });
  it.each(['creator', 'revision', 'value', 'creation time', 'last editor'] as const)('refuses altered expected controller %s originals', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'creator') value.expectedControl.createdBy = 'caller'; else if (mode === 'revision') value.expectedControl.revision++; else if (mode === 'value') value.expectedControl.value = 0.25; else if (mode === 'creation time') value.expectedControl.createdAt = '2030-01-01T00:00:00.000Z'; else value.expectedControl.updatedBy = 'caller'; await refuse(value, id);
  });
  it.each(['controller value', 'controller order', 'peer note', 'owner', 'master', 'cached base'] as const)('refuses same-frame unreviewed %s drift', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id) as { current: AIMuseProject; base: AIMuseProject }, changed = structuredClone(mode === 'cached base' ? entry.base : entry.current), clip = changed.clips[midiClipId] as MidiClip;
    if (mode === 'controller value') clip.controls[clip.controlOrder[1]].value = 0.9; else if (mode === 'controller order') clip.controlOrder.reverse(); else if (mode === 'peer note') clip.notes[clip.noteOrder[0]].velocity = 0.9;
    else if (mode === 'owner') changed.tracks[instrumentId].name += ' drift'; else if (mode === 'master') changed.tracks[masterId].name += ' drift'; else changed.lyrics += 'base drift';
    if (mode === 'cached base') entry.base = changed; else entry.current = changed; await refuse(value, id);
  });
  it.each(['missing context', 'controller order', 'master'] as const)('refuses incomplete %s controller removal context', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'missing context') delete (value as Partial<RemovalRequest>).expectedMidiControlRemoval; else if (mode === 'controller order') value.expectedMidiControlRemoval.clips[0].controlOrder = []; else delete (value.expectedMidiControlRemoval.originals.destination as Partial<RemovalContext['originals']['destination']>).master; await refuse(value, id);
  });
  it.each(['target identity', 'creator', 'project name', 'context', 'clip'] as const)('refuses altered captured %s before producing a removal', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), clip = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, captured = captureFunction()(review, project, variant, midiClipId, clip.controlOrder[1]);
    if (mode === 'target identity') captured.controlId = clip.controlOrder[0]; else if (mode === 'creator') captured.control.createdBy = 'caller'; else if (mode === 'project name') captured.projectName += ' altered'; else if (mode === 'context') captured.context.clips[0].controls[0].value = 0; else captured.clip.controls[0].value = 0;
    expect(() => producerFunction()(captured, project, variant)).toThrow(/Compare|reload/);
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
  it.each(['audio clip', 'unknown clip'] as const)('refuses an uncaptured %s target before effects', async mode => {
    const id = await prepared(), value = await request(id), target = mode === 'audio clip' ? audioClipId : 'unknown-midi-clip'; value.expectedClip.original.clipId = target; await refuse(value, id);
    const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, target, value.expectedControl.id)).toThrow(/original MIDI/);
  });
});
