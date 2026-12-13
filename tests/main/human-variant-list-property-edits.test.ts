import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type Clip, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import { listPropertyDraft, type ListPropertyAction } from '../../src/renderer/variant-list-property-drafts';
import type { VariantReview } from '../../src/renderer/variant-review';

// One suite for the 23 track and clip property edits that share the main-process handler in
// src/main/human-variant-frame-edits.ts and the dialog model in src/renderer/variant-list-property-drafts.ts.
// Each row is checked for its own value rules, operation, label and model wiring; the shared steps run once for
// clips and once for tracks. It replaces 23 per-property files that repeated the same shared checks.

const MISSING = Symbol('missing');
type Entity = 'clip' | 'track';
type Any = Record<string, any>;
interface Domain { valid: Record<string, unknown>; invalid: Record<string, unknown>; wrongType: unknown }
interface Row extends Domain {
  action: ListPropertyAction; entity: Entity; field: string; key: string; audioOnly: boolean;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** A supported value that differs from the fixture. */
  value: unknown;
  changes(value: any, before: Any): Record<string, unknown>;
  stored(entity: Any): unknown;
  normalize?(value: unknown): unknown;
  /** The compared row may leave the value out (an unset loop length). */
  optional?: boolean;
}

const decimal = (min: number, max: number, fraction: number): Domain => ({
  valid: { minimum: min, maximum: max, zero: 0, 'negative-zero': -0, fraction, 'smallest-positive': Number.MIN_VALUE },
  invalid: { above: max + 0.1, below: min - 0.1, 'round-up': max + Math.abs(max || 1) * Number.EPSILON * 4, 'round-down': min - Math.abs(min || 1) * Number.EPSILON * 4, huge: Number.MAX_VALUE, nan: NaN, 'positive-infinity': Infinity, 'negative-infinity': -Infinity, string: String(fraction), boolean: false, null: null, array: [], object: {}, missing: MISSING },
  wrongType: String(fraction),
});
const whole = (positive: boolean): Domain => ({
  valid: { ...(positive ? {} : { zero: 0, 'negative-zero': -0 }), one: 1, two: 2, ordinary: 9601, large: 2 ** 40, 'max-safe': Number.MAX_SAFE_INTEGER },
  invalid: { ...(positive ? { zero: 0, 'negative-zero': -0 } : {}), negative: -1, fraction: 1.5, unsafe: Number.MAX_SAFE_INTEGER + 1, nan: NaN, infinity: Infinity, string: '1', boolean: true, null: null, array: [], object: {}, missing: MISSING },
  wrongType: '1',
});
const name: Domain = { valid: { literal: ' <img src=x> &🙂 \n', limit: '界'.repeat(200), 'surrogate-limit': '🙂'.repeat(100), padded: '  Spaced name  ' }, invalid: { empty: '', blank: '   ', whitespace: ' \n\t ', length: '界'.repeat(201), number: 7, boolean: true, null: null, object: { value: 'Name' }, missing: MISSING }, wrongType: 7 };
const color: Domain = { valid: { empty: '', spaces: '   ', literal: '<b>#fff</b> &🙂', limit: 'c'.repeat(40), 'surrogate-limit': '🙂'.repeat(20) }, invalid: { length: 'c'.repeat(41), 'surrogate-length': '🙂'.repeat(20) + 'c', number: 7, null: null, object: { value: 'Color' }, missing: MISSING }, wrongType: 7 };
const flag: Domain = { valid: { true: true, false: false }, invalid: { string: 'true', 'number-one': 1, 'number-zero': 0, 'number-negative': -1, nan: NaN, infinity: Infinity, null: null, array: [], object: {}, missing: MISSING }, wrongType: 'true' };
const choice = (...values: string[]): Domain => ({ valid: Object.fromEntries(values.map(value => [value, value])), invalid: { unknown: 'other', case: values[0].toUpperCase(), 'leading-space': ' ' + values[0], 'trailing-space': values[0] + ' ', empty: '', number: 0, null: null, missing: MISSING }, wrongType: 0 });
const trimmed = (value: unknown) => (value as string).trim();

