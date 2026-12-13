import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ZodError } from 'zod';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type DrumRackPad, type ProjectTransaction } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { DRUM_LAYER_PROPERTY_EDIT_ACTIONS, DRUM_PAD_PROPERTY_EDIT_ACTIONS, type DrumLayerPropertyEditAction, type DrumPadPropertyEditAction } from '../../src/main/human-variant-drum-rack-edits';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureDrumLayerDraft, captureDrumPadDraft, drumLayerEditRequest, drumPadEditRequest, type DrumLayerDraftAction, type DrumLayerDraftCapture, type DrumPadDraftAction, type DrumPadDraftCapture } from '../../src/renderer/variant-drum-rack-drafts';

// The six property edits of a recorded Drum Rack pad or one of its velocity layers share two handlers and two draft
// models, driven by tables. Each row below checks one edit's own values, messages, operation, label and stored result
// in both layers; the shared steps run once per handler, through its tuning edit. The cases come from the per-property
// files this suite replaced.

type Any = Record<string, any>;
type Pad = DrumRackPad;
type Layer = NonNullable<Pad['velocityLayers']>[number];
type Rack = { pads: Pad[] };
/** Changes Main's recorded project before the variant is branched. */
type Setup = (project: AIMuseProject) => void;
interface Case { title: string; value: unknown; setup?: Setup; padNote?: number; layerIndex?: number }
interface Row {
  action: DrumPadPropertyEditAction | DrumLayerPropertyEditAction;
  /** A pad's own setting, edited by the pad handler, or one velocity layer's, edited by the layer handler. */
  kind: 'pad' | 'layer';
  /** The request's value key, and the key of its captured device and owner context. */
  key: string; contextKey: string;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** The original handler's and draft's own refusals. */
  messages: { stale: string; changed: string; unchanged: string; invalid: string; modelStale: string };
  /** A changed value the recorded pad or layer accepts. */
  next(target: Any): unknown;
  /** The selected pad or layer after the edit, as Main must store it. */
  stored(target: Any, value: any): Any;
  /** Values committed exactly, each on its own branch after its setup of Main. */
  commits: Case[];
  /** Values the request schema refuses before anything else. */
  malformed: [string, unknown][];
  /** A recorded value and the same proposal: both layers refuse it as unchanged. */
  unchanged: Case[];
  /** Values the schema admits but the saved pad and its layers do not: both layers refuse them as invalid. */
  invalid: Case[];
}

const INVALID_REQUEST = 'Invalid named-variant request.';
/** Main's and the draft's refusals of a pad or layer that is missing or cannot be edited, by handler. */
const SLOT = { pad: 'Choose one captured configured Drum Rack and its original recorded pad note on the declared owner.', layer: 'Choose one captured configured Drum Rack and its original recorded pad note and velocity-layer position on the declared owner.' };
const CAPTURE_SLOT = { pad: 'Choose one original configured Drum Rack and recorded pad note on its declared owner.', layer: 'Choose one original configured Drum Rack and recorded pad note and velocity-layer position on its declared owner.' };
const COMMITTED = { kind: 'edit', result: { status: 'committed' } };
const exactly = (message: string) => new RegExp('^' + message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');

const rackOf = (project: AIMuseProject) => Object.values(project.devices).find(device => device.builtinKind === 'drum-rack')!.drumRack!;
const padAt = (project: AIMuseProject, note = 36) => rackOf(project).pads.find(pad => pad.note === note)!;
const layerAt = (project: AIMuseProject, index = 1, note = 36) => padAt(project, note).velocityLayers![index];
const assign = (target: Any, fields: Any) => { for (const [key, value] of Object.entries(fields)) if (value === undefined) delete target[key]; else target[key] = value; };
/** Sets fields of a recorded pad, note 36 by default; undefined removes the field. */
const setPad = (fields: Partial<Record<keyof Pad, unknown>>, note = 36): Setup => project => assign(padAt(project, note), fields);
/** Sets fields of one velocity layer of pad 36, position 1 by default; undefined removes the field. */
const setLayer = (fields: Partial<Record<keyof Layer, unknown>>, index = 1): Setup => project => assign(layerAt(project, index), fields);
/** Sets fields of every velocity layer of pad 36. */
const setLayers = (fields: Partial<Record<keyof Layer, unknown>>): Setup => project => { for (const target of padAt(project).velocityLayers!) assign(target, fields); };
const all = (...setups: Setup[]): Setup => project => { for (const setup of setups) setup(project); };
/** Gives a peer pad, which records no layers, a copy of pad 36's eight layers. */
const layersOn = (note: number): Setup => project => { padAt(project, note).velocityLayers = structuredClone(padAt(project).velocityLayers); };
const finiteNumber = (below: number, above: number, aboveFraction: number): [string, unknown][] => [['missing', undefined], ['null', null], ['string', '0.75'], ['below the limit', below], ['above the limit', above], ['fraction above the limit', aboveFraction], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['positive infinity', Infinity], ['negative infinity', -Infinity]];
/** Every velocity layer of pad 36 tuned a quarter against the direction of the proposed pad tuning, and one of them, when given, a quarter with it. */
const opposedLayers = (value: number, index?: number) => all(setLayers({ tuneSemitones: value > 0 ? -.25 : .25 }), ...(index === undefined ? [] : [setLayer({ tuneSemitones: value > 0 ? .25 : -.25 }, index)]));

/** The old layer-name file's proposal: raw outer spaces, literal markup and an emoji, stored exactly. */
const LAYER_NAME_PROPOSAL = ' Fresh <img src=x> &🙂 ';

const PAD_TUNE: Row = {
  action: 'edit-drum-pad-tune', kind: 'pad', key: 'tuneSemitones', contextKey: 'expectedDrumPadTuneEdit',
  label: 'Edit variant Drum Rack pad tuning: ', operationId: 'human-variant-drum-pad-tune-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad tuning.',
    unchanged: 'Change the recorded Drum Rack pad tuning before submitting this edit.',
    invalid: 'Keep pad tuning and every pad plus layer tuning within -48 to 48 semitones.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note before editing its tuning.',
  },
  next: pad => (pad.tuneSemitones ?? 0) === 48 ? 47.75 : (pad.tuneSemitones ?? 0) + .25,
  stored: (pad, value) => ({ ...pad, tuneSemitones: value }),
  commits: [
    ...[-48, -47.999999, 0, .1234567890123456, 1.75, 47.75].map(value => ({ title: 'exact ' + value + ' beside eight layers tuned .25', value })),
    ...[-48, 48].flatMap(value => ([['absent layers', setPad({ velocityLayers: undefined })], ['empty layers', setPad({ velocityLayers: [] })], ['absent layer tuning', setLayers({ tuneSemitones: undefined })]] as const)
      .map(([mode, setup]) => ({ title: 'boundary ' + value + ' with ' + mode, value, setup }))),
    ...[-48, 48].map(value => ({ title: 'combined boundary ' + value + ' beside eight opposite layers', value, setup: opposedLayers(value) })),
  ],
  malformed: finiteNumber(-49, 49, 48.01),
  unchanged: [
    ...[-48, 0, 47.75].map(value => ({ title: 'saved ' + value, value, setup: setPad({ tuneSemitones: value }) })),
    { title: 'the effective zero of an absent tuning', value: 0, setup: setPad({ tuneSemitones: undefined }) },
    ...[-48, 48].map(value => ({ title: 'saved boundary ' + value + ' beside opposite layers', value, setup: all(setPad({ tuneSemitones: value }), opposedLayers(value)) })),
  ],
  invalid: [-48, -47.7500001, 47.7500001, 48].flatMap(value => [0, 7].map(index => ({ title: 'combined overflow ' + value + ' from layer ' + index, value, setup: opposedLayers(value, index) }))),
};

