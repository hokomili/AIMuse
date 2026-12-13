import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type Marker, type ProjectOperation, type ProjectTransaction, type SongSection } from '@aimuse/core';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import { listPropertyDraft, type ListPropertyAction } from '../../src/renderer/variant-list-property-drafts';
import type { VariantReview } from '../../src/renderer/variant-review';

// One suite for the 8 section and marker property edits that share the main-process handler in
// src/main/human-variant-frame-edits.ts and the dialog model in src/renderer/variant-list-property-drafts.ts.
// Each row is checked for its own value rules, operation, label, messages and model wiring. Every property of an
// entity reads the same compared list through the same capture and checks, so the list checks and the shared steps
// run once for sections and once for markers, on their start and end edits. It replaces 8 per-property files that
// repeated those checks.

const MISSING = Symbol('missing');
const MAX = Number.MAX_SAFE_INTEGER;
type Entity = 'section' | 'marker';
type Any = Record<string, any>;
type Mode = 'unset' | 'zero-empty' | 'one-full' | 'precise-literal';
interface Row {
  action: ListPropertyAction; entity: Entity;
  /** How the original handler's messages name the property. */
  noun: string;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** The request keys carrying the value; a value of several keys is an object holding them. */
  keys: readonly string[];
  /** A supported value that differs from the fixture. */
  value: unknown;
  valid: Record<string, unknown>; invalid: Record<string, unknown>;
  changes(value: any): Record<string, unknown>;
  stored(record: Any): unknown;
  normalize?(value: unknown): unknown;
}

const FULL_PROMPT = '<script> &🙂' + '界'.repeat(10_000 - '<script> &🙂'.length);
const name = { valid: { short: 'Short name', literal: ' \n\t🙂<img src=x> &\n ', limit: '界'.repeat(200) }, invalid: { empty: '', blank: ' \n\t', length: '界'.repeat(201), null: null, number: 12, missing: MISSING, object: { value: 'Name' } } };
const text = (limit: number, fill: string, object: string) => ({
  valid: { empty: '', space: ' ', whitespace: ' \n\t ', literal: ' \n\t🙂<img src=x> &\n ', limit: fill.repeat(limit) },
  invalid: { length: fill.repeat(limit + 1), null: null, number: 12, missing: MISSING, object: { value: object } },
});
const pairs = (first: string, second: string, entries: readonly (readonly [string, unknown, unknown])[]) => Object.fromEntries(entries.map(([mode, a, b]) => [mode, { [first]: a, [second]: b }]));
const trimmed = (value: unknown) => (value as string).trim();
const KINDS = ['marker', 'region', 'cue'] as const;
const STYLE_COLORS = { empty: '', hex: '#abcDEF', literal: 'Color <img src=x> &🙂', whitespace: ' \n🙂 & ', limit: 'c'.repeat(40), 'wide-limit': '界'.repeat(40) };