const ROWS: Row[] = [
  { action: 'edit-track-name', entity: 'track', field: 'variantTrackNames', key: 'name', audioOnly: false, label: 'Edit variant track name: ', operationId: 'human-variant-track-name',
    value: '  Renamed <b>proposal</b> &🙂  ', ...name, changes: value => ({ name: value }), stored: entity => entity.name, normalize: trimmed },
  { action: 'edit-clip-name', entity: 'clip', field: 'variantClipNames', key: 'name', audioOnly: false, label: 'Edit variant clip name: ', operationId: 'human-variant-clip-name',
    value: '  Renamed <b>proposal</b> &🙂  ', ...name, changes: value => ({ name: value }), stored: entity => entity.name, normalize: trimmed },
  { action: 'edit-track-color', entity: 'track', field: 'variantTrackColors', key: 'color', audioOnly: false, label: 'Edit variant track color: ', operationId: 'human-variant-track-color',
    value: '#89abcd', ...color, changes: value => ({ color: value }), stored: entity => entity.color },
  { action: 'edit-clip-color', entity: 'clip', field: 'variantClipColors', key: 'color', audioOnly: false, label: 'Edit variant clip color: ', operationId: 'human-variant-clip-color',
    value: '#89abcd', ...color, changes: value => ({ color: value }), stored: entity => entity.color },
  { action: 'edit-clip-gain', entity: 'clip', field: 'variantClipGains', key: 'gainDb', audioOnly: false, label: 'Edit variant clip gain: ', operationId: 'human-variant-clip-gain',
    value: -6.250000000000001, ...decimal(-120, 24, 12.123456789012344), changes: value => ({ gainDb: value }), stored: entity => entity.gainDb },
  { action: 'edit-clip-mute', entity: 'clip', field: 'variantClipMutes', key: 'muted', audioOnly: false, label: 'Edit variant clip mute: ', operationId: 'human-variant-clip-mute',
    value: true, ...flag, changes: value => ({ muted: value }), stored: entity => entity.muted },
  { action: 'edit-clip-start', entity: 'clip', field: 'variantClipStarts', key: 'startTick', audioOnly: false, label: 'Edit variant clip start: ', operationId: 'human-variant-clip-start',
    value: 9601, ...whole(false), changes: value => ({ startTick: value }), stored: entity => entity.startTick },
  { action: 'edit-clip-duration', entity: 'clip', field: 'variantClipDurations', key: 'durationTicks', audioOnly: false, label: 'Edit variant clip duration: ', operationId: 'human-variant-clip-duration',
    value: 1920, ...whole(true), changes: value => ({ durationTicks: value }), stored: entity => entity.durationTicks },
  { action: 'edit-clip-loop', entity: 'clip', field: 'variantClipLoops', key: 'loopEnabled', audioOnly: false, label: 'Edit variant clip loop: ', operationId: 'human-variant-clip-loop',
    value: true, ...flag, changes: value => ({ loopEnabled: value }), stored: entity => entity.loopEnabled },
  { action: 'edit-clip-reverse', entity: 'clip', field: 'variantClipReverses', key: 'reverse', audioOnly: true, label: 'Edit variant audio clip reverse: ', operationId: 'human-variant-clip-reverse',
    value: false, ...flag, changes: value => ({ reverse: value }), stored: entity => entity.reverse },
  { action: 'edit-clip-transpose', entity: 'clip', field: 'variantClipTransposes', key: 'transposeSemitones', audioOnly: true, label: 'Edit variant audio clip transpose: ', operationId: 'human-variant-clip-transpose',
    value: 7.5, ...decimal(-48, 48, 12.123456789012344), changes: value => ({ transposeSemitones: value }), stored: entity => entity.transposeSemitones },
  { action: 'edit-clip-stretch-mode', entity: 'clip', field: 'variantClipStretchModes', key: 'stretchMode', audioOnly: true, label: 'Edit variant audio clip stretch mode: ', operationId: 'human-variant-clip-stretch-mode',
    value: 'stretch', ...choice('repitch', 'stretch'), changes: value => ({ stretchMode: value }), stored: entity => entity.stretchMode },
  { action: 'edit-clip-source-start', entity: 'clip', field: 'variantClipSourceStarts', key: 'sourceStartSample', audioOnly: true, label: 'Edit variant audio clip source start sample: ', operationId: 'human-variant-clip-source-start',
    value: 2048, ...whole(false), changes: value => ({ sourceStartSample: value }), stored: entity => entity.sourceStartSample },
  { action: 'edit-clip-source-duration', entity: 'clip', field: 'variantClipSourceDurations', key: 'sourceDurationSamples', audioOnly: true, label: 'Edit variant audio clip source duration samples: ', operationId: 'human-variant-clip-source-duration',
    value: 2048, ...whole(true), changes: value => ({ sourceDurationSamples: value }), stored: entity => entity.sourceDurationSamples },
  { action: 'edit-clip-loop-length', entity: 'clip', field: 'variantClipLoopLengths', key: 'loopLengthTicks', audioOnly: false, label: 'Edit variant clip loop length: ', operationId: 'human-variant-clip-loop-length',
    value: 480, ...whole(true), changes: value => ({ loopLengthTicks: value }), stored: entity => entity.loopLengthTicks, optional: true },
  { action: 'edit-clip-fade-in', entity: 'clip', field: 'variantClipFadeIns', key: 'fadeInDurationTicks', audioOnly: false, label: 'Edit variant clip fade-in duration: ', operationId: 'human-variant-clip-fade-in',
    value: 96, ...whole(false), changes: (value, before) => ({ fadeIn: { ...before.fadeIn, durationTicks: value } }), stored: entity => entity.fadeIn.durationTicks },
  { action: 'edit-clip-fade-out', entity: 'clip', field: 'variantClipFadeOuts', key: 'fadeOutDurationTicks', audioOnly: false, label: 'Edit variant clip fade-out duration: ', operationId: 'human-variant-clip-fade-out',
    value: 64, ...whole(false), changes: (value, before) => ({ fadeOut: { ...before.fadeOut, durationTicks: value } }), stored: entity => entity.fadeOut.durationTicks },
  { action: 'edit-clip-fade-out-curve', entity: 'clip', field: 'variantClipFadeOutCurves', key: 'fadeOutCurve', audioOnly: false, label: 'Edit variant clip fade-out curve: ', operationId: 'human-variant-clip-fade-out-curve',
    value: 'linear', ...choice('linear', 'equal-power', 's-curve'), changes: (value, before) => ({ fadeOut: { ...before.fadeOut, curve: value } }), stored: entity => entity.fadeOut.curve },
  { action: 'edit-clip-fade-in-curve', entity: 'clip', field: 'variantClipFadeInCurves', key: 'fadeInCurve', audioOnly: false, label: 'Edit variant clip fade-in curve: ', operationId: 'human-variant-clip-fade-in-curve',
    value: 'linear', ...choice('linear', 'equal-power', 's-curve'), changes: (value, before) => ({ fadeIn: { ...before.fadeIn, curve: value } }), stored: entity => entity.fadeIn.curve },
  { action: 'edit-track-gain', entity: 'track', field: 'variantTrackGains', key: 'gainDb', audioOnly: false, label: 'Edit variant track gain: ', operationId: 'human-variant-track-gain',
    value: -6.250000000000001, ...decimal(-120, 24, 12.123456789012344), changes: value => ({ gainDb: value }), stored: entity => entity.gainDb },
  { action: 'edit-track-pan', entity: 'track', field: 'variantTrackPans', key: 'pan', audioOnly: false, label: 'Edit variant track pan: ', operationId: 'human-variant-track-pan',
    value: 0.375, ...decimal(-1, 1, 0.375), changes: value => ({ pan: value }), stored: entity => entity.pan },
  { action: 'edit-track-mute', entity: 'track', field: 'variantTrackMutes', key: 'mute', audioOnly: false, label: 'Edit variant track mute: ', operationId: 'human-variant-track-mute',
    value: true, ...flag, changes: value => ({ mute: value }), stored: entity => entity.mute },
  { action: 'edit-track-solo', entity: 'track', field: 'variantTrackSolos', key: 'solo', audioOnly: false, label: 'Edit variant track solo: ', operationId: 'human-variant-track-solo',
    value: true, ...flag, changes: value => ({ solo: value }), stored: entity => entity.solo },
];

