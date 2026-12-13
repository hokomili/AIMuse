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
type MidiPitchBend = MidiClip['pitchBends'][string];
type RemovalContext = HumanVariantMidiNoteCreationContext;
interface RemovalRequest {
  action: 'delete-midi-pitch-bend'; expectedProject: model.VariantReview['expectedProject']; expectedVariant: model.VariantReview['expectedVariant'];
  expectedComparison: model.VariantReview['comparison']['comparisonCapture']; expectedMidiPitchBendRemoval: RemovalContext;
  expectedClip: HumanVariantMidiNoteCreationClip; expectedPitchBend: MidiPitchBend;
}
interface RemovalCapture { review: model.VariantReview; context: RemovalContext; clip: HumanVariantMidiNoteCreationClip; pitchBend: MidiPitchBend; pitchBendId: string; projectName: string; variantName: string }
describe('trusted captured variant MIDI pitch bend removal', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_PITCH_BEND_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-pitch-bend-removal-')); await mkdir(root, { recursive: true });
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
    midiClipId = clip.id; const bendId = createId('bend'), controlId = createId('control');
    clip.pitchBends[bendId] = { ...entity(bendId), tick: 12, value: -0.1234567890123456, channel: 3 }; clip.pitchBendOrder = [bendId];
    clip.controls[controlId] = { ...entity(controlId), tick: 11, controller: 74, value: 0.2345678901234567, channel: 3 }; clip.controlOrder = [controlId];
    const target = clip.pitchBends[bendId]; target.createdBy = 'original-pitch-bend-creator'; target.updatedBy = 'original-pitch-bend-editor'; target.revision = 2;
    const beforeId = createId('bend'), afterId = createId('bend');
    clip.pitchBends[beforeId] = { ...target, id: beforeId, createdBy: 'peer-bend-before', updatedBy: 'peer-before-editor', revision: 1 };
    clip.pitchBends[afterId] = { ...target, id: afterId, createdBy: 'peer-bend-after', updatedBy: 'peer-after-editor', revision: 3 }; clip.pitchBendOrder = [beforeId, bendId, afterId];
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
  const prepared = async () => (await projects.createBranch(projectId, 'MIDI pitch bend proposal', HUMAN_ACTOR)).variantId;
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
  async function request(id: string, target = midiClipId, pitchBendId?: string): Promise<RemovalRequest> {
    const comparison = await compare(id), context = comparison.variantMidiNoteCreationContext ?? creationContext((await projects.getBranch(id))!), clip = context.clips.find(row => row.original.clipId === target)!;
    return { action: 'delete-midi-pitch-bend', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedMidiPitchBendRemoval: context, expectedClip: structuredClone(clip), expectedPitchBend: structuredClone(clip.pitchBends.find(row => row.id === (pitchBendId ?? clip.pitchBendOrder[1]))!) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantMidiPitchBendRemovalDraft; expect(typeof fn).toBe('function'); return fn as (review: model.VariantReview | undefined, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, clipId: string, pitchBendId: string) => RemovalCapture; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantMidiPitchBendRemovalRequest; expect(typeof fn).toBe('function'); return fn as (capture: RemovalCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined) => RemovalRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject }> }).branches.get(id)!; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function music(before: AIMuseProject, after: AIMuseProject, removedId?: string) {
    const clips = structuredClone(before.clips);
    if (removedId) { const clip = clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip; delete clip.pitchBends[removedId]; clip.pitchBendOrder = clip.pitchBendOrder.filter(id => id !== removedId); clip.revision = saved.revision; clip.updatedAt = saved.updatedAt; clip.updatedBy = saved.updatedBy; }
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables', 'provenance'] as const) expect(after[key]).toEqual(key === 'clips' ? clips : before[key]);
    for (const [id, asset] of Object.entries(before.assets)) expect(after.assets[id]).toEqual(asset);
  }
  function removedPitchBend(before: AIMuseProject, after: AIMuseProject, id: string) {
    const original = before.clips[midiClipId] as MidiClip, saved = after.clips[midiClipId] as MidiClip;
    expect(saved.pitchBends[id]).toBeUndefined(); expect(Object.keys(saved.pitchBends)).toEqual(Object.keys(original.pitchBends).filter(key => key !== id)); expect(saved.pitchBendOrder).toEqual(original.pitchBendOrder.filter(key => key !== id)); expect(saved.revision).toBe(original.revision + 1); expect(saved.updatedBy).toBe(HUMAN_ACTOR.id); expect(saved.updatedAt).toBe(nowIso());
    for (const peer of original.pitchBendOrder.filter(key => key !== id)) expect(saved.pitchBends[peer]).toEqual(original.pitchBends[peer]);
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
  it('[381 baseline] accepts one strict captured pitch bend removal packet without replacements', async () => {
    const id = await prepared(), value = await request(id); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedClip', 'expectedComparison', 'expectedPitchBend', 'expectedMidiPitchBendRemoval', 'expectedProject', 'expectedVariant'].sort());
  });
  it('[381 baseline] captures a detached exact original and returns fresh pitch bend removals', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), clip = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, captured = captureFunction()(review, project, variant, midiClipId, clip.pitchBendOrder[1]), context = structuredClone(captured.context), original = structuredClone(captured.pitchBend);
    const first = producerFunction()(captured, project, variant), second = producerFunction()(captured, project, variant);
    expect(first).toMatchObject({ expectedPitchBend: original, expectedMidiPitchBendRemoval: context }); expect(first).not.toBe(second); expect(first.expectedPitchBend).not.toBe(second.expectedPitchBend); expect(first.expectedClip).not.toBe(second.expectedClip);
    first.expectedPitchBend.value = 0; first.expectedClip.pitchBends[0].value = 0; first.expectedMidiPitchBendRemoval.clips[0].pitchBends[0].value = 0;
    expect(second.expectedPitchBend).toEqual(original); expect(captured.pitchBend).toEqual(original); expect(captured.context).toEqual(context); expect(review.comparison.variantMidiNoteCreationContext).toEqual(context);
  });
  it.each(['instrument', 'midi', 'nested midi'] as const)('removes one exact original pitch bend on an original %s owner', async mode => {
    const id = await prepared(); await owner(id, mode); const value = await request(id), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, source = await readFile(sourceFile);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedPitchBend(before, after, value.expectedPitchBend.id); music(before, after, value.expectedPitchBend.id); music(beforeMain, main()); expect(await readFile(sourceFile)).toEqual(source);
  });
  it.each([0, 1, 2])('removes only explicit ordered identity %s among musically identical pitch bends', async index => {
    const id = await prepared(), entry = privateBranch(id), next = structuredClone(entry.current); (next.clips[midiClipId] as MidiClip).pitchBendOrder.reverse(); entry.current = next;
    const before = (await projects.getBranch(id))!, clip = before.clips[midiClipId] as MidiClip, pitchBendId = clip.pitchBendOrder[index], value = await request(id, midiClipId, pitchBendId);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedPitchBend(before, after, pitchBendId); music(before, after, pitchBendId);
  });
  it.each(['peer events', 'empty MIDI content'] as const)('retains the MIDI clip and membership after its final pitch bend with %s', async mode => {
    const id = await prepared(), entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip, pitchBendId = clip.pitchBendOrder[1]; clip.pitchBends = { [pitchBendId]: clip.pitchBends[pitchBendId] }; clip.pitchBendOrder = [pitchBendId];
    if (mode === 'empty MIDI content') { clip.notes = {}; clip.noteOrder = []; clip.controls = {}; clip.controlOrder = []; } entry.current = next; const before = (await projects.getBranch(id))!, value = await request(id, midiClipId, pitchBendId);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedPitchBend(before, after, pitchBendId); music(before, after, pitchBendId); expect(after.tracks[clip.trackId].clipIds).toContain(midiClipId); expect(after.clips[midiClipId].durationTicks).toBe(clip.durationTicks);
  });
  it('undoes and redoes exact removed pitch bend identity creator metadata position and peer content', async () => {
    const id = await prepared(), peerId = await prepared(), peer = (await projects.getBranch(peerId))!, beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, value = await request(id);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; removedPitchBend(before, after, value.expectedPitchBend.id); music(before, after, value.expectedPitchBend.id); music(beforeMain, main());
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(before.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(after.clips); expect(await projects.getBranch(peerId)).toEqual(peer);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'caller', operations: [{ kind: 'midi.pitch-bend.update' }], graph: 'caller',
    });
    await refuse(packet, id);
  });
  it.each(['pitchBend', 'tick', 'value', 'channel'] as const)('refuses replacement %s values on a removal', async claim => { const id = await prepared(), value = await request(id); Object.assign(value, { [claim]: claim === 'pitchBend' ? { tick: 0, value: 0.5, channel: 0 } : 0 }); await refuse(value, id); });
  it.each(['creator', 'revision', 'value', 'creation time', 'last editor'] as const)('refuses altered expected pitch bend %s originals', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'creator') value.expectedPitchBend.createdBy = 'caller'; else if (mode === 'revision') value.expectedPitchBend.revision++; else if (mode === 'value') value.expectedPitchBend.value = 0.25; else if (mode === 'creation time') value.expectedPitchBend.createdAt = '2030-01-01T00:00:00.000Z'; else value.expectedPitchBend.updatedBy = 'caller'; await refuse(value, id);
  });
  it.each(['pitch bend value', 'pitch bend order', 'peer note', 'peer controller', 'owner', 'master', 'cached base'] as const)('refuses same-frame unreviewed %s drift', async mode => {
    const id = await prepared(), value = await request(id), entry = privateBranch(id) as { current: AIMuseProject; base: AIMuseProject }, changed = structuredClone(mode === 'cached base' ? entry.base : entry.current), clip = changed.clips[midiClipId] as MidiClip;
    if (mode === 'pitch bend value') clip.pitchBends[clip.pitchBendOrder[1]].value = 0.9; else if (mode === 'pitch bend order') clip.pitchBendOrder.reverse(); else if (mode === 'peer note') clip.notes[clip.noteOrder[0]].velocity = 0.9; else if (mode === 'peer controller') clip.controls[clip.controlOrder[0]].value = 0.75;
    else if (mode === 'owner') changed.tracks[instrumentId].name += ' drift'; else if (mode === 'master') changed.tracks[masterId].name += ' drift'; else changed.lyrics += 'base drift';
    if (mode === 'cached base') entry.base = changed; else entry.current = changed; await refuse(value, id);
  });
  it.each(['missing context', 'pitch bend order', 'master'] as const)('refuses incomplete %s pitch bend removal context', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'missing context') delete (value as Partial<RemovalRequest>).expectedMidiPitchBendRemoval; else if (mode === 'pitch bend order') value.expectedMidiPitchBendRemoval.clips[0].pitchBendOrder = []; else delete (value.expectedMidiPitchBendRemoval.originals.destination as Partial<RemovalContext['originals']['destination']>).master; await refuse(value, id);
  });
  it.each(['target identity', 'creator', 'project name', 'context', 'clip'] as const)('refuses altered captured %s before producing a removal', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), clip = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, captured = captureFunction()(review, project, variant, midiClipId, clip.pitchBendOrder[1]);
    if (mode === 'target identity') captured.pitchBendId = clip.pitchBendOrder[0]; else if (mode === 'creator') captured.pitchBend.createdBy = 'caller'; else if (mode === 'project name') captured.projectName += ' altered'; else if (mode === 'context') captured.context.clips[0].pitchBends[0].value = 0; else captured.clip.pitchBends[0].value = 0;
    expect(() => producerFunction()(captured, project, variant)).toThrow(/Compare|reload/);
  });
  it.each(['MIDI content', 'Main content'] as const)('refuses %s changes during queue admission', async mode => {
    const id = await prepared(), value = await request(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length;
    const service = projects as unknown as { mutateProject: (key: string, action: () => Promise<unknown>) => Promise<unknown> }, original = service.mutateProject.bind(service); let changed = false;
    vi.spyOn(service, 'mutateProject').mockImplementation((key, action) => { if (!changed && key === 'branch:' + id) { changed = true; if (mode === 'Main content') changeStoredMain(project => { project.lyrics += 'queued'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip; clip.pitchBends[clip.pitchBendOrder[1]].value = 0.9; entry.current = next; } } return original(key, action); });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(changed).toBe(true); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it.each(['Main', 'MIDI'] as const)('aborts a prepared candidate after late %s changes', async mode => {
    const id = await prepared(), value = await request(id), branch = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += 'late'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip; clip.pitchBends[clip.pitchBendOrder[1]].value = 0.9; entry.current = next; } });
    const response = await projects.manageHumanVariants(value); expect(response.kind === 'edit' && response.result.status, JSON.stringify(response)).toBe('conflict'); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    if (mode === 'Main') expect((await projects.getBranch(id))!.clips).toEqual(branch.clips); else { const current = (await projects.getBranch(id))!.clips[midiClipId] as MidiClip, before = branch.clips[midiClipId] as MidiClip; expect(current.pitchBendOrder).toEqual(before.pitchBendOrder); expect(current.pitchBends[value.expectedPitchBend.id].value).toBe(0.9); expect(current.pitchBends[value.expectedPitchBend.id].revision).toBe(value.expectedPitchBend.revision); }
  });
  it.each(['missing pitch bend', 'non-pitch bend identity'] as const)('refuses an uncaptured %s while preserving all originals', async mode => {
    const id = await prepared(), value = await request(id); value.expectedPitchBend.id = mode === 'missing pitch bend' ? 'missing-pitchBend' : value.expectedClip.noteOrder[0]; await refuse(value, id);
    const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, midiClipId, value.expectedPitchBend.id)).toThrow(/original MIDI/);
  });
  it.each(['audio clip', 'unknown clip'] as const)('refuses an uncaptured %s target before effects', async mode => {
    const id = await prepared(), value = await request(id), target = mode === 'audio clip' ? audioClipId : 'unknown-midi-clip'; value.expectedClip.original.clipId = target; await refuse(value, id);
    const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, target, value.expectedPitchBend.id)).toThrow(/original MIDI/);
  });
  it.each([-1, 0, 1, Number.MIN_VALUE, -Number.MIN_VALUE])('removes the exact original signed bend value %s without replacement fields', async originalValue => {
    changeStoredMain(project => { const clip = project.clips[midiClipId] as MidiClip; clip.pitchBends[clip.pitchBendOrder[1]].value = originalValue; });
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id); expect(value.expectedPitchBend.value).toBe(originalValue);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!;
    removedPitchBend(before, after, value.expectedPitchBend.id); music(before, after, value.expectedPitchBend.id);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(before.clips);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.clips).toEqual(after.clips);
  });
  it('refuses an audio-owned MIDI bend removal before effects and before capture', async () => {
    const id = await prepared(), entry = privateBranch(id), next = structuredClone(entry.current), clip = next.clips[midiClipId] as MidiClip, audioOwner = next.clips[audioClipId].trackId;
    next.tracks[instrumentId].clipIds = next.tracks[instrumentId].clipIds.filter(value => value !== midiClipId); next.tracks[audioOwner].clipIds.push(midiClipId); clip.trackId = audioOwner; entry.current = next;
    const value = await request(id); await refuse(value, id); const { project, variant, review } = await local(id);
    expect(() => captureFunction()(review, project, variant, midiClipId, value.expectedPitchBend.id)).toThrow('Compare again to obtain every complete MIDI clip and content original.');
  });

});