const ROWS: Row[] = [
  { action: 'edit-section-name', entity: 'section', noun: 'name', label: 'Edit variant section name: ', operationId: 'human-variant-section-name', keys: ['name'],
    value: '  Renamed <b>proposal</b> &🙂  ', ...name, changes: value => ({ name: value }), stored: record => record.name, normalize: trimmed },
  { action: 'edit-section-color', entity: 'section', noun: 'color', label: 'Edit variant section color: ', operationId: 'human-variant-section-color', keys: ['color'],
    value: '#89abcd', ...text(40, 'c', 'Color'), changes: value => ({ color: value }), stored: record => record.color },
  { action: 'edit-section-range', entity: 'section', noun: 'start and end', label: 'Edit variant section start and end: ', operationId: 'human-variant-section-range', keys: ['startTick', 'endTick'],
    value: { startTick: 4800, endTick: 7200 },
    valid: pairs('startTick', 'endTick', [['zero-one', 0, 1], ['zero-max', 0, MAX], ['top', MAX - 1, MAX], ['ordinary', 14400, 15360]]),
    invalid: pairs('startTick', 'endTick', [['negative-start', -1, 1], ['negative-end', 0, -1], ['empty', 0, 0], ['reversed', 2, 1], ['fraction-start', 0.5, 1], ['fraction-end', 0, 1.5], ['unsafe-both', MAX + 1, MAX + 2], ['unsafe-end', 0, MAX + 1],
      ['nan-start', NaN, 1], ['infinite-end', 0, Infinity], ['infinite-both', Infinity, Infinity], ['null-start', null, 1], ['null-end', 0, null], ['string-start', '0', 1], ['string-end', 0, '1'], ['missing-start', undefined, 1], ['missing-end', 0, undefined]]),
    changes: value => ({ startTick: value.startTick, endTick: value.endTick }), stored: record => ({ startTick: record.startTick, endTick: record.endTick }) },
  { action: 'edit-section-prompt', entity: 'section', noun: 'prompt', label: 'Edit variant section prompt: ', operationId: 'human-variant-section-prompt', keys: ['prompt'],
    value: 'Proposal prompt <b>&🙂</b>', ...text(10_000, 'p', 'Prompt'), changes: value => ({ prompt: value }), stored: record => record.prompt },
  { action: 'edit-section-energy', entity: 'section', noun: 'energy', label: 'Edit variant section energy: ', operationId: 'human-variant-section-energy', keys: ['energy'],
    value: 0.5, valid: { zero: 0, one: 1, precise: 0.1234567890123456, 'precise-high': 0.9876543210987654, subnormal: Number.MIN_VALUE },
    invalid: { 'negative-subnormal': -Number.MIN_VALUE, 'above-one': 1 + Number.EPSILON, nan: NaN, infinity: Infinity, 'negative-infinity': -Infinity, null: null, missing: MISSING, string: '0.5', empty: '', boolean: true, object: {}, array: [], negative: -1, two: 2 },
    changes: value => ({ energy: value }), stored: record => record.energy },
  { action: 'edit-marker-name', entity: 'marker', noun: 'name', label: 'Edit variant marker name: ', operationId: 'human-variant-marker-name', keys: ['name'],
    value: '  Renamed <b>proposal</b> &🙂  ', ...name, changes: value => ({ name: value }), stored: record => record.name, normalize: trimmed },
  { action: 'edit-marker-style', entity: 'marker', noun: 'type and color', label: 'Edit variant marker type and color: ', operationId: 'human-variant-marker-style', keys: ['kind', 'color'],
    value: { kind: 'cue', color: '#89abcd' }, valid: Object.fromEntries(KINDS.flatMap(kind => Object.entries(STYLE_COLORS).map(([mode, color]) => [kind + ':' + mode, { kind, color }]))),
    invalid: pairs('kind', 'color', [['unknown', 'Invalid', ''], ['leading-space', ' marker', ''], ['case', 'Marker', ''], ['null-kind', null, ''], ['missing-kind', undefined, ''], ['number-kind', 12, ''],
      ['color-length', 'cue', 'c'.repeat(41)], ['null-color', 'cue', null], ['missing-color', 'cue', undefined], ['number-color', 'cue', 12], ['object-color', 'cue', {}], ['array-color', 'cue', []]]),
    changes: value => ({ kind: value.kind, color: value.color }), stored: record => ({ kind: record.kind, color: record.color }) },
  { action: 'edit-marker-range', entity: 'marker', noun: 'start and end', label: 'Edit variant marker start and end: ', operationId: 'human-variant-marker-range', keys: ['tick', 'endTick'],
    value: { tick: 3600, endTick: 7200 },
    valid: pairs('tick', 'endTick', [['zero-open', 0, null], ['zero-one', 0, 1], ['open', 9600, null], ['next', 9600, 9601], ['max-open', MAX, null], ['max', MAX - 1, MAX], ['ordinary', 2400, 4800], ['long', 12000, 24000]]),
    invalid: pairs('tick', 'endTick', [['negative', -1, null], ['fraction', 0.5, null], ['unsafe', MAX + 1, null], ['nan', NaN, null], ['infinite', Infinity, null], ['string', '9600', null], ['null', null, null], ['missing', undefined, null],
      ['negative-end', 9600, -1], ['fraction-end', 9600, 9600.5], ['unsafe-end', 9600, MAX + 1], ['nan-end', 9600, NaN], ['infinite-end', 9600, Infinity], ['string-end', 9600, '12000'], ['missing-end', 9600, undefined],
      ['empty', 9600, 9600], ['reversed', 9600, 9599], ['zero-empty', 0, 0], ['boolean-end', 0, false], ['object-end', 0, {}]]),
    changes: value => ({ tick: value.tick, endTick: value.endTick === null ? undefined : value.endTick }), stored: record => ({ tick: record.tick, endTick: record.endTick ?? null }) },
];

const rowOf = (action: string) => ROWS.find(row => row.action === action)!;
const collection = (entity: Entity) => entity === 'section' ? 'sections' as const : 'markers' as const;
const listOf = (entity: Entity) => entity === 'section' ? 'variantSections' : 'variantMarkers';
const idKey = (entity: Entity) => entity + 'Id';
const expectedKey = (entity: Entity) => entity === 'section' ? 'expectedSection' : 'expectedMarker';
const targetsOf = (row: Row): readonly string[] => row.entity === 'section' ? ['unset', 'zero-empty', 'one-full', 'precise-literal'] : KINDS;
const fields = (row: Row, value: unknown): Any => row.keys.length > 1 ? { ...(value as Any) } : value === MISSING ? {} : { [row.keys[0]]: value };
const stored = (row: Row, value: unknown) => row.normalize ? row.normalize(value) : value;
const each = (rows: Row[]) => rows.map(row => [row.action] as const);
const EXTRAS = ['actor', 'operations', 'changes', 'id', 'index', 'confirmation', 'context', 'expectedName', 'expectedColor', 'expectedPrompt', 'expectedEnergy', 'expectedRange', 'expectedSection', 'expectedMarker', 'expectedTrack', 'expectedClip',
  'sectionId', 'markerId', 'name', 'color', 'prompt', 'energy', 'startTick', 'endTick', 'tick', 'kind', 'range', 'style', 'lyrics', 'settings'];
const STALE_FIELDS = { section: ['sectionId', 'createdAt', 'revision', 'name', 'color', 'startTick', 'endTick', 'energy', 'prompt'], marker: ['markerId', 'createdAt', 'revision', 'name', 'color', 'kind', 'tick', 'endTick'] } as const;
const original = 'Main project name stays.', originalName = 'Original <img src=x> &🙂';