const PAD_CHOKE: Row = {
  action: 'edit-drum-pad-choke', kind: 'pad', key: 'chokeGroup', contextKey: 'expectedDrumPadChokeEdit',
  label: 'Edit variant Drum Rack pad choke group: ', operationId: 'human-variant-drum-pad-choke-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad choke group.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad choke group.',
    unchanged: 'Change the recorded Drum Rack pad choke group before submitting this edit.',
    invalid: 'Keep the pad choke group an integer from 0 through 16.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note before editing its choke group.',
  },
  next: pad => (pad.chokeGroup ?? 0) === 16 ? 15 : (pad.chokeGroup ?? 0) + 1,
  stored: (pad, value) => ({ ...pad, chokeGroup: value }),
  commits: [
    ...Array.from({ length: 17 }, (_, value) => value).filter(value => value !== 3).map(value => ({ title: 'exact ' + value + ' beside eight layers and unsorted peer notes', value })),
    { title: 'on peer pad 0, which records no choke group', value: 5, padNote: 0 },
    { title: 'exact 4 from the explicit zero of peer pad 127', value: 4, padNote: 127 },
  ],
  malformed: [...finiteNumber(-1, 17, 16.01), ['fraction', .5], ['upper fraction', 15.5]],
  unchanged: [
    ...[0, 3, 16].map(value => ({ title: 'saved ' + value, value, setup: setPad({ chokeGroup: value }) })),
    { title: 'the effective zero of an absent choke group', value: 0, setup: setPad({ chokeGroup: undefined }) },
  ],
  // The request schema's integers 0 to 16 are the saved pad's own limits, and nothing else in the device reads the choke group.
  invalid: [],
};

const PAD_GAIN: Row = {
  action: 'edit-drum-pad-gain', kind: 'pad', key: 'gainDb', contextKey: 'expectedDrumPadGainEdit',
  label: 'Edit variant Drum Rack pad gain: ', operationId: 'human-variant-drum-pad-gain-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad gain.',
    unchanged: 'Change the recorded Drum Rack pad gain before submitting this edit.',
    invalid: 'Keep the pad gain within the canonical limits from -48 to 12 dB.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note before editing its gain.',
  },
  next: pad => (pad.gainDb ?? 0) === 12 ? 11.75 : (pad.gainDb ?? 0) + .25,
  stored: (pad, value) => ({ ...pad, gainDb: value }),
  commits: [
    ...[-48, -47.999999, 0, .1234567890123456, 1.75, 12].map(value => ({ title: 'exact ' + value + ' beside eight layers and unsorted peer notes', value })),
    { title: 'on peer pad 0, which records no gain', value: .75, padNote: 0 },
    { title: 'on peer pad 127', value: -1.75, padNote: 127 },
  ],
  malformed: finiteNumber(-49, 13, 12.01),
  unchanged: [
    ...[-48, 0, 12].map(value => ({ title: 'saved ' + value, value, setup: setPad({ gainDb: value }) })),
    { title: 'the effective zero of an absent gain', value: 0, setup: setPad({ gainDb: undefined }) },
  ],
  // The request schema already refuses every gain the saved pad would: no pad, rack or device rule reads the pad gain.
  invalid: [],
};

const LAYER_TUNE: Row = {
  action: 'edit-drum-layer-tune', kind: 'layer', key: 'tuneSemitones', contextKey: 'expectedDrumLayerTuneEdit',
  label: 'Edit variant Drum Rack velocity-layer tuning: ', operationId: 'human-variant-drum-layer-tune-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer tuning.',
    unchanged: 'Change the recorded Drum Rack velocity-layer tuning before submitting this edit.',
    invalid: 'Keep the velocity-layer tuning within the canonical limits from -48 to 48 semitones and every pad plus layer tuning sum within ±48.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its tuning.',
  },
  next: layer => (layer.tuneSemitones ?? 0) === 48 ? 47.75 : (layer.tuneSemitones ?? 0) + .5,
  stored: (layer, value) => ({ ...layer, tuneSemitones: value }),
  commits: [
    ...[-48, -47.999999, 0, .1234567890123456, 1.75, 48].map(value => ({ title: 'exact ' + value + ' on a pad tuned 0', value, setup: setPad({ tuneSemitones: 0 }) })),
    ...([[12, 36], [-12, -36], [12, 35.999999], [-12, -35.999999], [48, 0], [-48, 0]] as const).map(([padTune, value]) => ({ title: 'pad ' + padTune + ' plus layer ' + value, value,
      setup: all(setPad({ tuneSemitones: padTune }), setLayers({ tuneSemitones: 0 }), setLayer({ tuneSemitones: value === 0 ? (padTune > 0 ? -.25 : .25) : 0 })) })),
    ...[-48, 48].map(value => ({ title: 'boundary ' + value + ' on a pad without tuning', value, setup: setPad({ tuneSemitones: undefined }) })),
    ...[-12, 12].map(padTune => ({ title: 'beside a peer layer at combined ' + (padTune < 0 ? -48 : 48), value: .25, setup: all(setPad({ tuneSemitones: padTune }), setLayers({ tuneSemitones: 0 }), setLayer({ tuneSemitones: padTune < 0 ? -36 : 36 }, 7)) })),
  ],
  malformed: finiteNumber(-49, 49, 48.01),
  unchanged: [
    ...[-48, 0, 48].map(value => ({ title: 'saved ' + value, value, setup: all(setPad({ tuneSemitones: 0 }), setLayer({ tuneSemitones: value })) })),
    { title: 'the effective zero of an absent tuning', value: 0, setup: setLayer({ tuneSemitones: undefined }) },
  ],
  invalid: ([[12, 36.000001], [-12, -36.000001], [48, .25], [-48, -.25], [.5, 48], [-.5, -48]] as const).map(([padTune, value]) => ({ title: value + ' past pad ' + padTune, value, setup: all(setPad({ tuneSemitones: padTune }), setLayers({ tuneSemitones: 0 })) })),
};

const LAYER_NAME: Row = {
  action: 'edit-drum-layer-name', kind: 'layer', key: 'name', contextKey: 'expectedDrumLayerNameEdit',
  label: 'Edit variant Drum Rack velocity-layer name: ', operationId: 'human-variant-drum-layer-name-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer name.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer name.',
    unchanged: 'Change the recorded Drum Rack velocity-layer name before submitting this edit.',
    invalid: 'Use a layer name of at most 80 characters with non-whitespace text, or exact empty text to clear the name.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its name.',
  },
  next: layer => layer.name === LAYER_NAME_PROPOSAL ? 'Other recorded layer' : LAYER_NAME_PROPOSAL,
  // Exact empty text deletes the optional name; any other text is stored exactly as given, untrimmed.
  stored: (layer, value) => { const next = { ...layer }; if (value === '') delete next.name; else next.name = value; return next; },
  commits: [
    { title: 'the default proposal, with raw outer spaces, markup and an emoji', value: LAYER_NAME_PROPOSAL },
    { title: 'exact empty text, clearing the recorded name', value: '' },
    { title: 'one character', value: 'A' },
    { title: 'raw outer spaces', value: '  Literal layer  ' },
    { title: 'literal markup', value: '<img src=x> &🙂' },
    { title: 'an inner line break', value: 'First\nSecond' },
    { title: '80 ASCII characters', value: 'x'.repeat(80) },
    { title: '40 emoji, 80 UTF-16 code units', value: '🙂'.repeat(40) },
    { title: 'numeric text', value: '0' },
    { title: 'quotes and markup punctuation', value: '<>&"\'' },
    { title: 'a combining accent', value: 'e\u0301 layer' },
    { title: 'outer spaces around the saved name, untrimmed', value: ' Original ', setup: setLayer({ name: 'Original' }) },
    { title: 'exact text over an absent name', value: LAYER_NAME_PROPOSAL, setup: setLayer({ name: undefined }) },
    { title: 'exact text when no layer has a name', value: LAYER_NAME_PROPOSAL, setup: setLayers({ name: undefined }) },
    { title: 'on a layer of peer pad 0', value: LAYER_NAME_PROPOSAL, padNote: 0, setup: layersOn(0) },
  ],
  malformed: [['missing', undefined], ['null', null], ['number', .75], ['spaces only', '   '], ['a line break and a tab only', '\n\t'], ['81 ASCII characters', 'x'.repeat(81)], ['41 emoji, 82 UTF-16 code units', '🙂'.repeat(41)],
    ['true', true], ['false', false], ['object', {}], ['array', []], ['NaN', NaN], ['infinity', Infinity]],
  unchanged: [
    ...['A', ' Raw <img src=x> &🙂 ', 'x'.repeat(80)].map(value => ({ title: 'saved ' + JSON.stringify(value), value, setup: setLayer({ name: value }) })),
    { title: 'exact empty text on an absent name', value: '', setup: setLayer({ name: undefined }) },
  ],
  // The request schema already refuses whitespace-only and over-long text, the only names a saved layer refuses, so no admitted name is invalid.
  invalid: [],
};

