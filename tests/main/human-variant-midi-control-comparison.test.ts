import { comparisonModes } from '../fixtures/comparison-modes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type AudioClip, type MediaAsset, type MidiClip, type MidiControlEvent, type MidiNote, type MidiPitchBendEvent, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

type Values = Pick<MidiControlEvent, 'tick' | 'controller' | 'value' | 'channel'>;
type ControlRow = { eventId: string; values: { base: Values | null; main: Values | null; variant: Values | null } };
type Detail = { kinds: { base: 'midi' | 'audio' | null; main: 'midi' | 'audio' | null; variant: 'midi' | 'audio' | null }; events: ControlRow[] };
type Comparison = HumanVariantComparison & { clipChanges?: { clipId: string; midiControls?: Detail }[] };
const original: Values = { tick: 0, controller: 74, value: 0.75, channel: 0 };
const alternatives: Record<keyof Values, readonly [number, number]> = { tick: [17, 31], controller: [0, 127], value: [0, 0.1234567890123456], channel: [15, 1] };
const cases = comparisonModes((Object.keys(alternatives) as (keyof Values)[]), (['branch-only', 'main-only', 'converged', 'different'] as const));
const midiKinds = { base: 'midi', main: 'midi', variant: 'midi' } as const;

describe('human comparison captures detached controller-event values without selective merge', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string; let trackId: string; let clipId: string; let ownedAudioIds: string[]; let eventId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_CONTROL_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-midi-controls-')); ownedAudioIds = [];
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!; const track = newTrack('midi'); trackId = track.id; const clip = newClip('Original MIDI'); clipId = clip.id; const event: MidiControlEvent = { ...entityBase('control', HUMAN_ACTOR), ...original }; eventId = event.id; expect(await projects.apply(transaction([{ kind: 'track.add', track }, { kind: 'clip.add', clip }, { kind: 'midi.control.add', clipId, event }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(kind: 'midi' | 'audio') { const track = createTrack(kind, `${kind} fixture`, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id; return track; }
  function newClip(name: string): MidiClip { return { ...entityBase('clip', HUMAN_ACTOR), kind: 'midi', trackId, name, color: '#8b5cf6', startTick: 1920, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; }
  function newNote(pitch = 60): MidiNote { return { ...entityBase('note', HUMAN_ACTOR), startTick: 0, durationTicks: 240, pitch, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 }; }
  function addition(field: 'notes' | 'controls' | 'pitchBends'): ProjectOperation { if (field === 'notes') return { kind: 'midi.note.add', clipId, note: newNote() }; if (field === 'controls') { const event: MidiControlEvent = { ...entityBase('control', HUMAN_ACTOR), tick: 0, controller: 74, value: 0.75, channel: 0 }; return { kind: 'midi.control.add', clipId, event }; } const event: MidiPitchBendEvent = { ...entityBase('bend', HUMAN_ACTOR), tick: 0, value: 0.25, channel: 0 }; return { kind: 'midi.pitch-bend.add', clipId, event }; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Captured MIDI count fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function request(variantId: string) { const project = projects.getProject(projectId)!; const variant = project.variants[variantId]; return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  async function compare(variantId: string): Promise<Comparison> { const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function bytes() { const project = projects.getProject(projectId)!; const values: Record<string, string> = {}; for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint' || ownedAudioIds.includes(asset.id)) values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return values; }
  async function readOnly(variantId: string) { const before = structuredClone(projects.getProject(projectId)); const snapshots = await bytes(); const core = await projects.compareBranch(variantId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction'); const human = await compare(variantId); const { textChanges: _text, orderChanges: _orders, trackChanges: _tracks, clipChanges: _clips, variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts } = human; expect({ variantId: comparedVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(_orders === undefined || typeof _orders === 'object').toBe(true); expect(_tracks === undefined || Array.isArray(_tracks)).toBe(true); expect(_clips === undefined || Array.isArray(_clips)).toBe(true); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return human; }

  function detail(human: Comparison, id = clipId) { return human.clipChanges?.find(row => row.clipId === id)?.midiControls; }
  function controlUpdate(changes: Partial<Values>): ProjectOperation { return { kind: 'midi.control.update', clipId, eventId, changes }; }
  function expected(eventId: string, base: Values | null, main: Values | null, variant: Values | null): ControlRow { return { eventId, values: { base, main, variant } }; }

  it.each(cases)('captures %s for %s without changing whole-clip conflict rules', async (field, mode) => {
    const { variantId } = await projects.createBranch(projectId, 'Controller values'); const [a, b] = alternatives[field]; if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction([controlUpdate({ [field]: a })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); if (mode !== 'branch-only') expect(await projects.apply(transaction([controlUpdate({ [field]: mode === 'different' ? b : a })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const human = await readOnly(variantId); const row = detail(human)!; expect(row).toEqual({ kinds: midiKinds, events: [expected(eventId, original, { ...original, [field]: mode === 'branch-only' ? original[field] : mode === 'different' ? b : a }, { ...original, [field]: mode === 'main-only' ? original[field] : a })] }); expect(human.conflicts.includes(`clips.${clipId}`)).toBe(mode === 'different'); expect(human.clipChanges!.find(value => value.clipId === clipId)).not.toHaveProperty('midiCounts'); if (mode === 'main-only') expect(human.changes.clips).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it.each(['branch-only', 'main-only'] as const)('captures an added %s controller event with absent event sides', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Added controller'); const event: MidiControlEvent = { ...entityBase('control', HUMAN_ACTOR), ...original, controller: 71 }; const op: ProjectOperation = { kind: 'midi.control.add', clipId, event }; expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, transaction([op]), HUMAN_ACTOR) : projects.apply(transaction([op]), HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toEqual({ kinds: midiKinds, events: [expected(event.id, null, mode === 'main-only' ? { ...original, controller: 71 } : null, mode === 'branch-only' ? { ...original, controller: 71 } : null)] });
  });

  it.each(['branch-only', 'main-only'] as const)('captures a removed %s controller event with absent event sides', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Removed controller'); const op: ProjectOperation = { kind: 'midi.control.delete', clipId, eventId }; expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, transaction([op]), HUMAN_ACTOR) : projects.apply(transaction([op]), HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toEqual({ kinds: midiKinds, events: [expected(eventId, original, mode === 'main-only' ? null : original, mode === 'branch-only' ? null : original)] });
  });

  it.each(['branch-only', 'main-only'] as const)('distinguishes an added %s empty MIDI clip from an absent clip', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Empty clip'); const clip = newClip('Empty'); const op: ProjectOperation = { kind: 'clip.add', clip }; expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, transaction([op]), HUMAN_ACTOR) : projects.apply(transaction([op]), HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId), clip.id)).toEqual({ kinds: { base: null, main: mode === 'main-only' ? 'midi' : null, variant: mode === 'branch-only' ? 'midi' : null }, events: [] });
  });

  it.each(['branch-only', 'main-only'] as const)('distinguishes a removed %s MIDI clip from an absent event', async mode => {
    const { variantId } = await projects.createBranch(projectId, 'Removed clip'); const op: ProjectOperation = { kind: 'clip.delete', clipId }; expect(await (mode === 'branch-only' ? projects.applyBranch(variantId, transaction([op]), HUMAN_ACTOR) : projects.apply(transaction([op]), HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toEqual({ kinds: { base: 'midi', main: mode === 'main-only' ? null : 'midi', variant: mode === 'branch-only' ? null : 'midi' }, events: [expected(eventId, original, mode === 'main-only' ? null : original, mode === 'branch-only' ? null : original)] });
  });

  it('returns detached controller scalars and rows without changing content or owned bytes', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached'); expect(await projects.applyBranch(variantId, transaction([controlUpdate({ controller: 71 })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const before = structuredClone(projects.getProject(projectId)); const branch = structuredClone(await projects.getBranch(variantId)); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const frame = detail(await compare(variantId))!; const saved = structuredClone(frame); frame.kinds.base = null; frame.events[0].values.base!.value = 0; frame.events[0].values.main!.channel = 15; frame.events[0].values.variant!.controller = 127; frame.events.push(expected('external-controller', null, null, null)); expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect(detail(await compare(variantId))).toEqual(saved);
  });

  it('omits controller values for a clip-name-only change', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Name only'); expect(await projects.applyBranch(variantId, transaction([{ kind: 'clip.update', clipId, changes: { name: 'Other name' } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toBeUndefined();
  });
  it.each(['notes', 'pitchBends'] as const)('omits unchanged controller values for %s-only changes', async field => {
    const { variantId } = await projects.createBranch(projectId, 'Other events'); expect(await projects.applyBranch(variantId, transaction([addition(field)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toBeUndefined();
  });

  it('distinguishes a present audio side while preserving fresh owned WAV bytes', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Audio type'); const track = newTrack('audio'); const path = join(root, 'Owned-audio.wav'); const data = encodeFloat32Wav([new Float32Array(64)], 48000, false); await writeFile(path, data); const asset: MediaAsset = { ...entityBase('asset', HUMAN_ACTOR), kind: 'audio', name: 'Owned-audio.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(data).digest('hex'), byteLength: data.length, storage: 'linked', externalPath: path, source: 'import', sampleRate: 48000, channels: 1, durationSamples: 64 }; ownedAudioIds.push(asset.id); projects.registerAssetSource(asset.id, path); const clip: AudioClip = { ...entityBase('clip', HUMAN_ACTOR), id: clipId, kind: 'audio', trackId: track.id, name: 'Audio replacement', color: '#22d3ee', startTick: 0, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 64, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] }; expect(await projects.apply(transaction([{ kind: 'asset.add', asset }, { kind: 'track.add', track }, { kind: 'clip.delete', clipId }, { kind: 'clip.add', clip }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toEqual({ kinds: { base: 'midi', main: 'audio', variant: 'midi' }, events: [expected(eventId, original, null, original)] });
  });

  it('preserves complete scalar precision zero and large tick values', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Precision'); const values: Values = { tick: 9007199254740000, controller: 127, value: 0.1234567890123456, channel: 15 }; expect(await projects.applyBranch(variantId, transaction([controlUpdate(values)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(detail(await readOnly(variantId))).toEqual({ kinds: midiKinds, events: [expected(eventId, original, original, values)] });
  });

  it('returns all 123 added controller identities without bodies metadata or pagination truncation', async () => {
    const { variantId } = await projects.createBranch(projectId, 'All controllers'); const events = Array.from({ length: 123 }, (_, index): MidiControlEvent => ({ ...entityBase('control', HUMAN_ACTOR), ...original, tick: index, controller: index % 128 })); expect(await projects.applyBranch(variantId, transaction(events.map(event => ({ kind: 'midi.control.add', clipId, event }))), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const frame = detail(await readOnly(variantId))!; expect(frame).toEqual({ kinds: midiKinds, events: events.map(event => expected(event.id, null, null, { ...original, tick: event.tick, controller: event.controller })) }); for (const row of frame.events) expect(Object.keys(row.values.variant!).sort()).toEqual(Object.keys(original).sort()); expect(JSON.stringify(frame)).not.toMatch(/"(?:createdAt|createdBy|revision|updatedAt|updatedBy|controlOrder)":/); expect(Object.keys(await projects.compareBranch(variantId)).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort());
  });
});