const rowOf = (action: string) => ROWS.find(row => row.action === action)!;
const collection = (entity: Entity) => entity === 'clip' ? 'clips' as const : 'tracks' as const;
const idKey = (entity: Entity) => entity === 'clip' ? 'clipId' : 'trackId';
const expectedKey = (entity: Entity) => entity === 'clip' ? 'expectedClip' : 'expectedTrack';
const rowKeys = (row: Row) => [...new Set([idKey(row.entity), 'createdAt', 'revision', 'name', row.key, ...(row.entity === 'clip' ? ['kind', 'trackId'] : [])])];
const TRACK_KINDS = ['audio', 'instrument', 'midi', 'folder', 'aux', 'master'] as const;
/** Keys no proposal may carry: authority, structure, the other entity's frame and every property's own key. */
const EXTRA_KEYS = [...new Set([...ROWS.map(row => row.key), 'actor', 'operations', 'changes', 'id', 'clipId', 'trackId', 'kind', 'fadeIn', 'fadeOut', 'curve', 'assetId', 'warpMarkers', 'routing', 'parentId', 'compPlaybackEnabled', 'expectedTrack', 'expectedClip', 'expectedSection', 'expectedMarker'])];
const targetsOf = (row: Row): string[] => row.entity === 'track' ? ['instrument'] : row.audioOnly ? ['audio'] : ['midi', 'audio'];
const original = 'Main project name stays.', originalName = ' Original <img src=x> &🙂 \n', originalGain = -12.123456789012344;