describe('variant section and marker property proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string;
  let ids: Record<string, string>;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-05T03:00:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_RECORD_PROPERTY_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-record-property-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) }; projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = original; project.lyrics = 'Main lyrics remain.\n';
    const anchorSection: SongSection = { ...entityBase('section'), startTick: 0, endTick: 9600, name: 'Start', color: '#123456' };
    const section: SongSection = { ...entityBase('section'), startTick: 9600, endTick: 12000, name: originalName, color: 'Original color', energy: 0, prompt: '' };
    const peerSection: SongSection = { ...entityBase('section'), startTick: 9600, endTick: 12000, name: originalName, color: 'Color &🙂', energy: 0.8765432109876543, prompt: 'Peer literal <script> &🙂' };
    const anchorMarker: Marker = { ...entityBase('marker'), tick: 0, name: 'Start', kind: 'marker', color: '#123456' };
    const marker: Marker = { ...entityBase('marker'), tick: 9600, endTick: 12000, name: originalName, kind: 'region', color: '' };
    const peerMarker: Marker = { ...entityBase('marker'), tick: 9600, name: originalName, kind: 'cue', color: 'Color &🙂' };
    project.sections = Object.fromEntries([anchorSection, section, peerSection].map(record => [record.id, record])); project.sectionOrder = [section.id, peerSection.id, anchorSection.id];
    project.markers = Object.fromEntries([anchorMarker, marker, peerMarker].map(record => [record.id, record])); project.markerOrder = [peerMarker.id, anchorMarker.id, marker.id];
    ids = { section: section.id, peerSection: peerSection.id, marker: marker.id, peerMarker: peerMarker.id };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try { expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set(writes.mock.calls.map(call => call[0]))]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); }
    finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  const branchOf = async (variantId: string) => (await projects.getBranch(variantId))! as unknown as Any;
  const transaction = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Variant property source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });
  const update = (entity: Entity, id: string, changes: Any, expectedRevision?: number) => (entity === 'section' ? { kind: 'section.update', sectionId: id, changes, expectedRevision } : { kind: 'marker.update', markerId: id, changes, expectedRevision }) as ProjectOperation;
  function frame(variantId: string) { const project = main(), variant = project.variants[variantId]; return { expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: variant.status as 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } }; }
  /**
   * Branches the project after giving the target section its optional-field mode, or the target marker its type
   * and, without end, no end. By default the branch then renames the target so the variant differs from Main.
   */
  async function prepared(entity: Entity, { change = true, mode = 'zero-empty' as Mode, kind = 'region' as Marker['kind'], end = true } = {}) {
    const value = structuredClone(main()), section = value.sections[ids.section], marker = value.markers[ids.marker];
    if (mode === 'unset') { delete section.energy; delete section.prompt; }
    if (mode === 'one-full') { section.energy = 1; section.prompt = FULL_PROMPT; }
    if (mode === 'precise-literal') { section.energy = 0.1234567890123456; section.prompt = ' \nLiteral <script> &🙂 \n'; }
    marker.kind = kind; if (!end) delete marker.endTick;
    state.projects.set(projectId, value);
    targetId = entity === 'section' ? ids.section : ids.marker; peerId = entity === 'section' ? ids.peerSection : ids.peerMarker;
    const result = await projects.createBranch(projectId, 'Property proposal', HUMAN_ACTOR);
    if (change) expect(await projects.applyBranch(result.variantId, transaction([update(entity, targetId, { name: 'Variant <img src=x> &🙂' })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    return result.variantId;
  }
  const preparedFor = (row: Row, target: string) => prepared(row.entity, row.entity === 'section' ? { mode: target as Mode } : { kind: target as Marker['kind'] });
  async function compare(variantId: string): Promise<Any> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(variantId) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison as Any; }
  async function request(row: Row, variantId: string, value: unknown): Promise<Any> {
    const target = (await branchOf(variantId))[collection(row.entity)][targetId];
    return { action: row.action, ...frame(variantId), expectedComparison: (await compare(variantId)).comparisonCapture, [expectedKey(row.entity)]: { [idKey(row.entity)]: targetId, createdAt: target.createdAt, revision: target.revision }, ...fields(row, value) };
  }
  async function local(variantId: string) { const comparison = await compare(variantId), project = main(), variant = project.variants[variantId]; return { project, variant, review: { observedProject: project, expectedProject: frame(variantId).expectedProject, expectedVariant: frame(variantId).expectedVariant as VariantReview['expectedVariant'], comparison } as VariantReview }; }
  function observedRow(entity: Entity, branch: Any, id: string): Any {
    const record = branch[collection(entity)][id];
    return entity === 'section'
      ? { sectionId: id, createdAt: record.createdAt, revision: record.revision, name: record.name, color: record.color, startTick: record.startTick, endTick: record.endTick, ...(record.energy === undefined ? {} : { energy: record.energy }), ...(record.prompt === undefined ? {} : { prompt: record.prompt }) }
      : { markerId: id, createdAt: record.createdAt, revision: record.revision, name: record.name, color: record.color, kind: record.kind, tick: record.tick, ...(record.endTick === undefined ? {} : { endTick: record.endTick }) };
  }
  /** Every musical record stays equal, except the listed fields and the revision stamps of one edited record. */
  function music(before: AIMuseProject, after: AIMuseProject, except?: { collection: 'sections' | 'markers'; id: string; fields: string[] }) {
    for (const key of ['name', 'lyrics', 'settings', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'tracks', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'devices', 'sends', 'sidechains', 'automationLanes', 'sfxDeliverables'] as const) {
      if (except && key === except.collection) {
        const a: Any = { ...after[key] }, b: Any = { ...before[key] }; delete a[except.id]; delete b[except.id]; expect(a).toEqual(b);
        const was: Any = { ...(before[key] as Any)[except.id] }, now: Any = { ...(after[key] as Any)[except.id] };
        for (const field of [...except.fields, 'revision', 'updatedAt', 'updatedBy']) { delete was[field]; delete now[field]; }
        expect(now).toEqual(was);
      } else expect(after[key]).toEqual(before[key]);
    }
  }
  async function snapshotBytes() { const paths = [...new Set(writes.mock.calls.map(call => call[0]))]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = structuredClone(await branchOf(id)), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(before); expect(await branchOf(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }

  describe('each property', () => {
    it.each(ROWS.flatMap(row => targetsOf(row).map(target => [row.action, target] as const)))('%s commits one strict HUMAN update of the %s target preserving every other record, Main and snapshot bytes', async (action, target) => {
      const row = rowOf(action), own = collection(row.entity), id = await preparedFor(row, target), before = structuredClone(main()), branch = structuredClone(await branchOf(id)), bytes = await snapshotBytes(), value = await request(row, id, row.value);
      const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const saved = await branchOf(id), was = branch[own][targetId], now = saved[own][targetId], expected = stored(row, row.value);
      expect(row.stored(now)).toEqual(expected); expect(now.revision).toBe(was.revision + 1); expect(now.updatedBy).toBe(HUMAN_ACTOR.id);
      music(branch as AIMuseProject, saved as AIMuseProject, { collection: own, id: targetId, fields: Object.keys(row.changes(expected)) }); music(before, main());
      expect(main().variants[id].name).toBe(before.variants[id].name); expect(main().variants[id].revision).toBe(before.variants[id].revision + 1);
      expect(spy).toHaveBeenCalledTimes(1); const [, tx, actor, observation] = spy.mock.calls[0];
      expect(tx.actor).toEqual(HUMAN_ACTOR); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.label).toBe(row.label + main().variants[id].name); expect(tx.clientOperationId).toMatch(new RegExp('^' + row.operationId + '_[0-9a-f-]{36}$'));
      expect(tx.operations).toEqual([{ ...update(row.entity, targetId, row.changes(expected)), expectedRevision: was.revision }]);
      expect(observation).toMatchObject({ action: row.action, [expectedKey(row.entity)]: value[expectedKey(row.entity)], expectedComparison: value.expectedComparison });
      for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    });
    it.each(each(ROWS))('%s accepts every supported value exactly, each on its own branch over a different stored value', async action => {
      const row = rowOf(action), own = collection(row.entity);
      for (const [mode, value] of Object.entries(row.valid)) {
        const id = await prepared(row.entity), current = (await branchOf(id))[own][targetId];
        expect(await projects.applyBranch(id, transaction([update(row.entity, targetId, row.changes(stored(row, row.value)), current.revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
        expect(await projects.manageHumanVariants(await request(row, id, value)), mode).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
        expect(row.stored((await branchOf(id))[own][targetId]), mode).toEqual(stored(row, value));
      }
    });
    it.each(each(ROWS))('%s refuses every unsupported value before any write', async action => {
      const row = rowOf(action), id = await prepared(row.entity);
      for (const [mode, value] of Object.entries(row.invalid)) {
        const packet = await request(row, id, value);
        expect(HumanVariantRequestSchema.safeParse(packet).success, mode).toBe(false);
        await refuse(packet, id);
      }
    });
    it.each(each(ROWS))('%s refuses every caller-owned extra field before any write', async action => {
      const row = rowOf(action), id = await prepared(row.entity), packet = await request(row, id, row.value);
      for (const field of EXTRAS.filter(field => !row.keys.includes(field) && field !== expectedKey(row.entity))) {
        const value = { ...packet, [field]: field === 'actor' ? HUMAN_ACTOR : field === 'operations' ? [] : 'Caller-owned' };
        expect(HumanVariantRequestSchema.safeParse(value).success, field).toBe(false); await refuse(value, id);
      }
    });
    it.each(each(ROWS))('%s requires its captured frame', async action => {
      const row = rowOf(action), id = await prepared(row.entity), packet = await request(row, id, row.value);
      delete packet[expectedKey(row.entity)];
      expect(HumanVariantRequestSchema.safeParse(packet).success).toBe(false); await refuse(packet, id);
    });
    it.each(each(ROWS))('%s refuses a changed comparison and a changed target, each with its own Compare message', async action => {
      const row = rowOf(action), id = await prepared(row.entity), stale = await request(row, id, row.value), changed = structuredClone(stale);
      stale.expectedComparison.projectRevision += 1; changed[expectedKey(row.entity)].revision += 1;
      expect(await refuse(stale, id)).toBe(`Variant comparison changed. Compare the current variant before editing the ${row.entity} ${row.noun}.`);
      expect(await refuse(changed, id)).toBe(`Variant ${row.entity} changed. Compare the current variant before editing its ${row.noun}.`);
    });
    it.each(each(ROWS))('%s captures a compared row and produces the reviewed strict packet for every supported value', async action => {
      const row = rowOf(action), id = await prepared(row.entity), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId) as Any, saved = structuredClone(capture), before = structuredClone(main());
      expect(capture[row.entity]).toStrictEqual(observedRow(row.entity, await branchOf(id), targetId));
      for (const value of [row.value, ...Object.values(row.valid)]) {
        const packet = draft.request(capture as never, h.project, h.variant, value as never) as Any;
        expect(packet).toStrictEqual(HumanVariantRequestSchema.parse(await request(row, id, value)));
        if (row.normalize) expect(packet[row.keys[0]]).toBe(row.normalize(value));
      }
      const forged = { ...capture, [row.entity]: { ...capture[row.entity], revision: capture[row.entity].revision + 1 } };
      expect(() => draft.request(forged as never, h.project, h.variant, row.value as never)).toThrow(/Compare/);
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
    it.each(each(ROWS))('%s: the model refuses every unsupported value, keeping its capture and Main', async action => {
      const row = rowOf(action), id = await prepared(row.entity), h = await local(id), draft = listPropertyDraft(row.action), capture = draft.capture(h.review, h.project, h.variant, targetId), saved = structuredClone(capture), before = structuredClone(main());
      for (const [mode, value] of Object.entries(row.invalid)) expect(() => draft.request(capture as never, h.project, h.variant, (value === MISSING ? undefined : value) as never), mode).toThrow();
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
  });

  describe.each([
    ['section', 'edit-section-range', { startTick: 14400, endTick: 15360 }],
    ['marker', 'edit-marker-range', { tick: 2400, endTick: 4800 }],
  ] as const)('shared %s steps', (kind, action, other) => {
    const row = () => rowOf(action), start = (change = true) => prepared(kind, { change }), draft = () => listPropertyDraft(action);
    const own = collection(kind), list = listOf(kind), id_ = idKey(kind), expected_ = expectedKey(kind), find = (rows: Any[], id: string): Any => rows.find(candidate => candidate[id_] === id)!;
    it.each(['same', 'different'] as const)('observes every own-map row of a %s variant with exactly its fields, detached from the branch', async mode => {
      const id = await start(mode === 'different'), before = structuredClone(main()), branch = structuredClone(await branchOf(id)), count = writes.mock.calls.length, rows = (await compare(id))[list];
      expect(rows).toStrictEqual(Object.keys(branch[own]).map(key => observedRow(kind, branch, key)));
      rows[0].name = 7; rows.reverse();
      expect(await branchOf(id)).toEqual(branch); expect(main()).toEqual(before); expect(writes.mock.calls).toHaveLength(count);
    });
    it.each(['missing', 'id-empty', 'id-length', 'id-type', 'created-invalid', 'revision-negative', 'revision-unsafe', 'frame-extra'] as const)('rejects malformed expected frame %s', async mode => {
      const id = await start(), value = await request(row(), id, row().value), expected = value[expected_];
      if (mode === 'missing') delete value[expected_]; if (mode === 'id-empty') expected[id_] = ''; if (mode === 'id-length') expected[id_] = 'x'.repeat(241); if (mode === 'id-type') expected[id_] = 7;
      if (mode === 'created-invalid') expected.createdAt = 'Not a date'; if (mode === 'revision-negative') expected.revision = -1; if (mode === 'revision-unsafe') expected.revision = MAX + 1; if (mode === 'frame-extra') expected.name = 'Extra';
      expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id);
    });
    it.each(['target-id', 'target-created', 'target-revision', 'project-created', 'project-revision', 'variant-created', 'variant-revision', 'variant-status', 'base-checkpoint', 'snapshot', 'branch-revision', 'capture-hash', 'capture-project', 'capture-variant'] as const)('refuses stale or substituted %s observation before writing', async field => {
      const id = await start(), value = await request(row(), id, row().value), expected = value[expected_];
      if (field === 'target-id') expected[id_] = 'Missing target'; if (field === 'target-created') expected.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'target-revision') expected.revision += 1;
      if (field === 'project-created') value.expectedProject.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'project-revision') value.expectedProject.revision += 1;
      if (field === 'variant-created') value.expectedVariant.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'variant-revision') value.expectedVariant.revision += 1; if (field === 'variant-status') value.expectedVariant.status = 'merged';
      if (field === 'base-checkpoint') value.expectedVariant.baseCheckpointId = 'Other base'; if (field === 'snapshot') value.expectedVariant.snapshotAssetId = 'Other snapshot'; if (field === 'branch-revision') value.expectedVariant.projectRevision += 1;
      if (field === 'capture-hash') value.expectedComparison.stateSha256 = '0'.repeat(64); if (field === 'capture-project') value.expectedComparison.projectId = 'Other project'; if (field === 'capture-variant') value.expectedComparison.variantId = 'Other variant';
      await refuse(value, id);
    });
    it('requires a fresh comparison after a canonical branch edit without rebasing the old proposal', async () => {
      const id = await start(), value = await request(row(), id, row().value), branch = await branchOf(id);
      expect(await projects.applyBranch(id, transaction([update(kind, targetId, { color: 'Canonical color' }, branch[own][targetId].revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      await refuse(value, id);
      expect(await projects.manageHumanVariants(await request(row(), id, row().value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id))[own][targetId].color).toBe('Canonical color');
    });
    it('retires an old reviewed request after the first save without automatic replay', async () => {
      const id = await start(), value = await request(row(), id, row().value);
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); await refuse(value, id);
    });
    it('keeps a metadata label rename separate from the property and the project name', async () => {
      const id = await start(), before = structuredClone(main());
      expect(await projects.manageHumanVariants(await request(row(), id, row().value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect(await projects.manageHumanVariants({ action: 'rename', ...frame(id), name: 'Metadata proposal label' })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect(main().variants[id].name).toBe('Metadata proposal label'); expect(row().stored((await branchOf(id))[own][targetId])).toEqual(row().value); music(before, main());
    });
    it('retains legacy public canonical updates, including an end cleared by an explicit undefined, and read-only comparison', async () => {
      const id = await start(false), before = structuredClone(main()), branch = await branchOf(id), value = kind === 'marker' ? { tick: 3600, endTick: null } : other;
      expect(await projects.applyBranch(id, transaction([update(kind, targetId, row().changes(value), branch[own][targetId].revision)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      expect(row().stored((await branchOf(id))[own][targetId])).toEqual(value); expect(row().stored(find((await compare(id))[list], targetId))).toEqual(value); music(before, main());
      if (kind === 'marker') expect(find((await compare(id))[list], targetId)).not.toHaveProperty('endTick');
    });
    it('observes Main-only changes without marking the variant target changed', async () => {
      const id = await start(false), branch = structuredClone(await branchOf(id));
      expect(await projects.apply(transaction([update(kind, targetId, { name: 'Main-only title' })]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
      const fresh = await compare(id); expect(fresh.changes[own].changed).toBe(0); expect(find(fresh[list], targetId)).toStrictEqual(observedRow(kind, branch, targetId));
    });
    it('detaches the complete capture, its originals and all options', async () => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, rows = capture.review.comparison[list];
      expect(capture.projectName).toBe(original); expect(capture.variantName).toBe(h.variant.name); expect(capture.review.observedProject).toBe(h.project);
      expect(capture.review.expectedProject).not.toBe(h.review.expectedProject); expect(capture.review.expectedVariant).not.toBe(h.review.expectedVariant); expect(capture.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);
      expect(rows).toEqual((h.review.comparison as Any)[list]); expect(rows).not.toBe((h.review.comparison as Any)[list]); expect(find(rows, targetId)).not.toBe(capture[kind]);
    });
    it('produces a strict detached packet without changing the capture or Main', async () => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, saved = structuredClone(capture), before = structuredClone(main()), value = draft().request(capture as never, h.project, h.variant, row().value as never) as Any;
      expect(value).toStrictEqual(HumanVariantRequestSchema.parse(await request(row(), id, row().value))); expect(value[expected_]).not.toBe(capture[expected_]); expect(value.expectedProject).not.toBe(capture.review.expectedProject); expect(value.expectedVariant).not.toBe(capture.review.expectedVariant);
      for (const field of ['name', 'color', 'kind', 'energy', 'prompt', 'actor', 'operations', 'changes', kind === 'section' ? 'tick' : 'startTick']) expect(value).not.toHaveProperty(field);
      expect(capture).toEqual(saved); expect(main()).toEqual(before);
    });
    it('refuses a counts-only comparison without guessing from Main or changed-only detail rows', async () => {
      const id = await start(), h = await local(id), comparison = { ...h.review.comparison } as Any, before = structuredClone(main()); delete comparison[list];
      expect(() => draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId)).toThrow(); expect(main()).toEqual(before);
    });
    it.each(['not-array', 'name-empty', 'name-length', 'id-empty', 'id-length', 'creation-invalid', 'revision-negative', 'revision-unsafe', 'color-length', 'extra-key',
      ...(kind === 'section' ? ['start-negative', 'start-fraction', 'end-unsafe', 'range-empty', 'end-missing', 'energy-above', 'energy-string', 'prompt-length'] : ['kind-unknown', 'kind-missing', 'tick-negative', 'tick-missing', 'end-empty', 'end-null'])])('refuses a malformed compared row %s without Main fallback', async mode => {
      const id = await start(), h = await local(id), comparison = structuredClone(h.review.comparison) as Any, record = comparison[list][0];
      if (mode === 'not-array') comparison[list] = {}; if (mode === 'name-empty') record.name = ''; if (mode === 'name-length') record.name = '界'.repeat(201); if (mode === 'id-empty') record[id_] = ''; if (mode === 'id-length') record[id_] = 'x'.repeat(241);
      if (mode === 'creation-invalid') record.createdAt = 'Not a date'; if (mode === 'revision-negative') record.revision = -1; if (mode === 'revision-unsafe') record.revision = MAX + 1; if (mode === 'color-length') record.color = 'c'.repeat(41); if (mode === 'extra-key') record[kind === 'section' ? 'kind' : 'startTick'] = kind === 'section' ? 'marker' : 0;
      if (mode === 'start-negative') record.startTick = -1; if (mode === 'start-fraction') record.startTick = 0.5; if (mode === 'end-unsafe') record.endTick = MAX + 1; if (mode === 'range-empty') record.endTick = record.startTick; if (mode === 'end-missing') delete record.endTick;
      if (mode === 'energy-above') record.energy = 2; if (mode === 'energy-string') record.energy = '0.5'; if (mode === 'prompt-length') record.prompt = 'p'.repeat(10_001);
      if (mode === 'kind-unknown') record.kind = 'Marker'; if (mode === 'kind-missing') delete record.kind; if (mode === 'tick-negative') record.tick = -1; if (mode === 'tick-missing') delete record.tick; if (mode === 'end-empty') record.endTick = record.tick; if (mode === 'end-null') record.endTick = null;
      const review = { ...h.review, comparison } as VariantReview;
      expect(() => draft().options(review, h.project, h.variant)).toThrow(); expect(() => draft().capture(review, h.project, h.variant, targetId)).toThrow();
    });
    it.each(STALE_FIELDS[kind])('refuses a forged original %s instead of retargeting the proposal', async field => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, record: Any = { ...capture[kind] }, before = structuredClone(main());
      record[field] = field === id_ ? peerId : field === 'createdAt' ? '2000-01-01T00:00:00.000Z' : field === 'revision' ? record.revision + 1 : field === 'name' ? 'Forged original' : field === 'color' ? 'Forged color'
        : field === 'startTick' ? 0 : field === 'endTick' ? 13000 : field === 'energy' ? 0.5 : field === 'prompt' ? 'Forged prompt' : field === 'kind' ? 'cue' : 100;
      expect(() => draft().request({ ...capture, [kind]: record } as never, h.project, h.variant, row().value as never)).toThrow(/Compare/); expect(main()).toEqual(before);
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
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, pinned = { ...capture[expected_] };
      if (field === 'id') pinned[id_] = peerId; if (field === 'createdAt') pinned.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'revision') pinned.revision += 1;
      expect(() => draft().request({ ...capture, [expected_]: pinned } as never, h.project, h.variant, row().value as never)).toThrow(/Compare/i);
    });
    it.each(['name', 'start', 'createdAt', 'revision'] as const)('refuses a forged compared row %s inside the capture while its copied original stays unchanged', async field => {
      const id = await start(), h = await local(id), capture = draft().capture(h.review, h.project, h.variant, targetId) as Any, forged = structuredClone(capture), record = find(forged.review.comparison[list], targetId);
      if (field === 'name') record.name = 'Forged row'; if (field === 'start') record[kind === 'section' ? 'startTick' : 'tick'] = 100; if (field === 'createdAt') record.createdAt = '2000-01-01T00:00:00.000Z'; if (field === 'revision') record.revision += 1;
      forged.review.observedProject = h.project;
      expect(() => draft().request(forged as never, h.project, h.variant, row().value as never)).toThrow(); expect(forged[kind]).toEqual(capture[kind]);
    });
    it('refuses an observation for another variant before choosing a target', async () => {
      const id = await start(), h = await local(id);
      expect(() => draft().capture({ ...h.review, comparison: { ...h.review.comparison, variantId: 'Other variant' } }, h.project, h.variant, targetId)).toThrow(/Compare/i);
    });
    it('refuses duplicate own-map identities while keeping duplicate names', async () => {
      const id = await start(false), h = await local(id), rows = (h.review.comparison as Any)[list], comparison = structuredClone(h.review.comparison) as Any;
      expect(find(rows, targetId).name).toBe(find(rows, peerId).name); expect((draft().capture(h.review, h.project, h.variant, peerId) as Any)[kind]).toEqual(find(rows, peerId));
      comparison[list].push({ ...comparison[list][0] });
      expect(() => draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, targetId)).toThrow();
    });
    it('offers no choice from a complete empty list, refuses a missing selection and never falls back to Main', async () => {
      const id = await start(), h = await local(id), review = { ...h.review, comparison: { ...h.review.comparison, [list]: [] } } as VariantReview;
      expect(draft().options(review, h.project, h.variant)).toEqual([]); expect(() => draft().capture(review, h.project, h.variant, targetId)).toThrow(/Compare/); expect((h.project as Any)[own][targetId]).toBeDefined();
    });
    it('selects every one of 123 complete literal own-map options, the last at every limit, without a changed-only page limit', async () => {
      const id = await start(), h = await local(id), sample = find((h.review.comparison as Any)[list], targetId);
      const limits = kind === 'section' ? { name: '界'.repeat(200), color: 'c'.repeat(40), startTick: MAX - 1, endTick: MAX, energy: 0.1234567890123456, prompt: FULL_PROMPT } : { name: '界'.repeat(200), color: '界'.repeat(40), kind: 'cue', tick: MAX - 1, endTick: MAX };
      const rows: Any[] = Array.from({ length: 123 }, (_, index) => ({ ...sample, [id_]: index === 122 ? 'i'.repeat(240) : 'Target ' + index, ...(index === 122 ? limits : {}) }));
      const review = { ...h.review, comparison: { ...h.review.comparison, [list]: rows } } as VariantReview;
      for (const option of rows) expect((draft().capture(review, h.project, h.variant, option[id_]) as Any)[kind]).toStrictEqual(option);
      const last = draft().capture(review, h.project, h.variant, 'i'.repeat(240)), value = draft().request(last as never, h.project, h.variant, row().value as never) as Any;
      expect(value[expected_]).toEqual({ [id_]: 'i'.repeat(240), createdAt: sample.createdAt, revision: sample.revision });
    });
    it('accepts an observed identity named __proto__ without inherited-object targeting', async () => {
      const id = await start(), h = await local(id), before = structuredClone(main()), comparison = structuredClone(h.review.comparison) as Any, sample = find(comparison[list], targetId);
      comparison[list] = [{ ...sample, [id_]: '__proto__' }];
      const capture = draft().capture({ ...h.review, comparison } as VariantReview, h.project, h.variant, '__proto__') as Any, value = draft().request(capture as never, h.project, h.variant, other as never) as Any;
      expect(capture[kind]).toEqual(comparison[list][0]); expect(value[expected_]).toEqual({ [id_]: '__proto__', createdAt: sample.createdAt, revision: sample.revision }); expect(row().stored(value)).toEqual(other);
      expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(main()).toEqual(before);
    });
    it('rejects a queued reviewed proposal after an independent Main command commits', async () => {
      const id = await start(), value = await request(row(), id, row().value), branch = structuredClone(await branchOf(id));
      let entered!: () => void, release!: () => void; const active = new Promise<void>(resolve => { entered = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
      audio.prepareProject.mockImplementationOnce(async () => { entered(); await wait; });
      const first = projects.apply(transaction([update(kind, peerId, { name: 'Queued Main peer' })]), HUMAN_ACTOR); await active; const second = projects.manageHumanVariants(value); release();
      expect(await first).toMatchObject({ status: 'committed' }); expect(await second).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect((main() as Any)[own][peerId].name).toBe('Queued Main peer'); expect(await branchOf(id)).toEqual(branch);
    });
    it('rechecks a queued branch writer, keeping its change and Main without another snapshot', async () => {
      const id = await start(), value = await request(row(), id, row().value), mainTarget = row().stored((main() as Any)[own][targetId]);
      let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; });
      audio.prepareProject.mockImplementationOnce(async () => { entered(); await gate; });
      const writer = projects.applyBranch(id, transaction([update(kind, targetId, row().changes(other))]), HUMAN_ACTOR); await ready; const edit = projects.manageHumanVariants(value); release();
      expect((await writer).status).toBe('committed'); const bytes = await snapshotBytes(), count = writes.mock.calls.length;
      expect(await edit).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(writes.mock.calls).toHaveLength(count); expect(await snapshotBytes()).toEqual(bytes);
      expect(row().stored((await branchOf(id))[own][targetId])).toEqual(other); expect(row().stored((main() as Any)[own][targetId])).toEqual(mainTarget);
    });
    it('rejects an actual late Main replacement after preparing a provisional value, without journaling or installing it', async () => {
      const id = await start(), value = await request(row(), id, other), before = structuredClone(main()), branch = structuredClone(await branchOf(id)), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
      audio.prepareProject.mockImplementationOnce(async () => { const peer = structuredClone(main()) as Any; peer[own][targetId].name = 'Actual late Main title'; state.projects.set(projectId, peer as AIMuseProject); });
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
      expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts + 1);
      expect(main().variants).toEqual(before.variants); expect((main() as Any)[own][targetId].name).toBe('Actual late Main title'); expect(await branchOf(id)).toEqual(branch);
      const provisional = JSON.parse(await readFile(writes.mock.calls[count][0], 'utf8')) as Any; expect(row().stored(provisional[own][targetId])).toEqual(other);
      music(branch as AIMuseProject, provisional as AIMuseProject, { collection: own, id: targetId, fields: Object.keys(row().changes(other)) });
    });
    it.each(kind === 'marker' ? ['bounded', 'cleared'] : ['bounded'])('restores the exact %s proposal through Undo and Redo, keeping the Main label and every snapshot byte', async mode => {
      const id = await start(), before = structuredClone(main()), branch = structuredClone(await branchOf(id)), old = main().variants[id].snapshotAssetId, value = mode === 'cleared' ? { tick: 3600, endTick: null } : other;
      expect(await projects.manageHumanVariants(await request(row(), id, value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const next = main().variants[id].snapshotAssetId, edited = structuredClone(await branchOf(id)), bytes = await snapshotBytes();
      expect(row().stored(edited[own][targetId])).toEqual(value);
      expect((await projects.undo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await branchOf(id))[own]).toEqual(branch[own]); expect(main().variants[id].snapshotAssetId).toBe(old); music(before, main());
      expect((await projects.redo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect((await branchOf(id))[own]).toEqual(edited[own]); expect(main().variants[id].snapshotAssetId).toBe(next);
      expect(main().variants[id].name).toBe(before.variants[id].name); music(before, main()); expect(await snapshotBytes()).toEqual(bytes);
    });
    it.each(kind === 'section' ? ['unset', 'zero-empty', 'one-full', 'precise-literal'] : ['range-to-unset', 'unset-to-range'])('reloads the saved %s proposal exactly from its snapshot after the branch cache is evicted', async mode => {
      const id = kind === 'section' ? await prepared(kind, { mode: mode as Mode }) : await prepared(kind, { end: mode === 'range-to-unset' });
      const value = mode === 'range-to-unset' ? { tick: 3600, endTick: null } : row().value, branch = structuredClone(await branchOf(id));
      expect(await projects.manageHumanVariants(await request(row(), id, value))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const next = main().variants[id].snapshotAssetId, expected = structuredClone(await branchOf(id)); (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id);
      const reloaded = await branchOf(id); expect(reloaded[own]).toEqual(expected[own]); expect(row().stored(reloaded[own][targetId])).toEqual(value);
      music(branch as AIMuseProject, reloaded as AIMuseProject, { collection: own, id: targetId, fields: Object.keys(row().changes(value)) });
      const snapshot = JSON.parse(await readFile(projects.getAssetSource(projectId, next!)!, 'utf8')) as Any; expect(snapshot[own]).toEqual(reloaded[own]);
    });
  });
});