const LAYER_GAIN: Row = {
  action: 'edit-drum-layer-gain', kind: 'layer', key: 'gainDb', contextKey: 'expectedDrumLayerGainEdit',
  label: 'Edit variant Drum Rack velocity-layer gain: ', operationId: 'human-variant-drum-layer-gain-edit',
  messages: {
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer gain.',
    unchanged: 'Change the recorded Drum Rack velocity-layer gain before submitting this edit.',
    invalid: 'Keep the velocity-layer gain within the canonical limits from -48 to 12 dB.',
    modelStale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its gain.',
  },
  next: layer => (layer.gainDb ?? 0) === 12 ? 11.75 : (layer.gainDb ?? 0) + .5,
  stored: (layer, value) => ({ ...layer, gainDb: value }),
  commits: [
    ...[-48, -47.999999, 0, .1234567890123456, 1.75, 12].map(value => ({ title: 'exact ' + value + ' with eight layers and unsorted peer notes', value })),
    { title: 'absent gain on all eight layers', value: .75, setup: setLayers({ gainDb: undefined }) },
    { title: 'on a layer of peer pad 0', value: .75, padNote: 0, setup: layersOn(0) },
  ],
  malformed: finiteNumber(-49, 13, 12.01),
  unchanged: [
    ...[-48, 0, 12].map(value => ({ title: 'saved ' + value, value, setup: setLayer({ gainDb: value }) })),
    { title: 'the effective zero of an absent gain', value: 0, setup: setLayer({ gainDb: undefined }) },
  ],
  // The request schema's -48 to 12 dB is the saved layer gain's own range, and no other saved field limits a layer gain.
  invalid: [],
};

const ROWS: Row[] = [PAD_TUNE, PAD_CHOKE, PAD_GAIN, LAYER_NAME, LAYER_TUNE, LAYER_GAIN];
const EXTRA_KEYS = [...new Set(['actor', 'transaction', 'operations', 'device', 'changes', 'drumRack', 'assetId', 'pads', 'velocityLayers', 'note', 'nameOverride', ...ROWS.flatMap(row => [row.key, row.contextKey])])];
/** Recorded pad and layer fields that may be absent: an edit keeps each absent. */
/** The recorded field each row edits, by its name in ABSENT. */
const OWN_FIELD: Record<string, string> = { 'edit-drum-pad-tune': 'pad tuning', 'edit-drum-pad-gain': 'pad gain', 'edit-drum-pad-choke': 'choke group', 'edit-drum-layer-tune': 'layer tuning', 'edit-drum-layer-gain': 'layer gain', 'edit-drum-layer-name': 'layer name' };
const ABSENT: [string, Setup][] = [['pad tuning', setPad({ tuneSemitones: undefined })], ['pad gain', setPad({ gainDb: undefined })], ['choke group', setPad({ chokeGroup: undefined })], ['velocity layers', setPad({ velocityLayers: undefined })], ['empty velocity layers', setPad({ velocityLayers: [] })],
  ['layer name', setLayers({ name: undefined })], ['layer gain', setLayers({ gainDb: undefined })], ['layer tuning', setLayers({ tuneSemitones: undefined })]];

