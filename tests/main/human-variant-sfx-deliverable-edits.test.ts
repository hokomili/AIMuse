import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type SfxDeliverable } from '@aimuse/core';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import { captureSfxDeliverableDraft, sfxDeliverableDraftContext, sfxDeliverableEditRequest, type SfxDeliverableDraftAction } from '../../src/renderer/variant-sfx-deliverable-drafts';
import { activeVariantFrame, variantProjectFrame, type VariantReview } from '../../src/renderer/variant-review';

// One suite for the 16 SFX deliverable property edits that share the main-process handler in
// src/main/human-variant-sfx-deliverable-edits.ts and the dialog model in src/renderer/variant-sfx-deliverable-drafts.ts.
// Each row is checked for its own values, unchanged check, bounds, operation, label and messages; MESSAGES holds the
// original handlers' own strings. The shared steps run once, on the seed edit, because every edit reads the same
// complete originals through the same capture and checks. It replaces 16 per-property files that repeated them.

const MISSING = Symbol('missing');
const MAX = Number.MAX_SAFE_INTEGER, MIN = Number.MIN_SAFE_INTEGER;
type Any = Record<string, any>;
const MESSAGES = {
  'edit-sfx-deliverable-target-lufs': { label: 'Set variant SFX deliverable target loudness: ', operationId: 'human-variant-sfx-deliverable-target-lufs',
    mainStale: 'Variant comparison changed. Compare again before changing the target loudness of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the target loudness of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable target loudness before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its target loudness.',
    invalidMessage: 'Use a finite SFX deliverable target loudness from -36 to -5 LUFS.',
    modelGuards: ['Change the recorded SFX deliverable target loudness before submitting this edit.'] },
  'edit-sfx-deliverable-loop-end-sample': { label: 'Set variant SFX deliverable Loop end frame: ', operationId: 'human-variant-sfx-deliverable-loop-end-sample',
    mainStale: 'Variant comparison changed. Compare again before changing the Loop end frame of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the Loop end frame of a deliverable.',
    mainGuards: ['The recorded SFX deliverable needs complete custom loop bounds before changing its Loop end frame.', 'Use a Loop end frame after the recorded Loop start frame.', 'Change the recorded SFX deliverable Loop end frame before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Loop end frame.',
    invalidMessage: 'Use a safe whole SFX deliverable Loop end frame from 1 to 9007199254740991.',
    modelGuards: ['The recorded SFX deliverable needs complete custom loop bounds before changing its Loop end frame.', 'Use a Loop end frame after the recorded Loop start frame.', 'Change the recorded SFX deliverable Loop end frame before submitting this edit.'] },
  'edit-sfx-deliverable-loop-start-sample': { label: 'Set variant SFX deliverable Loop start frame: ', operationId: 'human-variant-sfx-deliverable-loop-start-sample',
    mainStale: 'Variant comparison changed. Compare again before changing the Loop start frame of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the Loop start frame of a deliverable.',
    mainGuards: ['The recorded SFX deliverable needs complete custom loop bounds before changing its Loop start frame.', 'Use a Loop start frame before the recorded Loop end frame.', 'Change the recorded SFX deliverable Loop start frame before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Loop start frame.',
    invalidMessage: 'Use a safe whole SFX deliverable Loop start frame from 0 to 9007199254740990.',
    modelGuards: ['The recorded SFX deliverable needs complete custom loop bounds before changing its Loop start frame.', 'Use a Loop start frame before the recorded Loop end frame.', 'Change the recorded SFX deliverable Loop start frame before submitting this edit.'] },
  'edit-sfx-deliverable-seamless-loop': { label: 'Set variant SFX deliverable Seamless loop: ', operationId: 'human-variant-sfx-deliverable-seamless-loop',
    mainStale: 'Variant comparison changed. Compare again before changing the Seamless loop of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the Seamless loop of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable Seamless loop before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Seamless loop.',
    invalidMessage: 'Use a boolean SFX deliverable Seamless loop setting.',
    modelGuards: ['Change the recorded SFX deliverable Seamless loop before submitting this edit.'] },
  'edit-sfx-deliverable-end-tick': { label: 'Set variant SFX deliverable End tick: ', operationId: 'human-variant-sfx-deliverable-end-tick',
    mainStale: 'Variant comparison changed. Compare again before changing the End tick of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the End tick of a deliverable.',
    mainGuards: ['Use an SFX deliverable End tick after its captured Start tick.', 'Change the recorded SFX deliverable End tick before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its End tick.',
    invalidMessage: 'Use a safe integer SFX deliverable End tick from 0 to Number.MAX_SAFE_INTEGER.',
    modelGuards: ['Use an SFX deliverable End tick after its captured Start tick.', 'Change the recorded SFX deliverable End tick before submitting this edit.'] },
  'edit-sfx-deliverable-start-tick': { label: 'Set variant SFX deliverable Start tick: ', operationId: 'human-variant-sfx-deliverable-start-tick',
    mainStale: 'Variant comparison changed. Compare again before changing the Start tick of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the Start tick of a deliverable.',
    mainGuards: ['Use a Start tick before the recorded SFX deliverable End tick.', 'Change the recorded SFX deliverable Start tick before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its Start tick.',
    invalidMessage: 'Use an integer SFX deliverable Start tick from 0 to Number.MAX_SAFE_INTEGER - 1.',
    modelGuards: ['Use a Start tick before the recorded SFX deliverable End tick.', 'Change the recorded SFX deliverable Start tick before submitting this edit.'] },
  'edit-sfx-deliverable-tags': { label: 'Set variant SFX deliverable tags: ', operationId: 'human-variant-sfx-deliverable-tags',
    mainStale: 'Variant comparison changed. Compare again before changing the tags of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the tags of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable tags before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its tags.',
    invalidMessage: 'Use at most 100 comma-separated tags, each at most 100 characters.',
    modelGuards: ['Change the recorded SFX deliverable tags before submitting this edit.'] },
  'edit-sfx-deliverable-tail': { label: 'Set variant SFX deliverable tail: ', operationId: 'human-variant-sfx-deliverable-tail',
    mainStale: 'Variant comparison changed. Compare again before changing the tail of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the tail of a deliverable.',
    mainGuards: ['Tail editing is unavailable for a seamless-loop deliverable.', 'Change the recorded SFX deliverable tail before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its tail.',
    invalidMessage: 'Use an integer SFX deliverable tail from 0 to 60000 milliseconds.',
    modelGuards: ['Tail editing is unavailable for a seamless-loop deliverable.', 'Change the recorded SFX deliverable tail before submitting this edit.'] },
  'edit-sfx-deliverable-seed': { label: 'Set variant SFX deliverable seed: ', operationId: 'human-variant-sfx-deliverable-seed',
    mainStale: 'Variant comparison changed. Compare again before changing the seed of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the seed of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable seed before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its seed.',
    invalidMessage: 'Use a signed safe integer SFX deliverable seed.',
    modelGuards: ['Change the recorded SFX deliverable seed before submitting this edit.'] },
  'edit-sfx-deliverable-timing-range': { label: 'Set variant SFX deliverable timing range: ', operationId: 'human-variant-sfx-deliverable-timing-range',
    mainStale: 'Variant comparison changed. Compare again before changing the timing range of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the timing range of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable timing range before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its timing range.',
    invalidMessage: 'Use a finite SFX deliverable timing range from 0 to 5000 milliseconds.',
    modelGuards: ['Change the recorded SFX deliverable timing range before submitting this edit.'] },
  'edit-sfx-deliverable-gain-range': { label: 'Set variant SFX deliverable gain range: ', operationId: 'human-variant-sfx-deliverable-gain-range',
    mainStale: 'Variant comparison changed. Compare again before changing the gain range of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the gain range of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable gain range before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its gain range.',
    invalidMessage: 'Use a finite SFX deliverable gain range from 0 to 24 dB.',
    modelGuards: ['Change the recorded SFX deliverable gain range before submitting this edit.'] },
  'edit-sfx-deliverable-pitch-range': { label: 'Set variant SFX deliverable pitch range: ', operationId: 'human-variant-sfx-deliverable-pitch-range',
    mainStale: 'Variant comparison changed. Compare again before changing the pitch range of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the pitch range of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable pitch range before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its pitch range.',
    invalidMessage: 'Use a finite SFX deliverable pitch range from 0 to 24 semitones.',
    modelGuards: ['Change the recorded SFX deliverable pitch range before submitting this edit.'] },
  'edit-sfx-deliverable-naming-template': { label: 'Set variant SFX deliverable naming template: ', operationId: 'human-variant-sfx-deliverable-naming-template',
    mainStale: 'Variant comparison changed. Compare again before changing the naming template of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the naming template of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable naming template before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its naming template.',
    invalidMessage: 'Use 1 to 500 characters after trimming leading and trailing whitespace.',
    modelGuards: ['Change the recorded SFX deliverable naming template before submitting this edit.'] },
  'edit-sfx-deliverable-export-format': { label: 'Set variant SFX deliverable export format: ', operationId: 'human-variant-sfx-deliverable-export-format',
    mainStale: 'Variant comparison changed. Compare again before changing the export format of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the export format of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable export format before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its export format.',
    invalidMessage: 'Choose WAV for the SFX deliverable export format.',
    modelGuards: ['Change the recorded SFX deliverable export format before submitting this edit.'] },
  'edit-sfx-deliverable-variant-count': { label: 'Set variant SFX deliverable variation count: ', operationId: 'human-variant-sfx-deliverable-variant-count',
    mainStale: 'Variant comparison changed. Compare again before changing the variation count of the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before changing the variation count of a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable variation count before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before changing its variation count.',
    invalidMessage: 'Use an integer SFX deliverable variation count from 1 to 1000.',
    modelGuards: ['Change the recorded SFX deliverable variation count before submitting this edit.'] },
  'edit-sfx-deliverable-name': { label: 'Rename variant SFX deliverable: ', operationId: 'human-variant-sfx-deliverable-name',
    mainStale: 'Variant comparison changed. Compare again before renaming the recorded SFX deliverable.',
    mainChanged: 'Variant complete SFX deliverable originals changed. Compare again before renaming a deliverable.',
    mainGuards: ['Change the recorded SFX deliverable name before submitting this edit.'],
    modelStale: 'Compare again and reload this recorded SFX deliverable and its complete originals before renaming it.',
    invalidMessage: 'Use a nonempty SFX deliverable name of at most 500 characters.',
    modelGuards: ['Change the recorded SFX deliverable name before submitting this edit.'] },
} as const;
interface Row {
  action: SfxDeliverableDraftAction; key: string;
  /** A model input that changes the fixture after the optional setup. */
  value: unknown;
  /** Model inputs the edit accepts, each on its own branch. */
  valid: readonly unknown[];
  /** Model inputs the edit refuses, also sent raw unless rawInvalid lists the raw ones. */
  invalid: readonly unknown[];
  rawInvalid?: readonly unknown[];
  /** Changes the target in Main before branching. */
  setup?(record: Any): void;
  /** What an accepted input is stored as; by default the input itself. */
  stored?(input: unknown): unknown;
  /** The handler's changes for a stored value. */
  changes(before: Any, value: any): Any;
}
const trimmed = (input: unknown) => (input as string).trim();
const tagList = (input: unknown) => (input as string).split(',').map(tag => tag.trim()).filter(Boolean);
const text = { invalid: ['', '   ', '界'.repeat(501), null, undefined, 17, false] };
const whole = (...extra: unknown[]) => [...extra, 1.5, NaN, Infinity, -Infinity, '7', null, undefined, false];
const decimal = (top: number, over: number, far: number) => [-1, -0.0001, over, far, NaN, Infinity, -Infinity, '4.25', null, undefined, false].map(value => value === over ? top + 0.0001 : value);
const set = (key: string) => (_before: Any, value: unknown) => ({ [key]: value });
const variation = (key: string) => (before: Any, value: unknown) => ({ variation: { ...before.variation, [key]: value } });
const ROWS: Row[] = [
  { action: 'edit-sfx-deliverable-name', key: 'name', value: '  Renamed <b>proposal</b> &🙂  ', valid: ['Short', '  ' + '🙂'.repeat(250) + '  ', ' \n\tliteral <img src=x> &\n '], ...text, stored: trimmed, changes: set('name') },
  { action: 'edit-sfx-deliverable-naming-template', key: 'namingTemplate', value: ' {name}_{index} ', valid: ['{index}', '  ' + '界'.repeat(500) + '  '], ...text, stored: trimmed, changes: set('namingTemplate') },
  { action: 'edit-sfx-deliverable-start-tick', key: 'startTick', value: 480, valid: [1, 480, 959], invalid: whole(-1, MAX, MAX + 1), changes: set('startTick') },
  { action: 'edit-sfx-deliverable-end-tick', key: 'endTick', value: 480, valid: [1, 480, 959, MAX], invalid: whole(-1, MAX + 1), changes: set('endTick') },
  { action: 'edit-sfx-deliverable-variant-count', key: 'variantCount', value: 500, valid: [1, 500, 999, 1000], invalid: whole(0, -1, 1001), changes: set('variantCount') },
  { action: 'edit-sfx-deliverable-seamless-loop', key: 'seamlessLoop', value: true, valid: [true], invalid: [0, 1, -1, 1.5, NaN, Infinity, -Infinity, 'true', 'false', null, undefined, {}, []], changes: set('seamlessLoop') },
  { action: 'edit-sfx-deliverable-loop-start-sample', key: 'loopStartSample', value: 61, valid: [0, 2, 61, 122], invalid: whole(-1, MAX, MAX + 1),
    changes: (before, value) => ({ loopStartSample: value, loopEndSample: before.loopEndSample }) },
  { action: 'edit-sfx-deliverable-loop-end-sample', key: 'loopEndSample', value: 61, valid: [2, 61, 122, 124], invalid: whole(0, -1, MAX + 1),
    changes: (before, value) => ({ loopStartSample: before.loopStartSample, loopEndSample: value }) },
  { action: 'edit-sfx-deliverable-tail', key: 'tailMilliseconds', value: 30000, valid: [0, 1, 30000, 59999, 60000], invalid: [-1, -0.5, 60001, 0.5, NaN, Infinity, -Infinity, '7', null, undefined, false], changes: set('tailMilliseconds') },
  { action: 'edit-sfx-deliverable-target-lufs', key: 'targetLufs', value: -18.25, valid: [-36, -35.5, -18.25, -5.5, -5], invalid: [0, -36.0001, -4.9999, 36, NaN, Infinity, -Infinity, '-14', null, undefined, false], changes: set('targetLufs') },
  { action: 'edit-sfx-deliverable-seed', key: 'seed', value: 73, valid: [MIN, -123, 0, 73, MAX], invalid: [-0.5, 0.5, MIN - 1, MAX + 1, NaN, Infinity, -Infinity, '73', null, undefined, false], changes: variation('seed') },
  { action: 'edit-sfx-deliverable-pitch-range', key: 'pitchRangeSemitones', value: 12.25, valid: [0, 0.1, 12.25, 23.5, 24], invalid: decimal(24, 24.0001, 36), changes: variation('pitchRangeSemitones') },
  { action: 'edit-sfx-deliverable-gain-range', key: 'gainRangeDb', value: 12.25, valid: [0, 0.1, 12.25, 23.5, 24], invalid: decimal(24, 24.0001, 36), changes: variation('gainRangeDb') },
  { action: 'edit-sfx-deliverable-timing-range', key: 'timingRangeMilliseconds', value: 1234.25, valid: [0, 0.1, 1234.25, 4999.5, 5000], invalid: decimal(5000, 5000.0001, 6000), changes: variation('timingRangeMilliseconds') },
  { action: 'edit-sfx-deliverable-export-format', key: 'exportFormat', value: 'wav', valid: ['wav'], invalid: ['', 'flac', 'mp3', 'WAV', null, undefined, 7], setup: record => { record.exportFormat = 'flac'; }, changes: set('exportFormat') },
  { action: 'edit-sfx-deliverable-tags', key: 'tags', value: 'b, a, a', valid: ['b, a, a', 'a, b', ' spaced , tag ', '', '  , ,\n,', ' new, repeat , , repeat, 🙂 ', '\u00a0新\u00a0, <img src=x> &🙂 , a b\n c ', ' '.repeat(200) + 'x' + ' '.repeat(200), 'x'.repeat(100), '🙂'.repeat(50), Array.from({ length: 100 }, () => 't').join(',')],
    invalid: [Array.from({ length: 101 }, () => 'x').join(','), 'x'.repeat(101), '🙂'.repeat(51), 7, null, undefined, ['a']],
    rawInvalid: [0, 1, false, null, undefined, 'raw text', {}, [1], [''], ['  untrimmed '], ['comma,tag'], ['x'.repeat(101)], ['🙂'.repeat(51)], Array.from({ length: 101 }, () => 'x')], stored: tagList, changes: (_before, value) => ({ tags: [...value] }) },
];
const rowOf = (action: string) => ROWS.find(row => row.action === action)!;
const storedOf = (row: Row, input: unknown) => row.stored ? row.stored(input) : input;
const messagesOf = (row: Row) => MESSAGES[row.action as keyof typeof MESSAGES];
const each = (rows: Row[]) => rows.map(row => [row.action] as const);
const EXTRAS = ['actor', 'operations', 'changes', 'deliverableId', 'id', 'render', 'export', 'variation', 'expectedName', 'expectedSfxDeliverableLoopRangeEdit', 'customLoopRange', ...ROWS.map(row => row.key)];
const retainedKeys = ['name', 'lyrics', 'settings', 'tracks', 'trackOrder', 'devices', 'automationLanes', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'provenance'] as const;

describe('variant SFX deliverable property proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T09:10:00.000Z'));
    const evidence = process.env.AIMUSE_VARIANT_SFX_DELIVERABLE_EVIDENCE_DIR; root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sfx-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0, 1, 2, 255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('sfx'); project.name = 'Main SFX project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const original: SfxDeliverable = { ...entityBase('sfx', HUMAN_ACTOR), name: ' Original <img src=x> &🙂\n', startTick: 0, endTick: 960, variantCount: 3, tags: ['literal <img src=x>', '🙂', 'repeat', 'repeat'], seamlessLoop: false,
      loopStartSample: 1, loopEndSample: 123, tailMilliseconds: 1234, variation: { seed: -17, pitchRangeSemitones: 0.1234567890123456, gainRangeDb: 1.234567890123456, timingRangeMilliseconds: 234.5678901234567 }, targetLufs: -18.123456789012344, namingTemplate: '{name}_<img src=x>_{index}&🙂', exportFormat: 'wav' };
    const target = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(original), peer = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse({ ...structuredClone(target), ...entityBase('sfx', HUMAN_ACTOR), startTick: 1920, endTick: 2880, tailMilliseconds: 0 });
    targetId = target.id; peerId = peer.id; project.sfxDeliverables = { [targetId]: target, [peerId]: peer };
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try { expect(audio.start).not.toHaveBeenCalled(); const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; const subjects = await Promise.all(paths.map(async path => { const data = await readFile(path); return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; })); await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, subjects }, null, 2) + '\n'); }
    finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  const branchOf = async (id: string) => (await projects.getBranch(id))! as unknown as Any;
  function frame(id: string) { const project = main(); return { expectedProject: variantProjectFrame(project), expectedVariant: activeVariantFrame(project.variants[id])! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'SFX property proposal', HUMAN_ACTOR)).variantId;
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  /** Applies the row's setup and an optional change to the target in Main, then branches. */
  async function preparedFor(row: Row, change?: (record: Any) => void) { if (row.setup || change) changeStoredMain(project => { const record = project.sfxDeliverables[targetId] as Any; row.setup?.(record); change?.(record); }); return prepared(); }
  async function compare(id: string): Promise<Any> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison as Any; }
  function originals(project: Any) { return { deliverables: Object.values(project.sfxDeliverables).map(record => AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(structuredClone(record))) }; }
  /** A raw packet built by hand from the branch, carrying the packet value under the row's key unless it is MISSING. */
  async function request(row: Row, id: string, value: unknown, deliverableId = targetId): Promise<Any> {
    const comparison = await compare(id), context = originals(await branchOf(id));
    return { action: row.action, ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: structuredClone(context.deliverables.find(record => record.id === deliverableId)!), ...(value === MISSING ? {} : { [row.key]: value }) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } as VariantReview }; }
  const privateBranch = (id: string) => (projects as unknown as { branches: Map<string, { current: Any; base: Any }> }).branches.get(id)!;
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = structuredClone(await branchOf(id)), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(before); expect(await branchOf(id)).toEqual(branch); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  const committed = (before: Any, changes: Any) => ({ ...before, ...changes, revision: before.revision + 1, updatedAt: nowIso(), updatedBy: HUMAN_ACTOR.id });

  describe('each property', () => {
    it.each(each(ROWS))('%s commits one strict HUMAN update through the model, keeping peers, Main and snapshot bytes', async action => {
      const row = rowOf(action), m = messagesOf(row), id = await preparedFor(row), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId);
      const packet = sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, row.value) as Any, stored = storedOf(row, row.value);
      expect(Object.keys(HumanVariantRequestSchema.parse(packet)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedSfxDeliverableEdit', 'expectedDeliverable', row.key].sort());
      expect(packet).toEqual(HumanVariantRequestSchema.parse(await request(row, id, stored)));
      const before = structuredClone(await branchOf(id)), beforeMain = structuredClone(main()), bytes = await snapshotBytes(), changes = row.changes(before.sfxDeliverables[targetId], stored);
      const spy = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, tx: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const after = await branchOf(id);
      expect(after.sfxDeliverables).toEqual({ ...before.sfxDeliverables, [targetId]: committed(before.sfxDeliverables[targetId], changes) });
      for (const key of retainedKeys) { expect(after[key], key).toEqual(before[key]); expect((main() as Any)[key], key).toEqual((beforeMain as Any)[key]); }
      expect(main().sfxDeliverables).toEqual(beforeMain.sfxDeliverables);
      expect(spy).toHaveBeenCalledTimes(1); const [, tx, actor, observation] = spy.mock.calls[0];
      expect(tx.actor).toEqual(HUMAN_ACTOR); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.label).toBe(m.label + main().variants[id].name); expect(tx.clientOperationId).toMatch(new RegExp('^' + m.operationId + '_[0-9a-f-]{36}$'));
      expect(tx.operations).toEqual([{ kind: 'sfx-deliverable.update', deliverableId: targetId, changes, expectedRevision: before.sfxDeliverables[targetId].revision }]);
      expect(observation).toMatchObject({ action: row.action, expectedDeliverable: packet.expectedDeliverable });
      for (const [path, hash] of Object.entries(bytes)) expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(hash);
    });
    it.each(each(ROWS))('%s accepts every supported value through the model and stores it exactly', async action => {
      const row = rowOf(action);
      for (const input of row.valid) {
        const id = await preparedFor(row), h = await local(id), before = (await branchOf(id)).sfxDeliverables[targetId], stored = storedOf(row, input);
        const packet = sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), h.project, h.variant, input) as Any;
        expect(packet[row.key], String(input)).toEqual(stored);
        expect(await projects.manageHumanVariants(packet), String(input)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
        expect((await branchOf(id)).sfxDeliverables[targetId], String(input)).toEqual(committed(before, row.changes(before, stored)));
      }
    });
    it.each(each(ROWS))('%s refuses every unsupported value in the model and every unsupported raw value before any write', async action => {
      const row = rowOf(action), m = messagesOf(row), id = await preparedFor(row), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), saved = structuredClone(capture);
      for (const input of row.invalid) expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, input), String(input)).toThrow(m.invalidMessage);
      expect(capture).toEqual(saved);
      for (const raw of [...(row.rawInvalid ?? row.invalid), MISSING]) {
        const packet = await request(row, id, raw);
        expect(HumanVariantRequestSchema.safeParse(packet).success, String(raw)).toBe(false); await refuse(packet, id);
      }
    });
    it.each(each(ROWS))('%s refuses an unchanged value with the original message in the model and the main process', async action => {
      const row = rowOf(action), m = messagesOf(row), stored = storedOf(row, row.value);
      const id = await preparedFor(row, record => { Object.assign(record, row.changes(record, stored)); }), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId);
      expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, row.value)).toThrow(m.modelGuards.at(-1));
      expect(await refuse(await request(row, id, stored), id)).toBe(m.mainGuards.at(-1));
    });
    it.each(each(ROWS))('%s refuses every caller-owned extra field before any write', async action => {
      const row = rowOf(action), id = await preparedFor(row), packet = await request(row, id, storedOf(row, row.value));
      for (const field of EXTRAS.filter(field => field !== row.key)) {
        const value = { ...packet, [field]: field === 'operations' ? [] : field === 'actor' ? HUMAN_ACTOR : 'forged' };
        expect(HumanVariantRequestSchema.safeParse(value).success, field).toBe(false); await refuse(value, id);
      }
    });
    it.each(each(ROWS))('%s refuses a stale comparison, changed originals and an altered capture with the original messages', async action => {
      const row = rowOf(action), m = messagesOf(row), id = await preparedFor(row), stale = await request(row, id, storedOf(row, row.value));
      stale.expectedComparison.projectRevision += 1;
      expect(await refuse(stale, id)).toBe(m.mainStale);
      const h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), value = await request(row, id, storedOf(row, row.value));
      expect(() => sfxDeliverableEditRequest(row.action, { ...capture, projectName: capture.projectName + ' forged' }, h.project, h.variant, row.value)).toThrow(m.modelStale);
      privateBranch(id).current.sfxDeliverables[peerId].tags.reverse();
      expect(await refuse(value, id)).toBe(m.mainChanged);
    });
  });

  describe('property rules', () => {
    it.each([
      ['edit-sfx-deliverable-start-tick', undefined, [960, 961, 2880]],
      ['edit-sfx-deliverable-end-tick', 73, [0, 1, 72, 73]],
      ['edit-sfx-deliverable-loop-start-sample', undefined, [123, 124, MAX - 1]],
      ['edit-sfx-deliverable-loop-end-sample', 7, [7, 6, 1]],
    ] as const)('%s refuses a value on the wrong side of its captured partner without clamping, in the model and the main process', async (action, start, values) => {
      const row = rowOf(action), m = messagesOf(row), loop = action.includes('loop'), guard = loop ? 1 : 0;
      const id = await preparedFor(row, start === undefined ? undefined : record => { if (loop) record.loopStartSample = start; else record.startTick = start; });
      const h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId);
      for (const value of values) {
        expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, value), String(value)).toThrow(m.modelGuards[guard]);
        expect(await refuse(await request(row, id, value), id), String(value)).toBe(m.mainGuards[guard]);
      }
    });
    it.each(['edit-sfx-deliverable-loop-start-sample', 'edit-sfx-deliverable-loop-end-sample'].flatMap(action => (['none', 'only-start', 'only-end', 'equal', 'reversed'] as const).map(mode => [action, mode] as const)))('%s keeps full originals but refuses unavailable custom loop bounds (%s)', async (action, mode) => {
      const row = rowOf(action), m = messagesOf(row), id = await prepared(), record = privateBranch(id).current.sfxDeliverables[targetId];
      if (mode === 'none') { delete record.loopStartSample; delete record.loopEndSample; } else if (mode === 'only-start') delete record.loopEndSample; else if (mode === 'only-end') delete record.loopStartSample; else if (mode === 'equal') record.loopEndSample = record.loopStartSample; else record.loopEndSample = 0;
      const h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), value = await request(row, id, 7);
      expect(capture.context).toEqual(originals(await branchOf(id))); expect(capture.deliverable).toEqual(record); expect(HumanVariantRequestSchema.safeParse(value).success).toBe(true);
      expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, 7)).toThrow(m.modelGuards[0]);
      expect(await refuse(value, id)).toBe(m.mainGuards[0]);
    });
    it('refuses a tail edit for a seamless-loop deliverable in the model and the main process', async () => {
      const row = rowOf('edit-sfx-deliverable-tail'), m = messagesOf(row), id = await preparedFor(row, record => { record.seamlessLoop = true; });
      const h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId);
      expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, 30000)).toThrow(m.modelGuards[0]);
      expect(await refuse(await request(row, id, 30000), id)).toBe(m.mainGuards[0]);
    });
    it('turns a seamless loop off, keeping its stored tail and custom loop points', async () => {
      const row = rowOf('edit-sfx-deliverable-seamless-loop'), id = await preparedFor(row, record => { record.seamlessLoop = true; }), h = await local(id), before = (await branchOf(id)).sfxDeliverables[targetId];
      const packet = sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), h.project, h.variant, false);
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, { seamlessLoop: false }));
    });
    it('accepts the smallest Loop end frame, 1, after a captured Loop start frame of 0', async () => {
      const row = rowOf('edit-sfx-deliverable-loop-end-sample'), id = await preparedFor(row, record => { record.loopStartSample = 0; }), h = await local(id), before = (await branchOf(id)).sfxDeliverables[targetId];
      expect(await projects.manageHumanVariants(sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), h.project, h.variant, 1))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, row.changes(before, 1)));
    });
    it('shows Core-valid empty, padded and comma-bearing tag originals literally while normalizing the proposal', async () => {
      const row = rowOf('edit-sfx-deliverable-tags'), literal = ['', '  spaces  ', 'comma,tag'], id = await preparedFor(row, record => { record.tags = [...literal]; }), h = await local(id), before = (await branchOf(id)).sfxDeliverables[targetId];
      const capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), value = sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, ' spaces , comma , tag ') as Any;
      expect(capture.deliverable.tags).toEqual(literal); expect(value.expectedDeliverable.tags).toEqual(literal); expect(value.tags).toEqual(['spaces', 'comma', 'tag']);
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, { tags: ['spaces', 'comma', 'tag'] }));
    });
    it.each(['wav', 'flac', 'mp3'] as const)('keeps a recorded %s export format while another property changes', async format => {
      const row = rowOf('edit-sfx-deliverable-seed'), id = await preparedFor(row, record => { record.exportFormat = format; }), before = (await branchOf(id)).sfxDeliverables[targetId];
      expect(await projects.manageHumanVariants(await request(row, id, 73))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, row.changes(before, 73)));
    });
  });

  describe('property rules the per-property files pinned', () => {
    /** Builds the row's request in the model from a fresh capture of the target or another deliverable. */
    async function modelPacket(row: Row, id: string, value: unknown, deliverableId = targetId) { const h = await local(id); return sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, deliverableId), h.project, h.variant, value) as Any; }
    it.each([['b, a, a', ['b', 'a', 'a']], ['a, b', ['a', 'b']]] as const)('commits tags %s that only reorder the recorded tags or change how often one repeats', async (raw, tags) => {
      const row = rowOf('edit-sfx-deliverable-tags'), id = await preparedFor(row, record => { record.tags = ['a', 'a', 'b']; }), before = (await branchOf(id)).sfxDeliverables[targetId], packet = await modelPacket(row, id, raw);
      expect(packet.tags).toEqual(tags); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, { tags }));
    });
    it('refuses clearing tags that are already empty, in the model and the main process', async () => {
      const row = rowOf('edit-sfx-deliverable-tags'), m = messagesOf(row), id = await preparedFor(row, record => { record.tags = []; }), h = await local(id);
      expect(() => sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), h.project, h.variant, ' , , ')).toThrow(m.modelGuards.at(-1));
      expect(await refuse(await request(row, id, []), id)).toBe(m.mainGuards.at(-1));
    });
    it('commits the trimmed text when the recorded naming template is padded and the same padded text is proposed', async () => {
      const row = rowOf('edit-sfx-deliverable-naming-template'), id = await preparedFor(row, record => { record.namingTemplate = '  kept_{name}_{index}  '; }), before = (await branchOf(id)).sfxDeliverables[targetId], packet = await modelPacket(row, id, '  kept_{name}_{index}  ');
      expect(packet.expectedDeliverable.namingTemplate).toBe('  kept_{name}_{index}  '); expect(packet.namingTemplate).toBe('kept_{name}_{index}');
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, { namingTemplate: 'kept_{name}_{index}' }));
    });
    it('refuses an unchanged Seamless loop Off, in the model and the main process', async () => {
      const row = rowOf('edit-sfx-deliverable-seamless-loop'), m = messagesOf(row), id = await preparedFor(row, record => { record.seamlessLoop = false; }), h = await local(id);
      expect(() => sfxDeliverableEditRequest(row.action, captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), h.project, h.variant, false)).toThrow(m.modelGuards.at(-1));
      expect(await refuse(await request(row, id, false), id)).toBe(m.mainGuards.at(-1));
    });
    it.each([['edit-sfx-deliverable-start-tick', 73], ['edit-sfx-deliverable-end-tick', 173], ['edit-sfx-deliverable-loop-start-sample', 61], ['edit-sfx-deliverable-loop-end-sample', 2], ['edit-sfx-deliverable-tags', 'new']] as const)('%s commits on a seamless-loop deliverable, where only the tail is blocked', async (action, value) => {
      const row = rowOf(action), id = await preparedFor(row, record => { record.seamlessLoop = true; }), before = (await branchOf(id)).sfxDeliverables[targetId], packet = await modelPacket(row, id, value), stored = storedOf(row, value);
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, row.changes(before, stored)));
    });
    it.each([
      ['edit-sfx-deliverable-start-tick', 'Start 17', (record: Any) => { record.startTick = 17; }, 0],
      ['edit-sfx-deliverable-start-tick', 'End MAX', (record: Any) => { record.endTick = MAX; }, MAX - 1],
      ['edit-sfx-deliverable-end-tick', 'Start MAX - 2', (record: Any) => { record.startTick = MAX - 2; record.endTick = MAX - 1; }, MAX],
      ['edit-sfx-deliverable-loop-end-sample', 'Loop start 1', () => undefined, MAX],
    ] as const)('%s accepts its inclusive limit with %s', async (action, _setupName, setup, value) => {
      const row = rowOf(action), id = await preparedFor(row, setup), before = (await branchOf(id)).sfxDeliverables[targetId], packet = await modelPacket(row, id, value);
      expect(packet[row.key]).toBe(value); expect(packet.expectedDeliverable).toEqual(before);
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables[targetId]).toEqual(committed(before, row.changes(before, value)));
    });
    it.each([
      ['edit-sfx-deliverable-start-tick', 5, 0, 0], ['edit-sfx-deliverable-start-tick', 1, 1, 0], ['edit-sfx-deliverable-start-tick', 960, 960, 959],
      ['edit-sfx-deliverable-end-tick', 5, 0, 4], ['edit-sfx-deliverable-end-tick', 1, 1, 2], ['edit-sfx-deliverable-end-tick', 960, 960, 961],
    ] as const)('%s checks captured Start %s and End %s, not Main, and the main process refuses originals that differ (proposal %s)', async (action, start, end, proposed) => {
      const row = rowOf(action), m = messagesOf(row), id = await prepared(), h = await local(id), review = { ...h.review, comparison: structuredClone(h.review.comparison) } as Any;
      const altered = review.comparison.variantSfxDeliverableEditContext.deliverables.find((original: Any) => original.id === targetId); altered.startTick = start; altered.endTick = end;
      const capture = captureSfxDeliverableDraft(review as VariantReview, h.project, h.variant, targetId), before = structuredClone(capture);
      expect(capture.deliverable).toEqual(altered); expect(main().sfxDeliverables[targetId]).toMatchObject({ startTick: 0, endTick: 960 });
      const value = { action, ...frame(id), expectedComparison: review.comparison.comparisonCapture, expectedSfxDeliverableEdit: structuredClone(capture.context), expectedDeliverable: structuredClone(capture.deliverable), [row.key]: proposed };
      if (action === 'edit-sfx-deliverable-start-tick' ? proposed >= end : proposed <= start) expect(() => sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, proposed)).toThrow(m.modelGuards[0]);
      else expect(sfxDeliverableEditRequest(row.action, capture, h.project, h.variant, proposed)).toEqual(value);
      expect(capture).toEqual(before); expect(await refuse(value, id)).toBe(m.mainChanged);
    });
    it('edits the tail of a non-loop peer while the target is a seamless loop', async () => {
      const row = rowOf('edit-sfx-deliverable-tail'), id = await preparedFor(row, record => { record.seamlessLoop = true; }), before = (await branchOf(id)).sfxDeliverables, packet = await modelPacket(row, id, 73, peerId);
      expect(packet.expectedSfxDeliverableEdit.deliverables[0].seamlessLoop).toBe(true); expect(packet.expectedDeliverable.seamlessLoop).toBe(false);
      expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      expect((await branchOf(id)).sfxDeliverables).toEqual({ ...before, [peerId]: committed(before[peerId], { tailMilliseconds: 73 }) });
    });
  });

  describe('shared steps, on the seed edit', () => {
    const row = () => rowOf('edit-sfx-deliverable-seed');
    it('captures and detaches the full literal originals and produces a detached packet', async () => {
      const id = await prepared(), h = await local(id), captured = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), before = structuredClone(captured), packet = sfxDeliverableEditRequest(row().action, captured, h.project, h.variant, 73) as Any;
      expect(Object.keys(captured).sort()).toEqual(['context', 'deliverable', 'projectName', 'review', 'variantName']); expect(captured.context).toEqual(originals(await branchOf(id))); expect(captured.deliverable).toEqual(captured.context.deliverables[0]);
      expect(packet).toEqual(await request(row(), id, 73)); expect(packet.expectedSfxDeliverableEdit).not.toBe(captured.context); expect(packet.expectedDeliverable).not.toBe(captured.deliverable);
      expect(captured.review.observedProject).toBe(h.project); expect(captured.review.expectedProject).not.toBe(h.review.expectedProject); expect(captured.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);
      packet.expectedSfxDeliverableEdit.deliverables[0].tags.push('packet mutation'); packet.expectedDeliverable.variation.seed++; expect(captured).toEqual(before); expect(h.project.sfxDeliverables).toEqual(main().sfxDeliverables);
    });
    it('changes only the chosen deliverable and keeps Main music and assets through history and reload', async () => {
      const id = await prepared(), value = await request(row(), id, 73), before = await branchOf(id), beforeMain = structuredClone(main()), oldSnapshot = main().variants[id].snapshotAssetId;
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = structuredClone(await branchOf(id));
      expect(after.assets).toEqual(before.assets); expect(main().sfxDeliverables).toEqual(beforeMain.sfxDeliverables); for (const [key, asset] of Object.entries(beforeMain.assets)) expect(main().assets[key]).toEqual(asset);
      const newSnapshot = main().variants[id].snapshotAssetId; expect(newSnapshot).not.toBe(oldSnapshot); expect(Object.keys(main().assets).filter(key => !(key in beforeMain.assets))).toEqual([newSnapshot]);
      const bytes = await snapshotBytes(); (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id); expect((await branchOf(id)).sfxDeliverables).toEqual(after.sfxDeliverables);
      expect((await projects.undo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot); expect((await branchOf(id)).sfxDeliverables).toEqual(before.sfxDeliverables);
      expect((await projects.redo(projectId, HUMAN_ACTOR)).status).toBe('committed'); expect(main().variants[id].snapshotAssetId).toBe(newSnapshot); expect((await branchOf(id)).sfxDeliverables).toEqual(after.sfxDeliverables); expect(await snapshotBytes()).toEqual(bytes);
    });
    it('offers every one of 123 originals, with duplicate literal names, beyond comparison pages', async () => {
      changeStoredMain(project => { for (let index = 0; index < 121; index++) { const record = { ...structuredClone(project.sfxDeliverables[targetId]), ...entityBase('sfx', HUMAN_ACTOR) }; project.sfxDeliverables[record.id] = record; } });
      const id = await prepared(), h = await local(id), last = Object.keys(main().sfxDeliverables).at(-1)!, capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, last);
      expect(capture.context.deliverables).toHaveLength(123); expect(capture.context.deliverables.map(record => record.id)).toEqual(Object.keys(main().sfxDeliverables)); expect(capture.deliverable.id).toBe(last);
      expect(h.review.comparison.sfxChanges).toBeUndefined(); expect((sfxDeliverableEditRequest(row().action, capture, h.project, h.variant, 11) as Any).expectedDeliverable.id).toBe(last);
    });
    it('keeps a maximum literal name and accepts the maximum safe seed', async () => {
      changeStoredMain(project => { project.sfxDeliverables[targetId].name = '界'.repeat(500); });
      const id = await prepared(), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), value = sfxDeliverableEditRequest(row().action, capture, h.project, h.variant, MAX) as Any;
      expect(capture.deliverable.name).toHaveLength(500); expect(value.seed).toBe(MAX); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    });
    it.each(['name', 'id', 'createdAt', 'revision', 'tags', 'variation', 'pitch', 'gain', 'tail', 'loop', 'count', 'seed', 'format'] as const)('refuses a forged full selected deliverable %s', async field => {
      const id = await prepared(), value = await request(row(), id, 73), record = value.expectedDeliverable;
      if (field === 'name') record.name += ' forged'; else if (field === 'id') record.id = peerId; else if (field === 'createdAt') record.createdAt = '2000-01-01T00:00:00.000Z'; else if (field === 'revision') record.revision++; else if (field === 'tags') record.tags.reverse();
      else if (field === 'variation') record.variation.timingRangeMilliseconds++; else if (field === 'pitch') record.variation.pitchRangeSemitones++; else if (field === 'gain') record.variation.gainRangeDb++; else if (field === 'tail') record.tailMilliseconds++;
      else if (field === 'loop') record.loopStartSample = 0; else if (field === 'count') record.variantCount++; else if (field === 'seed') record.variation.seed++; else record.exportFormat = 'mp3';
      await refuse(value, id);
    });
    it.each(['missing', 'duplicate', 'extra', 'missing-field', 'empty-name', 'bad-seed', 'bad-tick', 'bad-count', 'bad-timing', 'bad-loop'] as const)('withholds a malformed complete capture (%s) without Main fallback', async mode => {
      const id = await prepared(), h = await local(id), review = { ...h.review, comparison: structuredClone(h.review.comparison) } as Any, context = review.comparison.variantSfxDeliverableEditContext, record = context.deliverables[0];
      if (mode === 'missing') delete review.comparison.variantSfxDeliverableEditContext; else if (mode === 'duplicate') context.deliverables.push(structuredClone(record)); else if (mode === 'extra') Object.assign(record, { operations: [] }); else if (mode === 'missing-field') delete record.tags; else if (mode === 'empty-name') record.name = '';
      else if (mode === 'bad-seed') record.variation.seed = 0.5; else if (mode === 'bad-tick') record.startTick = -1; else if (mode === 'bad-count') record.variantCount = 0; else if (mode === 'bad-timing') record.variation.timingRangeMilliseconds = 5001; else record.loopStartSample = -1;
      expect(() => captureSfxDeliverableDraft(review as VariantReview, h.project, h.variant, targetId)).toThrow(); expect(main()).toEqual(h.project);
    });
    it('admits an explicit empty capture without inventing targets from Main or read-only changes', async () => {
      const id = await prepared(), h = await local(id), review = { ...h.review, comparison: { ...h.review.comparison, variantSfxDeliverableEditContext: { deliverables: [] } } } as VariantReview;
      expect(sfxDeliverableDraftContext(review, h.project, h.variant)).toEqual({ deliverables: [] }); expect(() => captureSfxDeliverableDraft(review, h.project, h.variant, targetId)).toThrow();
    });
    it.each(['context', 'deliverable', 'projectName', 'variantName', 'comparison', 'private-frame'] as const)('refuses an altered pure capture (%s), keeping the original', async field => {
      const id = await prepared(), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), before = structuredClone(capture);
      const forged = { ...capture, context: structuredClone(capture.context), deliverable: structuredClone(capture.deliverable), review: { ...capture.review, comparison: structuredClone(capture.review.comparison) } } as Any;
      if (field === 'context') forged.context.deliverables[1].tags.push('forged peer'); else if (field === 'deliverable') forged.deliverable.variation.seed++; else if (field === 'projectName') forged.projectName += ' forged'; else if (field === 'variantName') forged.variantName += ' forged';
      else if (field === 'comparison') forged.review.comparison.variantSfxDeliverableEditContext.deliverables[0].name += ' forged'; else Object.assign(forged.review.comparison.comparisonCapture, { operations: [] });
      expect(() => sfxDeliverableEditRequest(row().action, forged as typeof capture, h.project, h.variant, 73)).toThrow(); expect(capture).toEqual(before);
    });
    it.each(['object', 'revision', 'creation', 'status', 'foreign-variant'] as const)('refuses a stale pure owner (%s)', async mode => {
      const id = await prepared(), h = await local(id), capture = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), variant = { ...h.variant };
      if (mode === 'revision') variant.revision++; else if (mode === 'creation') variant.createdAt = '2000-01-01T00:00:00.000Z'; else if (mode === 'status') variant.status = 'discarded'; else if (mode === 'foreign-variant') variant.id = 'foreign_variant';
      expect(() => sfxDeliverableEditRequest(row().action, capture, mode === 'object' ? structuredClone(h.project) : h.project, variant, 73)).toThrow();
    });
    it.each(['target', 'peer', 'Main', 'hash', 'creation', 'discard', 'loop-start', 'loop-end', 'loop-flag'] as const)('rejects current complete comparison drift (%s)', async mode => {
      const id = await prepared(), value = await request(row(), id, 73), current = privateBranch(id).current.sfxDeliverables;
      if (mode === 'target') current[targetId].variation.seed++; else if (mode === 'peer') current[peerId].tags.reverse(); else if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' Main drift'; });
      else if (mode === 'hash') value.expectedComparison.stateSha256 = 'a'.repeat(64); else if (mode === 'creation') value.expectedVariant.createdAt = '2000-01-01T00:00:00.000Z'; else if (mode === 'discard') await projects.manageHumanVariants({ action: 'discard', ...frame(id) });
      else if (mode === 'loop-start') current[targetId].loopStartSample = 2; else if (mode === 'loop-end') current[targetId].loopEndSample = 124; else current[targetId].seamlessLoop = !current[targetId].seamlessLoop;
      await refuse(value, id);
    });
    it.each(['target', 'peer', 'Main'] as const)('rechecks queued complete originals (%s) before effects', async mode => {
      const id = await prepared(), value = await request(row(), id, 73), gate = projects as unknown as { mutateProject: <T>(key: string, action: () => Promise<T>) => Promise<T> };
      let release!: () => void, entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; }), held = gate.mutateProject('branch:' + id, async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); }); await started;
      const pending = projects.manageHumanVariants(value);
      if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' queued drift'; }); else privateBranch(id).current.sfxDeliverables[mode === 'target' ? targetId : peerId].variation.seed++;
      const before = structuredClone(await branchOf(id)), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
      release(); await held;
      expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(await branchOf(id)).toEqual(before); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    });
    it('admits only one simultaneous use of the same complete captured proposal', async () => {
      const id = await prepared(), value = await request(row(), id, 73), results = await Promise.all([projects.manageHumanVariants(value), projects.manageHumanVariants(structuredClone(value))]);
      expect(results.map(result => result.kind === 'edit' ? result.result.status : result.kind).sort()).toEqual(['committed', 'conflict']); expect((await branchOf(id)).sfxDeliverables[targetId].variation.seed).toBe(73);
    });
    it('selects the explicit peer without guessing from Main or changed-only rows', async () => {
      const id = await prepared(), h = await local(id), value = sfxDeliverableEditRequest(row().action, captureSfxDeliverableDraft(h.review, h.project, h.variant, peerId), h.project, h.variant, 13) as Any, before = structuredClone(await branchOf(id));
      expect(value.expectedDeliverable).toEqual(before.sfxDeliverables[peerId]); expect(h.review.comparison.sfxChanges).toBeUndefined();
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const after = await branchOf(id); expect(after.sfxDeliverables[targetId]).toEqual(before.sfxDeliverables[targetId]); expect(after.sfxDeliverables[peerId]).toEqual(committed(before.sfxDeliverables[peerId], row().changes(before.sfxDeliverables[peerId], 13)));
    });
    it.each([MIN - 1, MAX + 1])('rejects an unsafe recorded seed %s in the capture, the model and the main process', async originalSeed => {
      const id = await prepared(), h = await local(id), captured = captureSfxDeliverableDraft(h.review, h.project, h.variant, targetId), before = structuredClone(captured), review = { ...h.review, comparison: structuredClone(h.review.comparison) } as Any;
      review.comparison.variantSfxDeliverableEditContext.deliverables[0].variation.seed = originalSeed; expect(() => captureSfxDeliverableDraft(review as VariantReview, h.project, h.variant, targetId)).toThrow();
      const forged = { ...captured, context: structuredClone(captured.context), deliverable: structuredClone(captured.deliverable) }; forged.context.deliverables[0].variation.seed = originalSeed; forged.deliverable.variation.seed = originalSeed;
      expect(() => sfxDeliverableEditRequest(row().action, forged, h.project, h.variant, 0)).toThrow(); expect(captured).toEqual(before);
      const value = await request(row(), id, 0); value.expectedSfxDeliverableEdit.deliverables[0].variation.seed = originalSeed; value.expectedDeliverable.variation.seed = originalSeed;
      expect(HumanVariantRequestSchema.safeParse(value).success).toBe(false); await refuse(value, id);
    });
  });
});