describe('variant track and clip property proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  let ids: Record<string, string>;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-06T06:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_LIST_PROPERTY_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-list-property-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) }; projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = original; project.lyrics = 'Main lyrics remain.\n';
    const master = createTrack('master', 'Master stays', '#123456'), instrument = createTrack('instrument', 'Instrument stays', ''), audioTrack = createTrack('audio', 'Audio stays', 'Gain &🙂');
    const midiTrack = createTrack('midi', 'MIDI stays', ''), folder = createTrack('folder', 'Folder stays', ''), aux = createTrack('aux', 'Aux stays', '');
    for (const track of [instrument, audioTrack, midiTrack, aux]) track.routing.outputTrackId = master.id;
    const midiId = createId('clip'), audioId = createId('clip'), assetId = createId('asset');
    ids = { midi: midiId, audio: audioId, master: master.id, instrument: instrument.id, audioTrack: audioTrack.id, 'track:audio': audioTrack.id, 'track:instrument': instrument.id, 'track:midi': midiTrack.id, 'track:folder': folder.id, 'track:aux': aux.id, 'track:master': master.id };
    const base = (id: string, trackId: string) => ({ ...entity(id), trackId, name: originalName, color: ' Original <img> &🙂 \n', startTick: 123, durationTicks: 2880, muted: false, gainDb: originalGain, fadeIn: { durationTicks: 41, curve: 's-curve' as const }, fadeOut: { durationTicks: 37, curve: 'equal-power' as const }, loopEnabled: false, loopLengthTicks: 1920 });
    const note = { ...entity(createId('note')), startTick: 17, durationTicks: 831, pitch: 63, velocity: 0.1234567890123456, releaseVelocity: 0, channel: 13, probability: 0.91 }, control = { ...entity(createId('cc')), tick: 3, controller: 64, value: 0.875, channel: 13 }, bend = { ...entity(createId('bend')), tick: 7, value: -0.1234567890123456, channel: 13 };
    const midi: Clip = { ...base(midiId, instrument.id), kind: 'midi', notes: { [note.id]: note }, noteOrder: [note.id], controls: { [control.id]: control }, controlOrder: [control.id], pitchBends: { [bend.id]: bend }, pitchBendOrder: [bend.id] };
    const warp = { ...entity(createId('warp')), sourceSample: 11, projectTick: 19 };
    const wave: Clip = { ...base(audioId, audioTrack.id), kind: 'audio', assetId, sourceStartSample: 123, sourceDurationSamples: 4567, transposeSemitones: -0.125, stretchMode: 'repitch', reverse: true, warpMarkers: [warp] };
    instrument.clipIds = [midiId]; audioTrack.clipIds = [audioId];
    project.tracks = Object.fromEntries([master, instrument, audioTrack, midiTrack, folder, aux].map(track => [track.id, track])); project.trackOrder = [instrument.id, master.id, audioTrack.id, midiTrack.id, folder.id, aux.id]; project.clips = Object.fromEntries([wave, midi].map(clip => [clip.id, clip]));
    sourceFile = join(root, 'recorded-source.bin'); const source = Buffer.from('Recorded source bytes remain exact.'); await writeFile(sourceFile, source);
    project.assets[assetId] = { ...entity(assetId), kind: 'audio', name: 'Recorded audio', mimeType: 'audio/wav', sha256: createHash('sha256').update(source).digest('hex'), byteLength: source.length, storage: 'linked', externalPath: sourceFile, sampleRate: 48000, channels: 2, durationSamples: 8192, source: 'import' };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try { expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); }
    finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  const branchOf = async (variantId: string) => (await projects.getBranch(variantId))! as unknown as Any;
  const transaction = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Variant property source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  const update = (kind: Entity, id: string, changes: Any, expectedRevision?: number) => (kind === 'clip' ? { kind: 'clip.update', clipId: id, changes, expectedRevision } : { kind: 'track.update', trackId: id, changes, expectedRevision }) as ProjectOperation;
  function frame(variantId: string) { const project = main(), variant = project.variants[variantId]; return { expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: variant.status as 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  /** Branches the project; by default the branch first changes the target's color so the variant differs from Main. */
  async function prepared(kind: Entity, target: string, change = true) {
    targetId = target; peerId = kind === 'clip' ? (target === ids.midi ? ids.audio : ids.midi) : (target === ids.audioTrack ? ids.instrument : ids.audioTrack);
    const result = await projects.createBranch(projectId, 'Property proposal', HUMAN_ACTOR);
    if (change) expect(await projects.applyBranch(result.variantId, transaction([update(kind, target, { color: 'Branch tint' })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    return result.variantId;
  }
  async function compare(variantId: string): Promise<Any> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(variantId) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison as Any; }
  async function request(row: Row, variantId: string, value: unknown): Promise<Any> {
    const target = (await branchOf(variantId))[collection(row.entity)][targetId];
    const packet: Any = { action: row.action, ...frame(variantId), expectedComparison: (await compare(variantId)).comparisonCapture, [expectedKey(row.entity)]: { [idKey(row.entity)]: targetId, createdAt: target.createdAt, revision: target.revision } };
    if (value !== MISSING) packet[row.key] = value;
    return packet;
  }
  async function local(variantId: string) { const comparison = await compare(variantId), project = main(), variant = project.variants[variantId]; return { project, variant, review: { observedProject: project, expectedProject: frame(variantId).expectedProject, expectedVariant: frame(variantId).expectedVariant as VariantReview['expectedVariant'], comparison } as VariantReview }; }
  function observedRow(row: Row, branch: Any, id: string): Any {
    const record = branch[collection(row.entity)][id], value = row.key === 'name' ? {} : { [row.key]: row.stored(record) };
    return row.entity === 'clip' ? { clipId: id, createdAt: record.createdAt, revision: record.revision, name: record.name, ...value, kind: record.kind, trackId: record.trackId } : { trackId: id, createdAt: record.createdAt, revision: record.revision, name: record.name, ...value };
  }
  const observedRows = (row: Row, branch: Any) => Object.keys(branch[collection(row.entity)]).filter(id => !row.audioOnly || branch.clips[id].kind === 'audio').map(id => observedRow(row, branch, id));
  /** Every musical record stays equal, except the listed fields and the revision stamps of one edited record. */
  function music(before: AIMuseProject, after: AIMuseProject, except?: { collection: 'clips' | 'tracks'; id: string; fields: string[] }) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) {
      if (except && key === except.collection) {
        const a: Any = { ...after[key] }, b: Any = { ...before[key] }; delete a[except.id]; delete b[except.id]; expect(a).toEqual(b);
        const was: Any = { ...b[except.id] ?? (before[key] as Any)[except.id] }, now: Any = { ...(after[key] as Any)[except.id] };
        for (const field of [...except.fields, 'revision', 'updatedAt', 'updatedBy']) { delete was[field]; delete now[field]; }
        expect(now).toEqual(was);
      } else expect(after[key]).toEqual(before[key]);
    }
  }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await branchOf(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(before); expect(await branchOf(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  const stored = (row: Row, value: unknown) => row.normalize ? row.normalize(value) : value;
  const each = (rows: Row[]) => rows.map(row => [row.action] as const);

  describe('each property', () => {
    it.each(ROWS.flatMap(row => targetsOf(row).map(target => [row.action, target] as const)))('%s commits one strict HUMAN update of the %s target preserving every other record, Main and source bytes', async (action, target) => {
      const row = rowOf(action), id = await prepared(row.entity, ids[target]), before = structuredClone(main()), branch = await branchOf(id), bytes = await snapshotBytes(), value = await request(row, id, row.value);
      const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const saved = await branchOf(id), was = branch[collection(row.entity)][targetId], now = saved[collection(row.entity)][targetId], expected = stored(row, row.value);
      expect(row.stored(now)).toBe(expected); expect(now.revision).toBe(was.revision + 1); expect(now.updatedBy).toBe(HUMAN_ACTOR.id);
      music(branch as AIMuseProject, saved as AIMuseProject, { collection: collection(row.entity), id: targetId, fields: Object.keys(row.changes(expected, was)) }); music(before, main());
      expect(main().variants[id].name).toBe(before.variants[id].name); expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
      expect(spy).toHaveBeenCalledTimes(1); const [, tx, actor, observation] = spy.mock.calls[0];
      expect(tx.actor).toEqual(HUMAN_ACTOR); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.label).toBe(row.label + main().variants[id].name); expect(tx.clientOperationId).toMatch(new RegExp('^' + row.operationId + '_[0-9a-f-]{36}$'));
      expect(tx.operations).toEqual([{ ...update(row.entity, targetId, row.changes(expected, was)), expectedRevision: was.revision }]);
      expect(observation).toMatchObject({ action: row.action, [expectedKey(row.entity)]: value[expectedKey(row.entity)], expectedComparison: value.expectedComparison });
      for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    });
    it.each(each(ROWS))('%s accepts every supported value exactly, each on its own branch over a different stored value', async action => {
      const row = rowOf(action);
      for (const [mode, value] of Object.entries(row.valid)) {
        // Start from a different stored value, so equal-looking values such as 0 and -0 are real changes.
        const id = await prepared(row.entity, ids[targetsOf(row)[0]]), current = (await branchOf(id))[collection(row.entity)][targetId];
        expect(await projects.applyBranch(id, transaction([update(row.entity, targetId, row.changes(stored(row, row.value), current))]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
        expect(await projects.manageHumanVariants(await request(row, id, value)), mode).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
        expect(row.stored((await branchOf(id))[collection(row.entity)][targetId]), mode).toBe(stored(row, value));
      }
    });
    it.each(each(ROWS))('%s refuses every unsupported value before any write', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]);
      for (const [mode, value] of Object.entries(row.invalid)) {
        const packet = await request(row, id, value);
        expect(HumanVariantRequestSchema.safeParse(packet).success, mode).toBe(false);
        await refuse(packet, id);
      }
    });
    it.each(each(ROWS))('%s refuses a changed comparison and a changed target, each with a Compare message', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), stale = await request(row, id, row.value), changed = structuredClone(stale);
      stale.expectedComparison.projectRevision += 1; changed[expectedKey(row.entity)].revision += 1;
      expect(await refuse(stale, id)).toMatch(/Compare/); expect(await refuse(changed, id)).toMatch(/Compare/);
    });
    it.each(each(ROWS))('%s observes every eligible own-map row with exactly its fields, detached from the branch', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]], false), before = structuredClone(main()), branch = await branchOf(id), count = writes.mock.calls.length, rows = (await compare(id))[row.field];
      expect(rows).toEqual(observedRows(row, branch)); expect(Object.keys(rows[0]).sort()).toEqual(rowKeys(row).sort());
      rows[0][row.key] = row.wrongType; rows.reverse();
      expect(await branchOf(id)).toEqual(branch); expect(main()).toEqual(before); expect(writes.mock.calls).toHaveLength(count);
    });
    it.each(each(ROWS))('%s captures a compared row and produces the reviewed strict packet for every supported value', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId) as Any, saved = structuredClone(capture), before = structuredClone(main());
      expect(capture[row.entity]).toEqual(observedRow(row, await branchOf(id), targetId));
      for (const value of [row.value, ...Object.values(row.valid)]) {
        const packet = draft.request(capture as never, h.project, h.variant, value as never);
        expect(packet).toEqual(HumanVariantRequestSchema.parse(await request(row, id, value)));
      }
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
    it.each(ROWS.flatMap(row => rowKeys(row).map(field => [row.action, field] as const)))('%s refuses a forged original %s instead of retargeting the proposal', async (action, field) => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId) as Any, record: Any = { ...capture[row.entity] };
      record[field] = field === idKey(row.entity) ? peerId : field === 'createdAt' ? '2000-01-01T00:00:00.000Z' : field === 'revision' ? record.revision + 1 : field === 'name' ? 'Forged original' : field === 'kind' ? (record.kind === 'audio' ? 'midi' : 'audio') : field === 'trackId' ? ids['track:aux'] : row.value;
      const before = structuredClone(main());
      expect(() => draft.request({ ...capture, [row.entity]: record } as never, h.project, h.variant, row.value as never)).toThrow(/Compare/i); expect(main()).toEqual(before);
    });
    it.each(each(ROWS))('%s refuses a malformed compared row without falling back to Main', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), h = await local(id), draft = listPropertyDraft(row.action);
      const corruptions: Record<string, (record: Any) => void> = { ...(row.optional ? {} : { missing: (record: Any) => { delete record[row.key]; } }), 'wrong-type': record => { record[row.key] = row.wrongType; }, null: record => { record[row.key] = null; }, ...(row.audioOnly ? { 'kind-midi': (record: Any) => { record.kind = 'midi'; } } : {}) };
      for (const [mode, corrupt] of Object.entries(corruptions)) {
        const comparison = structuredClone(h.review.comparison) as Any; corrupt(comparison[row.field].find((candidate: Any) => candidate[idKey(row.entity)] === targetId));
        expect(() => draft.capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId), mode).toThrow();
      }
    });
    it.each(each(ROWS.filter(row => row.audioOnly)))('%s refuses a MIDI clip before any write', async action => {
      const row = rowOf(action), id = await prepared('clip', ids.midi);
      await refuse(await request(row, id, row.value), id);
    });
    it.each(ROWS.filter(row => row.entity === 'track').flatMap(row => TRACK_KINDS.map(kind => [row.action, kind] as const)))('%s edits an existing %s track without changing its kind, settings, routing or structure', async (action, kind) => {
      const row = rowOf(action), id = await prepared('track', ids['track:' + kind]), branch = await branchOf(id);
      expect(await projects.manageHumanVariants(await request(row, id, row.value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const saved = await branchOf(id); expect(row.stored(saved.tracks[targetId])).toBe(stored(row, row.value));
      music(branch as AIMuseProject, saved as AIMuseProject, { collection: 'tracks', id: targetId, fields: [row.key] });
    });
    it.each(each(ROWS.filter(row => row.entity === 'track')))('%s lists and edits a track nested in a folder', async action => {
      const row = rowOf(action), project = structuredClone(main()), nested = project.tracks[ids.instrument], folder = project.tracks[ids['track:folder']];
      nested.parentId = folder.id; folder.childTrackIds = [nested.id]; project.trackOrder = project.trackOrder.filter(id => id !== nested.id); state.projects.set(projectId, project);
      const id = await prepared('track', ids.instrument), branch = await branchOf(id);
      expect((await compare(id))[row.field].map((candidate: Any) => candidate.trackId)).toContain(ids.instrument);
      expect(await projects.manageHumanVariants(await request(row, id, row.value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const saved = await branchOf(id); expect(row.stored(saved.tracks[targetId])).toBe(stored(row, row.value)); expect(saved.tracks[targetId].parentId).toBe(folder.id); expect(saved.trackOrder).toEqual(branch.trackOrder);
      music(branch as AIMuseProject, saved as AIMuseProject, { collection: 'tracks', id: targetId, fields: [row.key] });
    });
    it.each(each(ROWS))('%s refuses every caller-owned extra key, the other properties\' keys included, before any write', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), packet = await request(row, id, row.value);
      for (const field of EXTRA_KEYS.filter(field => field !== row.key && field !== expectedKey(row.entity))) {
        const value = { ...packet, [field]: field === 'actor' ? HUMAN_ACTOR : field === 'operations' ? [] : 'Caller-owned' };
        expect(HumanVariantRequestSchema.safeParse(value).success, field).toBe(false); await refuse(value, id);
      }
    });
    it.each(each(ROWS))('%s requires its captured frame', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), packet = await request(row, id, row.value);
      delete packet[expectedKey(row.entity)];
      expect(HumanVariantRequestSchema.safeParse(packet).success).toBe(false); await refuse(packet, id);
    });
    it.each(each(ROWS))('%s refuses a compared row with a value its own row schema refuses, without falling back to Main', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), h = await local(id), draft = listPropertyDraft(row.action);
      // A recorded name may be blank, as a literal whitespace original; only a proposal must have text.
      const recordedOnly = row.key === 'name' ? ['blank', 'whitespace'] : [];
      const corrupted = (value: unknown) => { const comparison = structuredClone(h.review.comparison) as Any; comparison[row.field].find((candidate: Any) => candidate[idKey(row.entity)] === targetId)[row.key] = value; return { ...h.review, comparison } as VariantReview; };
      for (const [mode, value] of Object.entries(row.invalid).filter(([mode, value]) => value !== MISSING && !recordedOnly.includes(mode))) expect(() => draft.capture(corrupted(value), h.project, h.variant, targetId), mode).toThrow();
      for (const mode of recordedOnly) expect((draft.capture(corrupted(row.invalid[mode]), h.project, h.variant, targetId) as Any)[row.entity].name, mode).toBe(row.invalid[mode]);
    });
    it.each(each(ROWS))('%s: the model refuses every unsupported value, keeping its capture and Main', async action => {
      const row = rowOf(action), id = await prepared(row.entity, ids[targetsOf(row)[0]]), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId), saved = structuredClone(capture), before = structuredClone(main());
      for (const [mode, value] of Object.entries(row.invalid)) expect(() => draft.request(capture as never, h.project, h.variant, (value === MISSING ? undefined : value) as never), mode).toThrow();
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
    it.each(each(ROWS.filter(row => row.audioOnly)))('%s never offers or captures a MIDI clip', async action => {
      const row = rowOf(action), id = await prepared('clip', ids.audio), h = await local(id);
      expect((h.review.comparison as Any)[row.field].some((candidate: Any) => candidate.clipId === ids.midi)).toBe(false);
      expect(() => listPropertyDraft(row.action).capture(h.review, h.project, h.variant, ids.midi)).toThrow();
    });
    it.each(['edit-clip-fade-in', 'edit-clip-fade-in-curve', 'edit-clip-fade-out', 'edit-clip-fade-out-curve'].flatMap(action => (['midi', 'audio'] as const).map(kind => [action, kind] as const)))('%s on the %s clip refuses an old proposal after a canonical edit of its companion fade field, then keeps that edit', async (action, kind) => {
      const row = rowOf(action), fade = action.includes('fade-in') ? 'fadeIn' : 'fadeOut', companion = action.endsWith('-curve') ? { durationTicks: 333 } : { curve: 'linear' };
      const id = await prepared('clip', ids[kind]), old = await request(row, id, row.value), branch = await branchOf(id), original = branch.clips[targetId][fade];
      expect(await projects.applyBranch(id, transaction([update('clip', targetId, { [fade]: { ...original, ...companion } }, branch.clips[targetId].revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      await refuse(old, id);
      expect(await projects.manageHumanVariants(await request(row, id, row.value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).clips[targetId][fade]).toEqual({ ...original, ...companion, [action.endsWith('-curve') ? 'curve' : 'durationTicks']: row.value });
    });
    it.each(['midi', 'audio'] as const)('captures an unset loop length on the %s clip and sets it without enabling looping or changing companion fields', async kind => {
      const row = rowOf('edit-clip-loop-length'); delete (state.projects.get(projectId)!.clips[ids[kind]] as Any).loopLengthTicks;
      const id = await prepared('clip', ids[kind]), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId) as Any, branch = await branchOf(id);
      expect(capture.clip).not.toHaveProperty('loopLengthTicks');
      expect(await projects.manageHumanVariants(draft.request(capture as never, h.project, h.variant, 480 as never))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const saved = await branchOf(id); expect(saved.clips[targetId].loopLengthTicks).toBe(480); expect(saved.clips[targetId].loopEnabled).toBe(false);
      music(branch as AIMuseProject, saved as AIMuseProject, { collection: 'clips', id: targetId, fields: ['loopLengthTicks'] });
    });
  });

  describe.each([['clip', 'edit-clip-gain', 'midi'], ['track', 'edit-track-gain', 'instrument']] as const)('shared %s steps', (kind, action, target) => {
    const row = () => rowOf(action), start = (change = true) => prepared(kind, ids[target], change), draft = () => listPropertyDraft(action);
    const own = kind === 'clip' ? 'clips' as const : 'tracks' as const, other = kind === 'clip' ? 'expectedTrack' : 'expectedClip';
    it('rejects caller-owned extras without authority or companion edits', async () => {
      const id = await start();
      const keys = ['name', 'actor', 'operations', 'changes', 'expectedGain', 'expectedGainDb', 'expectedColor', 'expectedMute', other, 'id', 'clipId', 'trackId', 'kind', 'startTick', 'endTick', 'notes', 'color', 'context', 'expectedSection', 'expectedMarker', 'confirmation', 'index', 'pan', 'mute', 'solo', 'armed', 'frozen', 'collapsed', 'compPlaybackEnabled', 'routing', 'parentId', 'clipIds', 'deviceIds', 'automationLaneIds', 'childTrackIds', 'energy', 'prompt'];
      const extras = Object.fromEntries(keys.map(field => [field, field === 'actor' ? HUMAN_ACTOR : field === 'operations' ? [] : 'Caller-owned']));
      await refuse(withRejectedAuthority(await request(row(), id, row().value), extras), id);
    });
    it.each(['id-empty', 'id-length', 'created-invalid', 'revision-negative', 'revision-unsafe', 'frame-extra'] as const)('rejects malformed expected frame %s', async mode => {
      const id = await start(), value = await request(row(), id, row().value), expected = value[expectedKey(kind)];
      if (mode === 'id-empty') expected[idKey(kind)] = ''; if (mode === 'id-length') expected[idKey(kind)] = 'x'.repeat(241); if (mode === 'created-invalid') expected.createdAt = 'Not a date';
      if (mode === 'revision-negative') expected.revision = -1; if (mode === 'revision-unsafe') expected.revision = Number.MAX_SAFE_INTEGER + 1; if (mode === 'frame-extra') expected.kind = 'audio';
      expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id);
    });
    it.each(['target-id', 'target-created', 'target-revision', 'project-created', 'project-revision', 'variant-created', 'variant-revision', 'variant-status', 'base-checkpoint', 'snapshot', 'branch-revision', 'capture-hash', 'capture-project', 'capture-variant'] as const)('refuses stale or substituted %s observation before writing', async field => {
      const id = await start(), value = await request(row(), id, row().value), expected = value[expectedKey(kind)];
      if (field === 'target-id') expected[idKey(kind)] = 'Missing target'; if (field === 'target-created') expected.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'target-revision') expected.revision += 1;
      if (field === 'project-created') value.expectedProject.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'project-revision') value.expectedProject.revision += 1;
      if (field === 'variant-created') value.expectedVariant.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'variant-revision') value.expectedVariant.revision += 1; if (field === 'variant-status') value.expectedVariant.status = 'merged';
      if (field === 'base-checkpoint') value.expectedVariant.baseCheckpointId = 'Other base'; if (field === 'snapshot') value.expectedVariant.snapshotAssetId = 'Other snapshot'; if (field === 'branch-revision') value.expectedVariant.projectRevision += 1;
      if (field === 'capture-hash') value.expectedComparison.stateSha256 = '0'.repeat(64); if (field === 'capture-project') value.expectedComparison.projectId = 'Other project'; if (field === 'capture-variant') value.expectedComparison.variantId = 'Other variant';
      await refuse(value, id);
    });
    it('requires a fresh comparison after a canonical branch edit without rebasing the old proposal', async () => {
      const id = await start(), value = await request(row(), id, row().value), branch = await branchOf(id), flag = kind === 'clip' ? { muted: true } : { mute: true };
      expect(await projects.applyBranch(id, transaction([update(kind, targetId, flag, branch[own][targetId].revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      await refuse(value, id);
      expect(await projects.manageHumanVariants(await request(row(), id, row().value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id))[own][targetId]).toMatchObject(flag);
    });
    it('retires an old reviewed request after the first save without automatic replay', async () => {
      const id = await start(), value = await request(row(), id, row().value);
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); await refuse(value, id);
    });
    it('keeps a metadata label rename separate from the property and the project name', async () => {
      const id = await start(), before = structuredClone(main());
      expect(await projects.manageHumanVariants(await request(row(), id, row().value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect(await projects.manageHumanVariants({ action: 'rename', ...frame(id), name: 'Metadata proposal label' })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect(main().variants[id].name).toBe('Metadata proposal label'); expect((await branchOf(id))[own][targetId].gainDb).toBe(row().value); music(before, main());
    });
    it('retains legacy public canonical updates and read-only comparison', async () => {
      const id = await start(false), before = structuredClone(main()), branch = await branchOf(id);
      expect(await projects.applyBranch(id, transaction([update(kind, targetId, { gainDb: -1.25 }, branch[own][targetId].revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      expect((await branchOf(id))[own][targetId].gainDb).toBe(-1.25); expect((await compare(id))[row().field].find((candidate: Any) => candidate[idKey(kind)] === targetId).gainDb).toBe(-1.25); music(before, main());
    });
    it('observes Main-only changes without marking the variant target changed', async () => {
      const id = await start(false), branch = await branchOf(id);
      expect(await projects.apply(transaction([update(kind, targetId, { name: 'Main-only title' })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      const fresh = await compare(id); expect(fresh.changes[own].changed).toBe(0); expect(fresh[row().field].find((candidate: Any) => candidate[idKey(kind)] === targetId)).toEqual(observedRow(row(), branch, targetId));
    });
    it('detaches the complete capture, its originals and all options', async () => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, list = capture.review.comparison[row().field];
      expect(capture.projectName).toBe(original); expect(capture.variantName).toBe(h.variant.name); expect(capture.review.observedProject).toBe(h.project);
      expect(capture.review.expectedProject).not.toBe(h.review.expectedProject); expect(capture.review.expectedVariant).not.toBe(h.review.expectedVariant); expect(capture.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);
      expect(list).toEqual((h.review.comparison as Any)[row().field]); expect(list).not.toBe((h.review.comparison as Any)[row().field]); expect(list.find((candidate: Any) => candidate[idKey(kind)] === targetId)).not.toBe(capture[kind]);
    });
    it('produces a strict detached packet without changing the capture or Main', async () => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, saved = structuredClone(capture), before = structuredClone(main()), value = draft().request(capture as never, h.project, h.variant, row().value as never) as Any;
      expect(value).toEqual(await request(row(), id, row().value)); expect(value[expectedKey(kind)]).not.toBe(capture[expectedKey(kind)]); expect(value.expectedProject).not.toBe(capture.review.expectedProject); expect(value.expectedVariant).not.toBe(capture.review.expectedVariant);
      for (const field of ['kind', 'trackId', 'name', 'actor', 'operations', 'changes', 'startTick', 'color', 'notes']) expect(value).not.toHaveProperty(field);
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
    it('refuses a counts-only comparison without guessing from Main or changed-only detail rows', async () => {
      const id = await start(), h = await local(id), comparison = { ...h.review.comparison } as Any, before = structuredClone(main()); delete comparison[row().field];
      expect(() => draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId)).toThrow(); expect(main()).toEqual(before);
    });
    it.each(['not-array', 'name-empty', 'name-length', 'id-empty', 'creation-invalid', 'revision-negative', 'revision-unsafe', 'extra-key', ...(kind === 'clip' ? ['kind-missing', 'kind-unknown', 'track-empty', 'track-length'] : [])])('refuses a malformed compared row %s without Main fallback', async mode => {
      const id = await start(), h = await local(id), comparison = structuredClone(h.review.comparison) as Any, record = comparison[row().field][0];
      if (mode === 'not-array') comparison[row().field] = {}; if (mode === 'name-empty') record.name = ''; if (mode === 'name-length') record.name = '界'.repeat(201); if (mode === 'id-empty') record[idKey(kind)] = '';
      if (mode === 'creation-invalid') record.createdAt = 'Not a date'; if (mode === 'revision-negative') record.revision = -1; if (mode === 'revision-unsafe') record.revision = Number.MAX_SAFE_INTEGER + 1; if (mode === 'extra-key') record.color = '';
      if (mode === 'kind-missing') delete record.kind; if (mode === 'kind-unknown') record.kind = 'folder'; if (mode === 'track-empty') record.trackId = ''; if (mode === 'track-length') record.trackId = 'x'.repeat(241);
      expect(() => draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId)).toThrow();
    });
    it.each(['project-object', 'variant-revision', 'foreign-variant'] as const)('refuses a stale pure draft %s while keeping its capture', async field => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId), saved = structuredClone(capture);
      const project = field === 'project-object' ? structuredClone(h.project) : h.project, variant = field === 'variant-revision' ? { ...h.variant, revision: h.variant.revision + 1 } : field === 'foreign-variant' ? { ...h.variant, id: 'Other variant' } : h.variant;
      expect(() => draft().request(capture as never, project, variant, row().value as never)).toThrow(/Compare/i); expect(capture).toEqual(saved);
    });
    it.each(['missing-private', 'bad-hash', 'extra-private', 'bad-project-frame', 'bad-variant-frame'] as const)('refuses a malformed private capture %s in pure drafting', async mode => {
      const id = await start(), h = await local(id), review = structuredClone({ ...h.review, observedProject: undefined }) as Any; review.observedProject = h.project;
      if (mode === 'missing-private') delete review.comparison.comparisonCapture; if (mode === 'bad-hash') review.comparison.comparisonCapture.stateSha256 = 'not a hash'; if (mode === 'extra-private') review.comparison.comparisonCapture.extra = true;
      if (mode === 'bad-project-frame') review.expectedProject.revision = -1; if (mode === 'bad-variant-frame') review.expectedVariant.status = 'merged';
      expect(() => draft().capture(review as VariantReview, h.project, h.variant, targetId)).toThrow();
    });
    it.each(['id', 'createdAt', 'revision'] as const)('refuses a separately forged pinned target %s', async field => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, pinned = { ...capture[expectedKey(kind)] };
      if (field === 'id') pinned[idKey(kind)] = peerId; if (field === 'createdAt') pinned.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'revision') pinned.revision += 1;
      expect(() => draft().request({ ...capture, [expectedKey(kind)]: pinned } as never, h.project, h.variant, row().value as never)).toThrow(/Compare/i);
    });
    it.each(['name', 'gainDb', 'createdAt', 'revision'] as const)('refuses a forged compared row %s inside the capture while its copied original stays unchanged', async field => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, forged = structuredClone(capture), record = forged.review.comparison[row().field].find((candidate: Any) => candidate[idKey(kind)] === targetId);
      record[field] = field === 'name' ? 'Forged row' : field === 'gainDb' ? -88.125 : field === 'createdAt' ? '2000-01-01T00:00:00.000Z' : record.revision + 1; forged.review.observedProject = h.project;
      expect(() => draft().request(forged as never, h.project, h.variant, row().value as never)).toThrow(); expect(forged[kind]).toEqual(capture[kind]);
    });
    it('refuses an observation for another variant before choosing a target', async () => {
      const id = await start(), h = await local(id);
      expect(() => draft().capture({ ...h.review, comparison: { ...h.review.comparison, variantId: 'Other variant' } }, h.project, h.variant, targetId)).toThrow(/Compare/i);
    });
    it('refuses duplicate own-map identities rather than choosing a label match', async () => {
      const id = await start(), h = await local(id), comparison = structuredClone(h.review.comparison) as Any; comparison[row().field].push({ ...comparison[row().field][0] });
      expect(() => draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId)).toThrow();
    });
    it('refuses a complete empty list without falling back to Main', async () => {
      const id = await start(), h = await local(id);
      expect(() => draft().capture({ ...h.review, comparison: { ...h.review.comparison, [row().field]: [] } } as VariantReview, h.project, h.variant, targetId)).toThrow(); expect((h.project as Any)[own][targetId]).toBeDefined();
    });
    it('selects every one of 123 complete literal own-map options without a changed-only page limit', async () => {
      const id = await start(), h = await local(id), sample = (h.review.comparison as Any)[row().field][0];
      const list = Array.from({ length: 123 }, (_, index) => ({ ...sample, [idKey(kind)]: 'Target ' + index, name: index === 122 ? '界'.repeat(200) : originalName, gainDb: index === 122 ? 24 : originalGain, ...(kind === 'clip' ? { trackId: index === 122 ? 't'.repeat(240) : sample.trackId } : {}) }));
      const review = { ...h.review, comparison: { ...h.review.comparison, [row().field]: list } } as VariantReview;
      for (const option of list) expect((draft().capture(review, h.project, h.variant, option[idKey(kind)]) as Any)[kind]).toEqual(option);
    });
    it('accepts an observed identity named __proto__ without inherited-object targeting', async () => {
      const id = await start(), h = await local(id), before = structuredClone(main()), comparison = structuredClone(h.review.comparison) as Any, sample = comparison[row().field][0];
      comparison[row().field] = [{ ...sample, [idKey(kind)]: '__proto__' }];
      const capture = draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, '__proto__') as Any, value = draft().request(capture as never, h.project, h.variant, 18.875 as never) as Any;
      expect(capture[kind]).toEqual(comparison[row().field][0]); expect(value[expectedKey(kind)]).toEqual({ [idKey(kind)]: '__proto__', createdAt: sample.createdAt, revision: sample.revision }); expect(value.gainDb).toBe(18.875);
      expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(main()).toEqual(before);
    });
    it('rejects a queued reviewed proposal after an independent Main command commits', async () => {
      const id = await start(), value = await request(row(), id, row().value), branch = await branchOf(id);
      let entered!: () => void, release!: () => void; const active = new Promise<void>(resolve => { entered = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
      audio.prepareProject.mockImplementationOnce(async () => { entered(); await wait; });
      const first = projects.apply(transaction([update('track', ids.instrument, { name: 'Queued Main peer' })]), HUMAN_ACTOR); await active; const second = projects.manageHumanVariants(value); release();
      expect(await first).toMatchObject({ status: 'committed' }); expect(await second).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main().tracks[ids.instrument].name).toBe('Queued Main peer'); expect(await branchOf(id)).toEqual(branch);
    });
    it('rechecks a queued branch writer, keeping its change and Main without another snapshot', async () => {
      const id = await start(), value = await request(row(), id, row().value);
      let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; });
      audio.prepareProject.mockImplementationOnce(async () => { entered(); await gate; });
      const writer = projects.applyBranch(id, transaction([update(kind, targetId, { gainDb: -4.5 })]), HUMAN_ACTOR); await ready; const edit = projects.manageHumanVariants(value); release();
      expect((await writer).status).toBe('committed'); const bytes = await snapshotBytes(), count = writes.mock.calls.length;
      expect(await edit).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(writes.mock.calls).toHaveLength(count); expect(await snapshotBytes()).toEqual(bytes);
      expect((await branchOf(id))[own][targetId].gainDb).toBe(-4.5); expect((main() as Any)[own][targetId].gainDb).toBe(kind === 'clip' ? originalGain : 0);
    });
    it('rejects an actual late Main replacement after preparing a provisional value, without journaling or installing it', async () => {
      const id = await start(), value = await request(row(), id, -17.125), before = structuredClone(main()), branch = await branchOf(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
      audio.prepareProject.mockImplementationOnce(async () => { const peer = structuredClone(main()) as Any; peer[own][targetId].name = 'Actual late Main title'; state.projects.set(projectId, peer as AIMuseProject); });
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
      expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts + 1);
      expect(main().variants).toEqual(before.variants); expect((main() as Any)[own][targetId].name).toBe('Actual late Main title'); expect(await branchOf(id)).toEqual(branch);
      const provisional = JSON.parse(await readFile(writes.mock.calls[count][0], 'utf8')) as Any; expect(provisional[own][targetId].gainDb).toBe(-17.125);
      music(branch as AIMuseProject, provisional as AIMuseProject, { collection: own, id: targetId, fields: ['gainDb'] });
    });
    it('restores the exact proposal through Undo and Redo, keeping the Main label and every snapshot byte', async () => {
      const id = await start(), before = structuredClone(main()), branch = await branchOf(id), old = main().variants[id].snapshotAssetId;
      expect(await projects.manageHumanVariants(await request(row(), id, 0.875))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const next = main().variants[id].snapshotAssetId, edited = await branchOf(id), bytes = await snapshotBytes();
      expect((await projects.undo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await branchOf(id))[own]).toEqual(branch[own]); expect(main().variants[id].snapshotAssetId).toBe(old); music(before, main());
      expect((await projects.redo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await branchOf(id))[own]).toEqual(edited[own]); expect(main().variants[id].snapshotAssetId).toBe(next);
      expect(main().variants[id].name).toBe(before.variants[id].name); music(before, main()); expect(await snapshotBytes()).toEqual(bytes);
    });
    it('reloads the saved proposal from its snapshot after the branch cache is evicted', async () => {
      const id = await start();
      expect(await projects.manageHumanVariants(await request(row(), id, 0.25))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const next = main().variants[id].snapshotAssetId, expected = await branchOf(id); (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id);
      const reloaded = await branchOf(id); expect(reloaded[own]).toEqual(expected[own]); expect(reloaded[own][targetId].gainDb).toBe(0.25);
      const snapshot = JSON.parse(await readFile(projects.getAssetSource(projectId, next!)!, 'utf8')) as Any; expect(snapshot[own]).toEqual(reloaded[own]);
    });
  });
});