describe('variant Drum Rack pad and velocity-layer property edits', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let originalPad: Pad, pristine: AIMuseProject;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_RACK_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-rack-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'utility', name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    const peerDeviceId = createId('device'); project.devices[peerDeviceId] = { ...structuredClone(project.devices[deviceId]), id: peerDeviceId, name: 'Retained peer device' }; owner.deviceIds.unshift(peerDeviceId);
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    routeId = createId('sidechain'); peerRouteId = createId('sidechain');
    project.sidechains[routeId] = { ...entity(routeId), revision: 3, createdBy: 'recorded-route-creator', updatedBy: 'recorded-route-editor', sourceTrackId: child.id, destinationDeviceId: deviceId, busIndex: 1, enabled: false };
    project.sidechains[peerRouteId] = { ...entity(peerRouteId), sourceTrackId: master.id, destinationDeviceId: peerDeviceId, busIndex: 0, enabled: true };
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Buffer.from('Retained input bytes remain exact.'));
    const stateBytes = await readFile(sourceFile), stateAssetId = createId('asset'); project.assets[stateAssetId] = { ...entity(stateAssetId), kind: 'plugin-state', name: 'Recorded state bytes', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: sourceFile };
    project.devices[deviceId].stateAssetId = stateAssetId; project.devices[deviceId].presetName = 'Literal saved preset <img src=x>'; project.devices[deviceId].vendor = 'Recorded vendor'; project.devices[deviceId].latencySamples = 32;
    const baseAssetId = createId('asset'), layerAssetId = createId('asset'), peerAssetId = createId('asset');
    for (const [id, name] of [[baseAssetId, 'Recorded pad base WAV'], [layerAssetId, 'Recorded pad layer WAV'], [peerAssetId, 'Retained peer pad WAV']]) project.assets[id] = { ...project.assets[stateAssetId], id, kind: 'audio', name, mimeType: 'audio/wav', sampleRate: 48000, channels: 2, durationSamples: 4096 };
    project.devices[deviceId].builtinKind = 'drum-rack';
    project.devices[deviceId].drumRack = { pads: [{ note: 127, assetId: peerAssetId, gainDb: -2, tuneSemitones: -.5, chokeGroup: 0 },
      { note: 36, assetId: baseAssetId, gainDb: .5, tuneSemitones: .5, chokeGroup: 3, velocityLayers: Array.from({ length: 8 }, (_, index) => ({ assetId: layerAssetId, name: 'Literal <img src=x> layer ' + index, lower: index / 8, upper: (index + 1) / 8, gainDb: index * .25, tuneSemitones: .25 })) },
      { note: 0, assetId: peerAssetId }] };
    originalPad = structuredClone(padAt(project)); pristine = structuredClone(project);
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
  function changeStoredMain(change: Setup) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  /** Starts Main again from the fixture, then applies a case's setup. */
  function reset(setup?: Setup) { const project = structuredClone(pristine); setup?.(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'Recorded device proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeBranch(id: string, change: Setup) { const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph; }
  /** The raw request a caller would send after Compare, proposing the row's next value unless one is given. */
  async function request(row: Row, id: string, value?: unknown, padNote = 36, layerIndex = 1, targetDeviceId = deviceId): Promise<Any> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(candidate => candidate.id === targetDeviceId)!, recorded = device.drumRack?.pads.find(candidate => candidate.note === padNote) ?? originalPad;
    const packet: Any = { action: row.action, ...frame(id), expectedComparison: comparison.comparisonCapture, [row.contextKey]: structuredClone(context), expectedDevice: structuredClone(device), padNote, expectedPad: structuredClone(recorded) };
    if (row.kind === 'pad') return { ...packet, [row.key]: value === undefined ? row.next(recorded) : value };
    const recordedLayer = recorded.velocityLayers?.[layerIndex] ?? originalPad.velocityLayers![1];
    return { ...packet, layerIndex, expectedLayer: structuredClone(recordedLayer), [row.key]: value === undefined ? row.next(recordedLayer) : value };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  type Local = Awaited<ReturnType<typeof local>>;
  /** The row's draft capture of one pad, or of one of its layers, exactly as given. */
  const captureAt = (row: Row, l: Local, padNote: number, layerIndex: number): Any => row.kind === 'pad'
    ? captureDrumPadDraft(row.action as DrumPadDraftAction, l.review, l.project, l.variant, deviceId, padNote)
    : captureDrumLayerDraft(row.action as DrumLayerDraftAction, l.review, l.project, l.variant, deviceId, padNote, layerIndex);
  const capture = (row: Row, l: Local, padNote = 36, layerIndex = 1) => captureAt(row, l, padNote, layerIndex);
  const produce = (row: Row, captured: Any, l: Pick<Local, 'project' | 'variant'>, value: unknown): Any => row.kind === 'pad'
    ? drumPadEditRequest(row.action as DrumPadDraftAction, captured as DrumPadDraftCapture, l.project, l.variant, value)
    : drumLayerEditRequest(row.action as DrumLayerDraftAction, captured as DrumLayerDraftCapture, l.project, l.variant, value);
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  /** Expects a conflict with no effect at all, not even an inserted undefined field, and returns its message. */
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toStrictEqual(before); expect(await projects.getBranch(id)).toStrictEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  /** The recorded rack after the row's edit of one pad, or of one of its layers: every other pad, layer and field stays. */
  const edited = (row: Row, rack: Rack, value: unknown, padNote = 36, layerIndex = 1): Rack => ({ ...rack, pads: rack.pads.map(recorded => recorded.note !== padNote ? recorded
    : row.kind === 'pad' ? row.stored(recorded, value) as Pad : { ...recorded, velocityLayers: recorded.velocityLayers!.map((target, index) => index === layerIndex ? row.stored(target, value) as Layer : target) }) });
  /** Every record stays exact except the target device, whose selected pad or layer becomes the row's stored result. */
  function preserved(before: AIMuseProject, after: AIMuseProject, row: Row, value: unknown, padNote = 36, layerIndex = 1, title = '') {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key], title + ' ' + key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[deviceId];
    original.drumRack = edited(row, original.drumRack!, value, padNote, layerIndex); original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices, title).toEqual(devices);
  }
  const target = (row: Row): 'expectedPad' | 'expectedLayer' => row.kind === 'pad' ? 'expectedPad' : 'expectedLayer';

  it('covers every table-driven Drum Rack pad and velocity-layer property edit exactly once', () => {
    expect(ROWS.map(row => row.action).sort()).toEqual([...DRUM_PAD_PROPERTY_EDIT_ACTIONS, ...DRUM_LAYER_PROPERTY_EDIT_ACTIONS].sort());
    for (const row of ROWS) expect(row.kind, row.action).toBe((DRUM_PAD_PROPERTY_EDIT_ACTIONS as readonly string[]).includes(row.action) ? 'pad' : 'layer');
  });

  describe.each(ROWS.map(row => [row.action, row] as const))('%s', (_action, row) => {
    it('admits only its own strict packet', async () => {
      const id = await prepared(), value = await request(row, id);
      expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
      expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', row.contextKey, 'expectedDevice', 'padNote', 'expectedPad', ...(row.kind === 'layer' ? ['layerIndex', 'expectedLayer'] : []), row.key].sort());
    });
    it('commits one HUMAN device update with its own operation, label and exact history', async () => {
      const id = await prepared(), before = (await projects.getBranch(id))!, mainBefore = structuredClone(main()), bytes = await snapshotBytes(), value = await request(row, id);
      const dispatcher = projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
      vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED);
      const after = (await projects.getBranch(id))!; preserved(before, after, row, value[row.key]);
      expect(applied).toHaveBeenCalledTimes(1); const [appliedId, tx, actor, observed] = applied.mock.calls[0];
      expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId.startsWith(row.operationId + '_')).toBe(true);
      expect(tx.label).toBe(row.label + 'Recorded device proposal'); expect(tx.checkpointPolicy).toBe('none');
      const original = before.devices[deviceId];
      expect(tx.operations).toEqual([{ kind: 'device.update', deviceId, changes: { drumRack: edited(row, original.drumRack!, value[row.key]) }, expectedRevision: original.revision, expectedDeviceCreatedAt: original.createdAt }]);
      expect(observed).toEqual(value);
      for (const field of ['tracks', 'devices', 'automationLanes', 'sidechains', 'lyrics', 'settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
      const snapshotId = main().variants[id].snapshotAssetId!, added = Object.keys(main().assets).filter(key => !Object.hasOwn(mainBefore.assets, key)); expect(added).toEqual([snapshotId]); expect(main().assets).toEqual({ ...mainBefore.assets, [snapshotId]: main().assets[snapshotId] });
      for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
      await projects.undo(projectId); const restored = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(restored[key]).toEqual(before[key]);
      await projects.redo(projectId); const redone = (await projects.getBranch(id))!; for (const key of ['devices', 'tracks', 'automationLanes', 'sidechains', 'assets'] as const) expect(redone[key]).toEqual(after[key]);
    });
    it('commits every supported value exactly, through the draft and Main', async () => {
      for (const item of row.commits) {
        reset(item.setup); const padNote = item.padNote ?? 36, layerIndex = item.layerIndex ?? 1, id = await prepared(), before = (await projects.getBranch(id))!, l = await local(id);
        const captured = capture(row, l, padNote, layerIndex), saved = structuredClone(captured), packet = produce(row, captured, l, item.value);
        expect(Object.is(packet[row.key], item.value), item.title).toBe(true);
        expect(packet, item.title).toEqual(common.HumanVariantRequestSchema.parse(await request(row, id, item.value, padNote, layerIndex)));
        expect(captured, item.title).toEqual(saved);
        expect(await projects.manageHumanVariants(packet), item.title).toMatchObject(COMMITTED);
        preserved(before, (await projects.getBranch(id))!, row, item.value, padNote, layerIndex, item.title);
      }
    });
    it('refuses every malformed value in Main and in the draft', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      for (const [title, bad] of row.malformed) {
        const packet = { ...value, [row.key]: bad };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false);
        expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => produce(row, captured, l, bad), title).toThrow(ZodError);
      }
    });
    it('refuses an unchanged value in Main and in the draft with its own message', async () => {
      for (const item of row.unchanged) {
        reset(item.setup); const padNote = item.padNote ?? 36, layerIndex = item.layerIndex ?? 1, id = await prepared(), value = await request(row, id, item.value, padNote, layerIndex);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true);
        expect(await refuse(value, id), item.title).toBe(row.messages.unchanged);
        const l = await local(id), captured = capture(row, l, padNote, layerIndex);
        expect(() => produce(row, captured, l, item.value), item.title).toThrow(exactly(row.messages.unchanged));
      }
    });
    if (row.invalid.length) it('refuses a value the saved pad and its layers do not allow, in Main and in the draft with its own message', async () => {
      for (const item of row.invalid) {
        reset(item.setup); const padNote = item.padNote ?? 36, layerIndex = item.layerIndex ?? 1, id = await prepared(), value = await request(row, id, item.value, padNote, layerIndex);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true);
        expect(await refuse(value, id), item.title).toBe(row.messages.invalid);
        const l = await local(id), captured = capture(row, l, padNote, layerIndex);
        expect(() => produce(row, captured, l, item.value), item.title).toThrow(exactly(row.messages.invalid));
      }
    });
    it('refuses a stale comparison, a changed original, a stale draft and changed content with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), stale = structuredClone(value);
      stale.expectedComparison.projectRevision += 1; expect(await refuse(stale, id), 'stale comparison').toBe(row.messages.stale);
      const altered = structuredClone(value); altered[target(row)] = row.stored(altered[target(row)], value[row.key]);
      expect(await refuse(altered, id), 'changed original').toBe(SLOT[row.kind]);
      const l = await local(id), captured = capture(row, l), recorded = row.kind === 'pad' ? 'pad' : 'layer';
      // Shallow copies: the draft also checks that its review still observes this very project.
      expect(() => produce(row, { ...captured, projectName: 'Another project' }, l, value[row.key]), 'renamed project').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, [recorded]: row.stored(structuredClone(captured[recorded]), value[row.key]) }, l, value[row.key]), 'changed draft original').toThrow(exactly(row.messages.modelStale));
      // The branch already holds exactly the proposed value: drift is still reported as drift, before the unchanged check.
      changeBranch(id, project => { const device = project.devices[deviceId]; device.drumRack = edited(row, device.drumRack!, value[row.key]); });
      expect(await refuse(value, id), 'changed content').toBe(row.messages.changed);
    });
    it('refuses caller-owned keys and requires every captured field', async () => {
      const id = await prepared(), value = await request(row, id);
      const keys = [...EXTRA_KEYS, ...(row.kind === 'pad' ? ['layerIndex', 'expectedLayer'] : [])].filter(field => field !== row.key && field !== row.contextKey);
      const extras = Object.fromEntries(keys.map(field => [field, field === 'actor' ? { kind: 'ai', id: 'fixture-ai' } : field === 'operations' ? [{ kind: 'device.delete', deviceId }] : { note: 0 }]));
      const injected = withRejectedAuthority(value, extras);
      expect(await refuse(injected, id)).toBe(INVALID_REQUEST);
      for (const field of ['action', 'expectedProject', 'expectedVariant', 'expectedComparison', row.contextKey, 'expectedDevice', 'padNote', 'expectedPad', ...(row.kind === 'layer' ? ['layerIndex', 'expectedLayer'] : []), row.key]) {
        const packet = { ...value }; delete packet[field];
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, field).toBe(false); expect(await refuse(packet, id), field).toBe(INVALID_REQUEST);
      }
    });
    it('refuses an ineligible owner, a missing pad or layer and a device that is not the built-in Drum Rack, in Main and in the draft', async () => {
      const refusals: [string, Setup][] = [['folder owner', project => { project.tracks[ownerId].kind = 'folder'; }], ['midi owner', project => { project.tracks[ownerId].kind = 'midi'; }],
        ['missing pad', project => { const rack = project.devices[deviceId].drumRack!; rack.pads = rack.pads.filter(pad => pad.note !== 36); }],
        ...(row.kind === 'layer' ? [['missing layer', project => { padAt(project).velocityLayers!.splice(1); }] as [string, Setup]] : []),
        // A device that keeps its Drum Rack settings is still refused when it is not the built-in Drum Rack.
        ['wrong built-in kind', project => { project.devices[deviceId].builtinKind = 'utility'; }], ['plug-in format', project => { const device = project.devices[deviceId]; device.format = 'vst3'; delete device.builtinKind; }]];
      for (const [label, change] of refusals) {
        const id = await prepared(); changeBranch(id, change);
        expect(await refuse(await request(row, id), id), label).toBe(SLOT[row.kind]);
        const l = await local(id); expect(() => capture(row, l), label).toThrow(exactly(CAPTURE_SLOT[row.kind]));
      }
    });
    it('commits beside every other absent optional pad and layer field, keeping each absent', async () => {
      for (const [mode, setup] of ABSENT.filter(([mode]) => mode !== OWN_FIELD[row.action] && (row.kind === 'pad' || !mode.includes('velocity layers')))) {
        reset(setup); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id);
        expect(await projects.manageHumanVariants(value), mode).toMatchObject(COMMITTED); preserved(before, (await projects.getBranch(id))!, row, value[row.key], 36, 1, mode);
      }
    });
    it('refuses a supplied pad or layer original with an unknown field or without a required one, in Main and in the draft', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), originals = row.kind === 'pad' ? [['expectedPad', 'pad']] as const : [['expectedPad', 'pad'], ['expectedLayer', 'layer']] as const;
      for (const [key, recorded] of originals) {
        expect(await refuse({ ...value, [key]: { ...value[key], injected: true } }, id), key + ' injected').toBe(INVALID_REQUEST);
        const captured = capture(row, l); Object.assign(captured[recorded], { injected: true }); expect(() => produce(row, captured, l, value[row.key]), key + ' injected').toThrow(exactly(row.messages.modelStale));
        for (const field of key === 'expectedPad' ? ['note', 'assetId'] : ['assetId', 'lower', 'upper']) {
          const packet = structuredClone(value); delete packet[key][field]; expect(common.HumanVariantRequestSchema.safeParse(packet).success, key + ' ' + field).toBe(false); expect(await refuse(packet, id), key + ' ' + field).toBe(INVALID_REQUEST);
          const missing = capture(row, l); delete missing[recorded][field]; expect(() => produce(row, missing, l, value[row.key]), key + ' ' + field).toThrow(exactly(row.messages.modelStale));
        }
      }
    });
    it('edits a configured Drum Rack on captured audio, aux and master owners', async () => {
      for (const kind of ['audio', 'aux', 'master'] as const) {
        reset(project => { if (kind === 'master') { project.tracks[ownerId].deviceIds = project.tracks[ownerId].deviceIds.filter(id => id !== deviceId); project.tracks[masterId].deviceIds.push(deviceId); project.devices[deviceId].trackId = masterId; } else project.tracks[ownerId].kind = kind; });
        const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id);
        expect(await projects.manageHumanVariants(value), kind).toMatchObject(COMMITTED); preserved(before, (await projects.getBranch(id))!, row, value[row.key]);
      }
    });
  });

  for (const row of [PAD_TUNE, LAYER_TUNE]) describe(`${row.kind} handler steps, once through ${row.action}`, () => {
    it('captures detached settings and emits independent complete packets', async () => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), before = structuredClone(captured), a = produce(row, captured, l, .75), b = produce(row, captured, l, .75), branch = (await projects.getBranch(id))!;
      expect(captured.context).toEqual(l.review.comparison.variantDeviceBypassEditContext); expect(captured.device).toEqual(captured.context.devices.find((device: Any) => device.id === deviceId)); expect(captured.padNote).toBe(36); expect(captured.pad).toEqual(padAt(branch));
      if (row.kind === 'layer') { expect(captured.layerIndex).toBe(1); expect(captured.layer).toEqual(layerAt(branch)); }
      expect(a).toEqual(b); for (const key of [row.contextKey, 'expectedDevice', 'expectedPad', ...(row.kind === 'layer' ? ['expectedLayer'] : []), 'expectedProject', 'expectedVariant', 'expectedComparison']) expect(a[key], key).not.toBe(b[key]);
      a.expectedPad.gainDb = -2; if (row.kind === 'layer') a.expectedLayer.gainDb = -2; a.expectedDevice.drumRack.pads.find((pad: Any) => pad.note === 36).chokeGroup = 8; a[row.contextKey].devices[0].name = 'Changed detached packet';
      l.review.comparison.variantDeviceBypassEditContext!.devices[0].name = 'Changed comparison'; expect(captured).toEqual(before); expect(b).toEqual(produce(row, captured, l, .75)); expect(a).not.toEqual(b);
    });
    it.each([0, 63, 127])('keeps all 128 unsorted pads and saved parameters beyond one hundred while editing note %i', async note => {
      changeStoredMain(project => { project.devices[deviceId].drumRack = { pads: Array.from({ length: 128 }, (_, index) => ({ ...structuredClone(originalPad), note: 127 - index })) }; for (let index = 0; index < 112; index++) { const key = 'complete_' + index; project.devices[deviceId].parameters[key] = { id: key, name: 'Recorded ' + index, value: .125, defaultValue: 0, min: -1, max: 1, automatable: true }; } });
      const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(row, l, note), value = produce(row, captured, l, -.25);
      expect(captured.device.drumRack.pads).toHaveLength(128); expect(Object.keys(captured.device.parameters)).toHaveLength(114);
      expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); preserved(before, (await projects.getBranch(id))!, row, -.25, note);
    });
    it.each([0, 36, 127])('edits explicitly recorded pad note %i, keeping the pad order', async note => {
      if (row.kind === 'layer') changeStoredMain(project => { padAt(project, note).velocityLayers ??= structuredClone(originalPad.velocityLayers); });
      const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(row, l, note), value = produce(row, captured, l, .75);
      expect(value.padNote).toBe(note); expect(value.expectedPad.note).toBe(note); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); preserved(before, (await projects.getBranch(id))!, row, .75, note);
    });
    it('refuses invalid padNote values without effects or fallback', async () => {
      const id = await prepared(), original = await request(row, id), review = await local(id);
      for (const [label, padNote] of [['missing', undefined], ['null', null], ['string', '36'], ['negative', -1], ['128', 128], ['fraction', .5], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['infinity', Infinity]] as const) {
        const value = structuredClone(original), l = structuredClone(review);
        expect(await refuse({ ...value, padNote }, id), label).toBe(INVALID_REQUEST);
        expect(() => captureAt(row, l, padNote as number, 1), label).toThrow(exactly(CAPTURE_SLOT[row.kind]));
      }
    });
    it.each(['missing rack', 'empty pads', ...(row.kind === 'layer' ? ['absent layers', 'empty layers'] : []), 'wrong built-in kind', ...common.HumanVariantDeviceOriginalSchema.shape.format.options.filter(format => format !== 'builtin')])('refuses %s without configuring a substitute', async mode => {
      const id = await prepared(); changeBranch(id, project => {
        const device = project.devices[deviceId]; if (mode === 'empty pads') device.drumRack!.pads = []; else if (mode === 'absent layers') delete padAt(project).velocityLayers; else if (mode === 'empty layers') padAt(project).velocityLayers = [];
        else { delete device.drumRack; if (mode === 'wrong built-in kind') device.builtinKind = 'utility'; else if (mode !== 'missing rack') { device.format = mode as typeof device.format; delete device.builtinKind; } }
      });
      expect(await refuse(await request(row, id), id)).toBe(SLOT[row.kind]); const l = await local(id); expect(() => capture(row, l)).toThrow(exactly(CAPTURE_SLOT[row.kind]));
    });
    it('refuses an absent captured device identity', async () => { const id = await prepared(), value = await request(row, id); value.expectedDevice.id = 'absent-device'; expect(await refuse(value, id)).toBe(SLOT[row.kind]); });
    it.each(['note', 'reference', 'gain', 'tuning', 'choke group', 'layer reference', 'layer bounds', 'layer gain', 'layer name'] as const)('refuses an altered full expected pad %s in Main and in the draft', async field => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      const alter = (pad: Any) => { const first = pad.velocityLayers?.[0]; if (field === 'note') pad.note = 37; else if (field === 'reference') pad.assetId = 'changed_original'; else if (field === 'gain') pad.gainDb = .6; else if (field === 'tuning') pad.tuneSemitones = .75; else if (field === 'choke group') pad.chokeGroup = 4;
        else if (field === 'layer reference') first.assetId = 'changed_layer'; else if (field === 'layer bounds') first.lower = .01; else if (field === 'layer gain') first.gainDb = -.25; else first.name = 'Changed recorded layer'; };
      alter(value.expectedPad); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(SLOT[row.kind]);
      alter(captured.pad); expect(() => produce(row, captured, l, .75)).toThrow(exactly(row.messages.modelStale));
    });
    it.each(['pad order', 'selected note', 'pad reference', 'pad gain', 'pad tuning', 'pad choke group', 'layer order', 'layer band', 'layer gain', 'layer tuning', 'layer name', 'peer pad', 'device creator', 'stored state', 'parameter descriptor', 'owner order', 'owner creator', 'root order', 'asset metadata', 'automation point', 'sidechain'] as const)('refuses captured %s drift', async drift => {
      const id = await prepared(), value = await request(row, id); changeBranch(id, project => {
        const device = project.devices[deviceId], rack = device.drumRack!, pad = padAt(project), first = pad.velocityLayers![0];
        if (drift === 'pad order') rack.pads.reverse(); else if (drift === 'selected note') pad.note = 35; else if (drift === 'pad reference') pad.assetId = padAt(project, 0).assetId; else if (drift === 'pad gain') pad.gainDb = .6; else if (drift === 'pad tuning') pad.tuneSemitones = .75; else if (drift === 'pad choke group') pad.chokeGroup = 4;
        else if (drift === 'layer order') pad.velocityLayers!.reverse(); else if (drift === 'layer band') first.lower = .01; else if (drift === 'layer gain') first.gainDb = -.25; else if (drift === 'layer tuning') first.tuneSemitones = .5; else if (drift === 'layer name') first.name = 'Changed literal layer';
        else if (drift === 'peer pad') padAt(project, 127).gainDb = -3; else if (drift === 'device creator') device.createdBy = 'changed-creator'; else if (drift === 'stored state') device.presetName = 'Changed preset'; else if (drift === 'parameter descriptor') device.parameters.gain.max = 12;
        else if (drift === 'owner order') project.tracks[ownerId].deviceIds.reverse(); else if (drift === 'owner creator') project.tracks[ownerId].createdBy = 'changed owner'; else if (drift === 'root order') project.trackOrder.reverse();
        else if (drift === 'asset metadata') project.assets[pad.assetId].createdBy = 'changed source'; else if (drift === 'automation point') project.automationLanes[deviceLaneId].points[devicePointId].value = 3; else project.sidechains[routeId].enabled = true;
      });
      // Drift inside the captured device and owner context is the handler's to report; drift elsewhere in the branch is the comparison guard's.
      expect(await refuse(value, id)).toBe(['asset metadata', 'automation point', 'sidechain'].includes(drift) ? row.messages.stale : row.messages.changed);
    });
    it.each(['device settings', 'context settings', 'context owner', 'project name', 'variant name', 'pad note'] as const)('refuses an altered captured %s before the draft emits a packet', async subject => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), calls = journal.appendTransaction.mock.calls.length;
      if (subject === 'device settings') captured.device.drumRack.pads.find((pad: Any) => pad.note === 36).gainDb = .6; else if (subject === 'context settings') captured.context.devices.find((device: Any) => device.id === deviceId).drumRack.pads.find((pad: Any) => pad.note === 36).chokeGroup = 4;
      else if (subject === 'context owner') captured.context.tracks.find((track: Any) => track.id === ownerId).name = 'Changed captured owner'; else if (subject === 'project name') captured.projectName = 'Changed capture'; else if (subject === 'variant name') captured.variantName = 'Changed capture'; else captured.padNote = 37;
      expect(() => produce(row, captured, l, .75)).toThrow(exactly(row.messages.modelStale)); expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
    });
    it.each(['project revision', 'variant revision', 'project creation', 'variant creation', 'variant status', 'project name', 'variant name'] as const)('refuses a changed active %s before the draft emits a packet', async field => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), project = structuredClone(l.project), variant = structuredClone(l.variant);
      if (field === 'project revision') project.revision++; else if (field === 'variant revision') variant.revision++; else if (field === 'project creation') project.createdAt = '2026-10-10T10:00:00.000Z'; else if (field === 'variant creation') variant.createdAt = '2026-10-10T10:00:00.000Z'; else if (field === 'variant status') variant.status = 'discarded'; else if (field === 'project name') project.name = 'Changed active project'; else variant.name = 'Changed active variant';
      expect(() => produce(row, captured, { project, variant }, .75)).toThrow();
    });
    it.each(['context', 'rack', 'pad note', 'pad source', 'duplicate notes', 'excess layers', 'unknown pad field', 'device creator', 'owner membership', 'master identity'] as const)('refuses an incomplete %s comparison before capture', async missing => {
      const id = await prepared(), l = await local(id), context = l.review.comparison.variantDeviceBypassEditContext! as Any, device = context.devices.find((candidate: Any) => candidate.id === deviceId), pad = device.drumRack.pads.find((candidate: Any) => candidate.note === 36);
      if (missing === 'context') delete l.review.comparison.variantDeviceBypassEditContext; else if (missing === 'rack') delete device.drumRack; else if (missing === 'pad note') delete pad.note; else if (missing === 'pad source') delete pad.assetId; else if (missing === 'duplicate notes') device.drumRack.pads.push(structuredClone(pad));
      else if (missing === 'excess layers') pad.velocityLayers = Array.from({ length: 9 }, (_, index) => ({ ...structuredClone(pad.velocityLayers[0]), lower: index / 9, upper: (index + 1) / 9 })); else if (missing === 'unknown pad field') Object.assign(pad, { injected: true });
      else if (missing === 'device creator') device.createdBy = ''; else if (missing === 'owner membership') context.tracks.find((owner: Any) => owner.id === device.trackId).deviceIds = []; else context.masterId = 'missing-master';
      expect(() => capture(row, l)).toThrow();
    });
    it.each(['project revision', 'variant revision', 'variant snapshot', 'comparison hash'] as const)('refuses a stale %s request without effects', async subject => {
      const id = await prepared(), value = await request(row, id);
      if (subject === 'project revision') value.expectedProject.revision++; else if (subject === 'variant revision') value.expectedVariant.revision++; else if (subject === 'variant snapshot') value.expectedVariant.snapshotAssetId = 'missing-snapshot'; else value.expectedComparison.stateSha256 = 'd'.repeat(64);
      await refuse(value, id);
    });
    it.each(['main', 'branch'] as const)('refuses queued %s drift before installation', async boundary => {
      const id = await prepared(), value = await request(row, id), queue = projects as unknown as { mutateProject: (key: string, action: () => Promise<void>) => Promise<void> };
      let release!: () => void, start!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { start = resolve; });
      const blocker = queue.mutateProject('branch:' + id, async () => { start(); await gate; }); await entered;
      const pending = projects.manageHumanVariants(value); if (boundary === 'main') changeStoredMain(project => { project.lyrics += ' queued change'; }); else changeBranch(id, project => { padAt(project).chokeGroup = 4; });
      const before = structuredClone(privateBranch(id).current), calls = journal.appendTransaction.mock.calls.length, written = writes.mock.calls.length, prepares = audio.prepareProject.mock.calls.length; release(); await blocker;
      expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
      expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(written); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
    });
    it.each(['main', 'branch'] as const)('refuses late %s drift after preparation without installing the edit', async boundary => {
      const id = await prepared(), value = await request(row, id), before = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length, commits = audio.commitPreparedProject.mock.calls.length, bytes = await snapshotBytes();
      audio.prepareProject.mockImplementationOnce(async () => { if (boundary === 'main') changeStoredMain(project => { project.name += ' late drift'; }); else changeBranch(id, project => { project.sidechains[routeId].enabled = !project.sidechains[routeId].enabled; }); return undefined; });
      expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); const after = (await projects.getBranch(id))!;
      expect(after.devices).toEqual(before.devices); expect(after.tracks).toEqual(before.tracks); expect(after.automationLanes).toEqual(before.automationLanes);
      expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
      for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    });
    it('serializes duplicate captured edits so exactly one commits', async () => {
      const id = await prepared(), value = await request(row, id), before = (await projects.getBranch(id))!, responses = await Promise.all([projects.manageHumanVariants(value), projects.manageHumanVariants(structuredClone(value))]);
      expect(responses.filter(response => response.kind === 'edit' && response.result.status === 'committed')).toHaveLength(1); expect(responses.filter(response => response.kind === 'edit' && response.result.status === 'conflict')).toHaveLength(1); preserved(before, (await projects.getBranch(id))!, row, value[row.key]);
    });
    if (row.kind === 'layer') {
      it.each([0, 1, 2, 3, 4, 5, 6, 7])('edits explicitly saved layer position %i of a reversed layer order, and only it', async index => {
        changeStoredMain(project => { padAt(project).velocityLayers!.reverse(); });
        const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(row, l, 36, index), value = produce(row, captured, l, -.125);
        expect(captured.layerIndex).toBe(index); expect(captured.layer).toEqual(layerAt(before, index)); expect(value.layerIndex).toBe(index); expect(value.expectedLayer).toEqual(layerAt(before, index)); expect(value.expectedPad).toEqual(padAt(before));
        expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); preserved(before, (await projects.getBranch(id))!, row, -.125, 36, index);
      });
      it('refuses invalid layerIndex values without effects or fallback', async () => {
        const id = await prepared(), original = await request(row, id), review = await local(id);
        for (const [label, layerIndex] of [['missing', undefined], ['null', null], ['string', '1'], ['negative', -1], ['eight', 8], ['fraction', .5], ['true', true], ['false', false], ['object', {}], ['NaN', NaN], ['infinity', Infinity]] as const) {
          const value = structuredClone(original), l = structuredClone(review);
          expect(await refuse({ ...value, layerIndex }, id), label).toBe(INVALID_REQUEST);
          expect(() => captureAt(row, l, 36, layerIndex as number), label).toThrow(exactly(CAPTURE_SLOT.layer));
          const captured = capture(row, l); captured.layerIndex = layerIndex; expect(() => produce(row, captured, l, .75), label).toThrow();
        }
      });
      it.each(['reference', 'lower', 'upper', 'gain', 'tuning', 'name', 'name absence'] as const)('refuses an altered full expected layer %s in Main and in the draft', async field => {
        const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
        const alter = (original: Any) => { if (field === 'reference') original.assetId = 'changed_layer_reference'; else if (field === 'lower') original.lower = .126; else if (field === 'upper') original.upper = .249; else if (field === 'gain') original.gainDb = .75; else if (field === 'tuning') original.tuneSemitones = .5; else if (field === 'name') original.name = 'Changed captured layer'; else delete original.name; };
        alter(value.expectedLayer); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true); expect(await refuse(value, id)).toBe(SLOT.layer);
        alter(captured.layer); expect(() => produce(row, captured, l, .75)).toThrow(exactly(row.messages.modelStale));
      });
      it('refuses a changed captured layer position without retargeting', async () => {
        const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
        expect(await refuse({ ...value, layerIndex: 2 }, id)).toBe(SLOT.layer); captured.layerIndex = 2; expect(() => produce(row, captured, l, .75)).toThrow(exactly(row.messages.modelStale));
      });
    }
  });

  describe('property rules the per-property files pinned', () => {
    describe('pad tuning', () => {
      it('keeps an absent optional tuning absent in captures and restores its absence through history', async () => {
        changeStoredMain(setPad({ tuneSemitones: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(PAD_TUNE, l), value = produce(PAD_TUNE, captured, l, -.25);
        expect(Object.hasOwn(captured.pad, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedPad, 'tuneSemitones')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, PAD_TUNE, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(padAt((await projects.getBranch(id))!), 'tuneSemitones')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('reads pad plus every layer tuning, as its editor does, at and past the combined boundary', () => {
        const device = structuredClone(pristine.devices[deviceId]), pad = padAt({ devices: { [deviceId]: device } } as unknown as AIMuseProject);
        for (const layer of pad.velocityLayers!) layer.tuneSemitones = -.25; expect(common.isHumanVariantDrumPadTuneValid(device, 36, 48)).toBe(true);
        pad.velocityLayers![7].tuneSemitones = .25; expect(common.isHumanVariantDrumPadTuneValid(device, 36, 48)).toBe(false); expect(common.isHumanVariantDrumPadTuneValid(device, 36, 47.75)).toBe(true);
        delete pad.velocityLayers; expect(common.isHumanVariantDrumPadTuneValid(device, 36, 48)).toBe(true); expect(common.isHumanVariantDrumPadTuneValid(device, 36, -48)).toBe(true);
      });
      it.each([-48, 48])('refuses an already overflowing saved pad and layer %i before capture and in a supplied original', async next => {
        const id = await prepared(), value = await request(PAD_TUNE, id), l = await local(id), device = l.review.comparison.variantDeviceBypassEditContext!.devices.find(candidate => candidate.id === deviceId)!, original = device.drumRack!.pads.find(candidate => candidate.note === 36)!;
        original.tuneSemitones = next; original.velocityLayers![7].tuneSemitones = next > 0 ? .25 : -.25; expect(() => capture(PAD_TUNE, l)).toThrow();
        value.expectedPad = structuredClone(original); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false); expect(await refuse(value, id)).toBe(INVALID_REQUEST);
      });
    });
    describe('pad choke group', () => {
      it('keeps an absent optional choke group absent in captures and restores its absence through history', async () => {
        changeStoredMain(setPad({ chokeGroup: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(PAD_CHOKE, l), value = produce(PAD_CHOKE, captured, l, 4);
        expect(Object.hasOwn(captured.pad, 'chokeGroup')).toBe(false); expect(Object.hasOwn(value.expectedPad, 'chokeGroup')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, PAD_CHOKE, 4);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(padAt((await projects.getBranch(id))!), 'chokeGroup')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
    });
    describe('pad gain', () => {
      it('keeps an absent optional gain absent in captures and restores its absence through history', async () => {
        changeStoredMain(setPad({ gainDb: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(PAD_GAIN, l), value = produce(PAD_GAIN, captured, l, -.25);
        expect(Object.hasOwn(captured.pad, 'gainDb')).toBe(false); expect(Object.hasOwn(value.expectedPad, 'gainDb')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, PAD_GAIN, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(padAt((await projects.getBranch(id))!), 'gainDb')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
    });
    describe('velocity-layer tuning', () => {
      it('keeps an absent optional tuning absent in captures and restores its absence through history', async () => {
        changeStoredMain(setLayer({ tuneSemitones: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LAYER_TUNE, l), value = produce(LAYER_TUNE, captured, l, -.25);
        expect(Object.hasOwn(captured.layer, 'tuneSemitones')).toBe(false); expect(Object.hasOwn(value.expectedLayer, 'tuneSemitones')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, LAYER_TUNE, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(layerAt((await projects.getBranch(id))!), 'tuneSemitones')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it.each([-48, 48])('reads an absent pad tuning as 0 for layer boundary %i without inserting a pad field', async next => {
        changeStoredMain(setPad({ tuneSemitones: undefined })); const id = await prepared(), l = await local(id), captured = capture(LAYER_TUNE, l), value = produce(LAYER_TUNE, captured, l, next);
        expect(Object.hasOwn(captured.pad, 'tuneSemitones')).toBe(false); expect(common.isHumanVariantDrumLayerTuneValid(captured.device, 36, 1, next)).toBe(true);
        expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); expect(Object.hasOwn(padAt((await projects.getBranch(id))!), 'tuneSemitones')).toBe(false);
      });
    });
    describe('velocity-layer name', () => {
      it('keeps an absent optional name absent in captures, adds exact text and restores its absence through history', async () => {
        changeStoredMain(setLayer({ name: undefined })); const id = await prepared(), l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LAYER_NAME, l), value = produce(LAYER_NAME, captured, l, LAYER_NAME_PROPOSAL);
        expect(Object.hasOwn(captured.layer, 'name')).toBe(false); expect(Object.hasOwn(value.expectedLayer, 'name')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, LAYER_NAME, LAYER_NAME_PROPOSAL);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(layerAt((await projects.getBranch(id))!), 'name')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
      it('refuses exact empty text on an absent name as unchanged without inserting a field', async () => {
        changeStoredMain(setLayer({ name: undefined })); const id = await prepared(), value = await request(LAYER_NAME, id, ''); expect(Object.hasOwn(value.expectedLayer, 'name')).toBe(false); expect(await refuse(value, id)).toBe(LAYER_NAME.messages.unchanged);
        const l = await local(id), captured = capture(LAYER_NAME, l); expect(() => produce(LAYER_NAME, captured, l, '')).toThrow(exactly(LAYER_NAME.messages.unchanged)); expect(Object.hasOwn(layerAt((await projects.getBranch(id))!), 'name')).toBe(false);
      });
      it('clears the recorded name with exact empty text, deleting its key, and history restores it and deletes it again', async () => {
        const id = await prepared(), before = (await projects.getBranch(id))!, l = await local(id), captured = capture(LAYER_NAME, l), value = produce(LAYER_NAME, captured, l, '');
        expect(value.name).toBe(''); expect(Object.hasOwn(value.expectedLayer, 'name')).toBe(true); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED);
        const after = (await projects.getBranch(id))!; preserved(before, after, LAYER_NAME, ''); expect(Object.hasOwn(layerAt(after), 'name')).toBe(false);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
        await projects.redo(projectId); const redone = (await projects.getBranch(id))!; expect(redone.devices).toEqual(after.devices); expect(Object.hasOwn(layerAt(redone), 'name')).toBe(false);
      });
    });
    describe('velocity-layer gain', () => {
      it('keeps an absent optional gain absent in captures and refusals and restores its absence through history', async () => {
        changeStoredMain(setLayer({ gainDb: undefined })); const id = await prepared();
        // The row refuses this effective zero as unchanged; the refusal must not insert the field either, and an inserted undefined key would pass toEqual.
        expect(await refuse(await request(LAYER_GAIN, id, 0), id)).toBe(LAYER_GAIN.messages.unchanged); expect(Object.hasOwn(layerAt((await projects.getBranch(id))!), 'gainDb')).toBe(false);
        const l = await local(id), before = (await projects.getBranch(id))!, captured = capture(LAYER_GAIN, l), value = produce(LAYER_GAIN, captured, l, -.25);
        expect(Object.hasOwn(captured.layer, 'gainDb')).toBe(false); expect(Object.hasOwn(value.expectedLayer, 'gainDb')).toBe(false); expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED); const after = (await projects.getBranch(id))!; preserved(before, after, LAYER_GAIN, -.25);
        await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect(Object.hasOwn(layerAt((await projects.getBranch(id))!), 'gainDb')).toBe(false); await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
      });
    });
  });
});
