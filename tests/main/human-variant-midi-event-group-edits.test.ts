import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ZodError } from 'zod';
import * as core from '@aimuse/core';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, applyProjectTransaction, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureMidiEventPhrase, deleteMidiEvents, insertMidiEventPhrase, selectedMidiEvents } from '../../src/renderer/midi-event-phrase';
import { moveMidiEvents, midiEventsMove } from '../../src/renderer/midi-event-gesture';
import { captureMidiEventTransform, transformMidiEvents } from '../../src/renderer/midi-event-transform';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { MIDI_EVENT_GROUP_EDIT_ACTIONS, MIDI_EVENT_GROUP_EDITS, type MidiEventGroupEditAction } from '../../src/main/human-variant-midi-event-group-edits';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiEventGroupDraft, MIDI_EVENT_GROUP_DRAFTS, midiEventGroupEditRequest, type MidiEventGroupDraftAction, type MidiEventGroupDraftCapture } from '../../src/renderer/variant-midi-event-group-drafts';

// The four edits of recorded MIDI controller and pitch-bend events (move, remove, transform and duplicate) share one
// handler and one draft model, driven by tables. Each row below checks one edit's own values, messages, operations,
// label and event order in both layers, for both event kinds, against operations built by the renderer's own event
// helpers. The checks that reach an edit's own eligibility run through every edit, since each has its own function.
// The shared steps run through the group move in its own file, and each edit's own rules stay in its own file.

type Any = Record<string, any>;
type EventKind = common.HumanVariantMidiEventGroupMoveKind;
/** A case: authored request fields over the row's own, with a title, and an optional change to Main's recorded project before the variant is branched. */
interface Item { title: string; fields: Any; setup?: (project: AIMuseProject, fixture: { clipId: string; kind: EventKind; eventIds: string[] }) => void }
interface Row {
  action: MidiEventGroupEditAction;
  /** One canonical update per changed event, one deletion per selected event, or one added copy per selected event. */
  kind: 'update' | 'delete' | 'add';
  /** The request key of the captured complete context, and the comparison key holding it. */
  key: string; contextKey: string;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** The original handler's and draft's own refusals, and the comparison guard's text for the edit. */
  messages: { stale: string; changed: string; slot: string; invalid?: string; unchanged?: string; copies?: string; observed: string; contextStale: string; contextIncomplete: string; ids: string; captureSlot: string; modelStale: string; modelUnchanged?: string };
  /** The authored request fields under which the fixture's selected events change. */
  fields: Any;
  /** The draft producer's authored values for request fields, in the old producer's argument order. */
  values(fields: Any): unknown[];
  /** The Main operations for the clip, kind and selection, built by the renderer's own event helpers. A copy's
   * identity and timestamps are Main's own, so an added copy is compared without them. */
  operations(clip: MidiClip, kind: EventKind, eventIds: string[], fields: Any): ProjectOperation[];
  /** The edit's own preview of a request's selected events, from the common module. */
  preview(value: Any): Any;
  /** The edit's own eligibility, from the common module. Main and the draft must use this very function. */
  eligible(context: Any, track: Any, clip: Any, kind: EventKind, eventIds: string[]): boolean;
  /** For an edit that orders the selected events itself, that order: its capture and request hold the selection in it. */
  order?(clip: Any, kind: EventKind, eventIds: string[]): { id: string }[];
  /** Request field values the strict schema refuses; the draft producer refuses them too. */
  malformed: [title: string, fields: Any][];
  /** How the draft producer refuses a malformed value: with its schema's own error, or, for an edit that checks its
   * destination with the captured originals instead of parsing it, with its stale message. */
  malformedDraft: 'schema' | 'stale';
  /** Set for an edit whose draft parses its authored values only after checking the captured originals, so that a
   * stale capture with a malformed value refuses as stale. */
  parsesAfterOriginals?: true;
  /** Valid settings that change no selected event. */
  unchanged: Item[];
  /** Valid settings the edit's preview refuses for the recorded events. */
  invalid: Item[];
  /** Valid destinations the edit's own destination check refuses for the selection. */
  destinations: Item[];
  /** Recorded-source cases the edit's eligibility admits, leaving them to its preview. */
  sourcesAdmitted?: string[];
}
const settingsOf = (f: Any) => ({ startTick: f.startTick, timeScale: f.timeScale, valueScale: f.valueScale, valueCenter: f.valueCenter });
const malformedValues = (): [string, unknown][] => [['omitted', undefined], ['null', null], ['Boolean', true], ['string', '1'], ['NaN', Number.NaN], ['infinity', Number.POSITIVE_INFINITY]];
const observed = (noun: string) => `Variant comparison changed. Compare the current variant before editing ${noun}.`;
const ROWS: Row[] = [
  {
    action: 'move-midi-events', kind: 'update', key: 'expectedMidiEventGroupMove', contextKey: 'variantMidiEventGroupMoveContext',
    label: 'Move variant MIDI events: ', operationId: 'human-variant-midi-event-group-move',
    messages: {
      stale: 'Variant comparison changed. Compare again before moving recorded MIDI events.',
      changed: 'Variant complete MIDI event group move originals changed. Compare again before editing.',
      slot: 'Choose one complete compatible MIDI clip, explicit event kind and one to512 unique recorded event IDs.',
      invalid: 'Choose complete recorded source events with safe original timing, values, order and complete changed revision budget.',
      unchanged: 'Author a group move that changes selected MIDI events before saving.',
      observed: observed('the complete captured MIDI event group move originals'),
      contextStale: 'Compare this active variant again before choosing MIDI events to move.',
      contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
      ids: 'Choose explicit recorded track and MIDI clip IDs.',
      captureSlot: 'Choose one compatible full MIDI clip, an explicit event kind and one to512 unique recorded event IDs with safe originals and clip revision steps.',
      modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals before moving.',
      modelUnchanged: 'Author a MIDI event group move that changes selected musical positions before saving.',
    },
    fields: { deltaTicks: 12, deltaValue: 0.125 },
    values: f => [f.deltaTicks, f.deltaValue],
    operations: (clip, kind, ids, f) => midiEventsMove(clip, kind, moveMidiEvents(selectedMidiEvents(clip, kind, ids).map(({ id, tick, value }) => ({ id, tick, value })), kind, f.deltaTicks, f.deltaValue)),
    preview: value => common.humanVariantMidiEventGroupMovePreview(value.expectedClip, value.eventKind, value.eventIds, value.deltaTicks, value.deltaValue),
    eligible: common.isHumanVariantMidiEventGroupMoveEligible,
    malformed: [
      ...([['omitted', undefined], ['null', null], ['Boolean', true], ['string', '1'], ['fraction', 1.5], ['unsafe positive', Number.MAX_SAFE_INTEGER + 1], ['unsafe negative', -Number.MAX_SAFE_INTEGER - 1], ['NaN', Number.NaN], ['infinity', Number.POSITIVE_INFINITY]] as [string, unknown][]).map(([title, deltaTicks]): [string, Any] => [title + ' tick delta', { deltaTicks }]),
      ...([['omitted', undefined], ['null', null], ['Boolean', true], ['string', '0.1'], ['NaN', Number.NaN], ['positive infinity', Number.POSITIVE_INFINITY], ['negative infinity', Number.NEGATIVE_INFINITY]] as [string, unknown][]).map(([title, deltaValue]): [string, Any] => [title + ' value delta', { deltaValue }]),
    ],
    malformedDraft: 'schema',
    unchanged: [{ title: 'explicit zero deltas', fields: { deltaTicks: 0, deltaValue: 0 } }],
    // The old file reached this refusal but checked only that it conflicted.
    invalid: [{ title: 'a clip one revision short of the changed events\' budget', fields: {}, setup: (p, f) => { p.clips[f.clipId].revision = Number.MAX_SAFE_INTEGER - 1; } }],
    destinations: [],
  },
  {
    action: 'delete-midi-events', kind: 'delete', key: 'expectedMidiEventPhraseRemoval', contextKey: 'variantMidiEventPhraseRemovalContext',
    label: 'Remove variant MIDI events: ', operationId: 'human-variant-midi-event-phrase-removal',
    messages: {
      stale: 'Variant comparison changed. Compare again before removing recorded MIDI events.',
      changed: 'Variant complete MIDI event phrase removal originals changed. Compare again before removing.',
      slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded events with safe clip revision steps.',
      invalid: 'Choose complete recorded source events with safe original timing, order and clip revision steps.',
      observed: observed('the complete captured MIDI event phrase removal originals'),
      contextStale: 'Compare this active variant again before choosing MIDI events to remove.',
      contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
      ids: 'Choose explicit recorded track and MIDI clip IDs.',
      captureSlot: 'Choose one compatible full MIDI clip, an explicit event kind and one to512 unique recorded event IDs with safe originals and clip revision steps.',
      modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals before removing.',
    },
    fields: {},
    values: () => [],
    operations: (clip, kind, ids) => deleteMidiEvents(clip, kind, ids),
    preview: value => common.humanVariantMidiEventPhraseRemovalPreview(value.expectedClip, value.eventKind, value.eventIds),
    eligible: common.isHumanVariantMidiEventPhraseRemovalEligible,
    malformed: [],
    malformedDraft: 'schema',
    unchanged: [],
    invalid: [],
    destinations: [],
  },
  {
    action: 'transform-midi-event-phrase', kind: 'update', key: 'expectedMidiEventPhraseTransform', contextKey: 'variantMidiEventPhraseTransformContext',
    label: 'Transform variant MIDI event phrase: ', operationId: 'human-variant-midi-event-phrase-transform',
    messages: {
      stale: 'Variant comparison changed. Compare again before transforming recorded MIDI events.',
      changed: 'Variant complete MIDI event transform source originals changed. Compare again before transforming.',
      slot: 'Choose one complete compatible MIDI clip, an explicit event kind and one to 512 unique recorded events.',
      invalid: 'Author valid exact timing and value settings within the recorded event kind and revision bounds.',
      unchanged: 'These settings leave the selected events unchanged. Choose a transformation before saving.',
      observed: observed('the complete captured MIDI event transform source originals'),
      contextStale: 'Compare this active variant again before choosing a MIDI event phrase.',
      contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
      ids: 'Choose explicit recorded track and MIDI clip IDs.',
      captureSlot: 'Choose one compatible full MIDI clip, controller or bend kind and one to 512 unique recorded events with safe ordered originals and memberships.',
      modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals, then author valid timing and value settings.',
      modelUnchanged: 'These settings leave the selected events unchanged.',
    },
    fields: { startTick: 960, timeScale: 2, valueScale: 0.5, valueCenter: 0 },
    values: f => [settingsOf(f)],
    operations: (clip, kind, ids, f) => transformMidiEvents(captureMidiEventTransform(clip, kind, ids), { startTick: String(f.startTick), timeScale: String(f.timeScale), valueScale: String(f.valueScale), valueCenter: String(f.valueCenter) }).operations,
    preview: value => common.humanVariantMidiEventPhraseTransformPreview(value.expectedClip, value.eventKind, value.eventIds, settingsOf(value)),
    eligible: common.isHumanVariantMidiEventPhraseTransformEligible,
    order: common.humanVariantMidiEventPhraseTransformEvents,
    malformed: [
      ...['startTick', 'timeScale', 'valueScale', 'valueCenter'].flatMap(field => malformedValues().map(([title, value]): [string, Any] => [`${title} ${field}`, { [field]: value }])),
      ['negative startTick', { startTick: -1 }], ['fraction startTick', { startTick: 0.5 }], ['unsafe startTick', { startTick: Number.MAX_SAFE_INTEGER + 1 }], ['zero timeScale', { timeScale: 0 }], ['negative timeScale', { timeScale: -1 }],
    ],
    malformedDraft: 'schema',
    parsesAfterOriginals: true,
    unchanged: [{ title: 'identity settings from the first selected tick', fields: { startTick: 29, timeScale: 1, valueScale: 1, valueCenter: 0 } }],
    invalid: [{ title: 'a value center above the controller range', fields: { valueCenter: 127.01 } }],
    destinations: [],
    // Its eligibility requires only a safe clip revision; its preview refuses a revision the changed events would overflow.
    sourcesAdmitted: ['unsafe canonical clip revision'],
  },
  {
    action: 'duplicate-midi-event-phrase', kind: 'add', key: 'expectedMidiEventPhraseDuplication', contextKey: 'variantMidiEventPhraseDuplicationContext',
    label: 'Duplicate variant MIDI event phrase: ', operationId: 'human-variant-midi-event-phrase-duplication',
    messages: {
      stale: 'Variant comparison changed. Compare again before duplicating recorded MIDI events.',
      changed: 'Variant complete MIDI event phrase source originals changed. Compare again before duplicating.',
      slot: 'Choose one complete compatible MIDI clip, an explicit controller or bend kind, one to 512 unique recorded events and a safe whole destination tick.',
      copies: 'Could not allocate a fresh MIDI event identity. Compare again before duplicating.',
      observed: observed('the complete captured MIDI event phrase source originals'),
      contextStale: 'Compare this active variant again before choosing a MIDI event phrase.',
      contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
      ids: 'Choose explicit recorded track and MIDI clip IDs.',
      captureSlot: 'Choose one compatible full MIDI clip, controller or bend kind and one to 512 unique recorded events with safe ordered originals and memberships.',
      modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals, then enter a safe whole destination.',
    },
    fields: { destinationTick: 960 },
    values: f => [f.destinationTick],
    operations: (clip, kind, ids, f) => insertMidiEventPhrase(clip, captureMidiEventPhrase(clip, kind, ids), kind, String(f.destinationTick)).operations,
    preview: value => common.humanVariantMidiEventPhraseDuplicationPreview(value.expectedClip, value.eventKind, value.eventIds, value.destinationTick),
    eligible: common.isHumanVariantMidiEventPhraseDuplicationEligible,
    order: common.humanVariantMidiEventPhraseDuplicationEvents,
    malformed: ([['negative', -1], ['fraction', 0.5], ['numeric string', '960'], ['blank string', ''], ['Boolean', true], ['null', null], ['omitted', undefined], ['NaN', Number.NaN], ['infinity', Number.POSITIVE_INFINITY], ['unsafe integer', Number.MAX_SAFE_INTEGER + 1]] as [string, unknown][])
      .map(([title, destinationTick]): [string, Any] => [title + ' destination', { destinationTick }]),
    malformedDraft: 'stale',
    unchanged: [],
    invalid: [],
    destinations: [{ title: 'a destination whose last copy overflows the safe tick range', fields: { destinationTick: Number.MAX_SAFE_INTEGER } }],
  },
];
const INVALID_REQUEST = 'Invalid named-variant request.';
const COMMITTED = { kind: 'edit', result: { status: 'committed' } };
const exactly = (message: string) => new RegExp('^' + message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
const BRANCH = 'MIDI event edit proposal';
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;
/** Keys a caller might add. None belongs in a request unless it is that row's own field or context key. */
const EXTRA_KEYS = [...new Set(['actor', 'allNotes', 'boundedVelocityDelta', 'canonicalClipRevisionIncrement', 'canonicalTouchedNoteIds', 'canonicalUpdates', 'change', 'clipId', 'clipboard', 'deltaPitch', 'deltaTicks', 'destinationClipId', 'destinationTick', 'destinationTrackId', 'eventId', 'eventValues', 'events', 'expectedClipRevision', 'expectedEvents', 'expectedNotes', 'expectedRevision', 'expectedTakeLaneId', 'gapTicks', 'gridTicks', 'kind', 'noteIds', 'noteValues', 'notes', 'offsetTicks', 'operations', 'orderedSourceNoteIds', 'primaryNoteId', 'proposedEndTick', 'remainingNoteCount', 'remainingNoteOrder', 'removedCount', 'removedNotes', 'scope', 'seed', 'semitones', 'settings', 'sourceLastTick', 'sourceNoteIds', 'sourceStartTick', 'stepTicks', 'strength', 'timeScale', 'timingTicks', 'velocityAmount', 'velocityDelta', ...ROWS.flatMap(row => [...Object.keys(row.fields), row.key, row.contextKey])])];
/** Event kinds a caller might send instead of one of the two recorded kinds. */
const KINDS_REFUSED: [string, unknown][] = [['omitted', undefined], ['null', null], ['Boolean', true], ['number', 1], ['note', 'note'], ['notes', 'notes'], ['controller alias', 'controller'], ['pitch alias', 'pitch'], ['pitch-bend alias', 'pitch-bend'], ['array', ['control']], ['object', { kind: 'control' }]];
describe('variant MIDI event edits', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedEventIds: string[];
  let eventKind:common.HumanVariantMidiEventGroupMoveKind;
  let sourceSelections:Record<common.HumanVariantMidiEventGroupMoveKind,string[]>;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_EVENT_EDIT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    eventKind='control';
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-event-edits-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;newSourceId=available.id;
    project.sends={[target.id]:target,[peer.id]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};deviceId=device.id;project.devices[device.id]=device;bus.deviceIds=[device.id];
    const routePeer:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id,destinationDeviceId:device.id,busIndex:1,enabled:false};peerId=routePeer.id;project.sidechains={[routePeer.id]:routePeer};
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);parentId=folder.id;project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
    seedComp(project); makeInstrument(project); seedEventPhrase(project);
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
  function frame(id: string) { const project = main(); return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(project.variants[id])! }; }
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, BRANCH, HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  function seedComp(p:AIMuseProject) {
    const asset:MediaAsset={...entityBase('asset',HUMAN_ACTOR),kind:'audio',name:'Synthetic recorded audio <img src=x> &🙂',mimeType:'audio/wav',sha256:createHash('sha256').update(Uint8Array.from([0,1,2,255])).digest('hex'),byteLength:4,storage:'linked',externalPath:sourceFile,sampleRate:48000,channels:2,durationSamples:96000,source:'recording'};
    p.assets[asset.id]=asset;
    const a:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full active recorded take <img src=x> &🙂',clipIds:[],active:true},b:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full inactive recorded take',clipIds:[],active:false};laneIds=[a.id,b.id];p.takeLanes={[a.id]:a,[b.id]:b};
    const makeClip=(takeLaneId?:string):AudioClip=>({...entityBase('clip',HUMAN_ACTOR),trackId:sourceId,kind:'audio',name:'Full literal audio <img src=x> &🙂',color:'#765432',startTick:0,durationTicks:1920,muted:false,gainDb:-4.123456789,fadeIn:{durationTicks:12,curve:'equal-power'},fadeOut:{durationTicks:24,curve:'s-curve'},loopEnabled:false,takeLaneId,assetId:asset.id,sourceStartSample:17,sourceDurationSamples:80000,transposeSemitones:1.125,stretchMode:'stretch',reverse:true,warpMarkers:[]});
    const clips=[makeClip(a.id),makeClip(b.id),makeClip()];clipIds=clips.map(c=>c.id);selectedClipId=clipIds[0];p.clips=Object.fromEntries(clips.map(c=>[c.id,c]));p.tracks[sourceId].clipIds=[...clipIds];a.clipIds=[clipIds[0]];b.clipIds=[clipIds[1]];
    const first:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:a.id,startTick:0,endTick:480},second:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:b.id,startTick:960,endTick:1920};segmentIds=[first.id,second.id];p.compSegments={[first.id]:first,[second.id]:second};
  }
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment'|'event') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else if(mode==='event')eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value+=0.01;else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }

  function eventMap(clip:MidiClip,kind=eventKind){return kind==='control'?clip.controls:clip.pitchBends;}
  function eventOrder(clip:MidiClip,kind=eventKind){return kind==='control'?clip.controlOrder:clip.pitchBendOrder;}
  function useEventKind(kind:common.HumanVariantMidiEventGroupMoveKind){eventKind=kind;selectedEventIds=[...sourceSelections[kind]];}
  function seedEventPhrase(p:AIMuseProject){
    const clip=p.clips[selectedClipId]as MidiClip,firstControl=Object.values(clip.controls)[0],firstBend=Object.values(clip.pitchBends)[0];
    const controlB={...entityBase('cc',HUMAN_ACTOR),tick:173,controller:11,value:0.73456789,channel:12},controlKeep={...entityBase('cc',HUMAN_ACTOR),tick:901,controller:7,value:0.2,channel:1};
    const bendB={...entityBase('bend',HUMAN_ACTOR),tick:173,value:0.73456789,channel:12},bendKeep={...entityBase('bend',HUMAN_ACTOR),tick:901,value:-0.2,channel:1};
    clip.controls[controlB.id]=controlB;clip.controls[controlKeep.id]=controlKeep;clip.controlOrder.push(controlB.id,controlKeep.id);
    clip.pitchBends[bendB.id]=bendB;clip.pitchBends[bendKeep.id]=bendKeep;clip.pitchBendOrder.push(bendB.id,bendKeep.id);
    sourceSelections={control:[controlB.id,firstControl.id],'bend':[bendB.id,firstBend.id]};selectedEventIds=[...sourceSelections.control];
  }
  const KINDS = ['control', 'bend'] as const;
  /** The selection as the row's request and capture hold it: the caller's order, or the edit's own. */
  const ordered = (row: Row, clip: Any, kind: EventKind = eventKind, ids: string[] = selectedEventIds) => row.order ? row.order(clip, kind, ids).map(event => event.id) : [...ids];
  /** The raw request a caller would send after Compare, with the row's own authored fields unless others are given. */
  async function request(row: Row, id: string, fields: Any = row.fields): Promise<Any> {
    const comparison = await compare(id), context = snapshotContext((await projects.getBranch(id))!), clip = AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]);
    return { action: row.action, ...frame(id), expectedComparison: comparison.comparisonCapture, [row.key]: context, expectedTrack: structuredClone(context.tracks[sourceId]), expectedClip: clip, eventKind, eventIds: ordered(row, clip), ...fields };
  }
  type Local = Awaited<ReturnType<typeof local>>;
  /** The row's draft capture of a track, clip, kind and selection, exactly as given, absent arguments included. */
  const captureAt = (row: Row, l: Pick<Local, 'review' | 'project' | 'variant'>, trackId: unknown, clipId: unknown, kind: unknown, eventIds: unknown): MidiEventGroupDraftCapture =>
    captureMidiEventGroupDraft(row.action as MidiEventGroupDraftAction, l.review, l.project, l.variant, trackId as string, clipId as string, kind as EventKind, eventIds as string[]);
  /** The row's draft capture of the fixture's track, clip, kind and selection. */
  const capture = (row: Row, l: Pick<Local, 'review' | 'project' | 'variant'>) => captureAt(row, l, sourceId, selectedClipId, eventKind, selectedEventIds);
  /** The row's draft request from a capture and authored request fields, passed as the old producer's arguments. */
  const produce = (row: Row, captured: MidiEventGroupDraftCapture, l: { project: AIMuseProject; variant: Local['variant'] | undefined }, fields: Any = row.fields): Any =>
    midiEventGroupEditRequest(row.action as MidiEventGroupDraftAction, captured, l.project, l.variant, row.values(fields));
  /** Expects a conflict with no effect at all and returns its message. */
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toStrictEqual(before); expect(await projects.getBranch(id)).toStrictEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  /** Spies on the branch dispatcher and returns the transaction it was last given. */
  function dispatched() {
    const applied = vi.spyOn(projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, 'applyBranchUnlocked');
    return { applied, last: () => applied.mock.calls.at(-1)![1] };
  }
  /** An added copy without what Main allocates for it: its identity, revision, timestamps and actors. */
  const IDENTITY = ['id', 'revision', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'];
  const withoutIdentity = (operation: ProjectOperation) => 'event' in operation ? { ...operation, event: Object.fromEntries(Object.entries(operation.event as Any).filter(([key]) => !IDENTITY.includes(key))) } : operation;
  /** The row's Main operations as committed: exactly the renderer's, and for copies the renderer's values under fresh HUMAN identities. */
  function expectOperations(row: Row, tx: ProjectTransaction, before: AIMuseProject, value: Any, kind: EventKind = value.eventKind, title = '') {
    const clip = before.clips[selectedClipId] as MidiClip, expected = row.operations(clip, kind, value.eventIds, row.fields);
    expect(tx.operations.length, title).toBeGreaterThan(0);
    if (row.kind !== 'add') { expect(tx.operations, title).toEqual(expected); return; }
    expect(tx.operations.map(withoutIdentity), title).toEqual(expected.map(withoutIdentity));
    const recorded = new Set([...Object.keys(clip.controls), ...Object.keys(clip.pitchBends)]), ids = tx.operations.map(operation => (operation as Any).event.id as string);
    expect(new Set(ids).size, title).toBe(ids.length);
    for (const operation of tx.operations) {
      const event = (operation as Any).event;
      expect(recorded.has(event.id), title).toBe(false); expect(event.id.startsWith(kind === 'control' ? 'control' : 'bend'), title).toBe(true);
      expect(event, title).toMatchObject({ revision: 0, createdAt: tx.createdAt, updatedAt: tx.createdAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    }
  }
  /** Core's own result of the given operations. */
  function canonical(before: AIMuseProject, operations: ProjectOperation[]) {
    const tx: ProjectTransaction = { id: 'expected_main_edit', clientOperationId: 'expected_main_edit', projectId: before.id, actor: HUMAN_ACTOR, label: 'Expected MIDI event edit', createdAt: new Date().toISOString(), checkpointPolicy: 'none', operations };
    return applyProjectTransaction(before, tx, { authenticatedActor: HUMAN_ACTOR }).project;
  }
  /** The branch after the row's edit: the selected clip is Core's own result of the committed operations, and every other record stays exact. */
  function expectEdited(row: Row, before: AIMuseProject, after: AIMuseProject, operations: ProjectOperation[], kind: EventKind = eventKind, title = '') {
    const original = before.clips[selectedClipId] as MidiClip, clip = after.clips[selectedClipId] as MidiClip;
    expect(clip, title).toEqual(canonical(before, operations).clips[selectedClipId]); expect(clip.revision, title).toBe(original.revision + operations.length);
    const [map, order, otherMap, otherOrder] = kind === 'control' ? ['controls', 'controlOrder', 'pitchBends', 'pitchBendOrder'] as const : ['pitchBends', 'pitchBendOrder', 'controls', 'controlOrder'] as const;
    const touched = operations.map(operation => 'eventId' in operation ? operation.eventId : (operation as Any).event.id as string);
    if (row.kind === 'delete') { expect(clip[order], title).toEqual(original[order].filter(id => !touched.includes(id))); expect(Object.keys(clip[map]), title).toEqual(Object.keys(original[map]).filter(id => !touched.includes(id))); }
    else if (row.kind === 'add') { expect(clip[order], title).toEqual([...original[order], ...touched]); expect(Object.keys(clip[map]), title).toEqual([...Object.keys(original[map]), ...touched]); }
    else { expect(clip[order], title).toEqual(original[order]); expect(Object.keys(clip[map]), title).toEqual(Object.keys(original[map])); }
    for (const [id, event] of Object.entries(original[map])) if (!touched.includes(id)) expect(clip[map][id], title).toEqual(event);
    expect(clip[otherMap], title).toEqual(original[otherMap]); expect(clip[otherOrder], title).toEqual(original[otherOrder]); expect(clip.notes, title).toEqual(original.notes); expect(clip.noteOrder, title).toEqual(original.noteOrder);
    expect(after.tracks, title).toEqual(before.tracks); expect(after.takeLanes, title).toEqual(before.takeLanes); expect(after.trackOrder, title).toEqual(before.trackOrder);
    for (const [id, other] of Object.entries(before.clips)) if (id !== selectedClipId) expect(after.clips[id], title).toEqual(other);
    for (const key of retainedKeys) expect(after[key], title + ' ' + key).toEqual(before[key]); expect(after.sends, title).toEqual(before.sends); expect(after.assets, title).toEqual(before.assets);
  }

  it('covers every table-driven MIDI event edit exactly once, each with its own eligibility in Main and in the draft', () => {
    expect(ROWS.map(row => row.action).sort()).toEqual([...MIDI_EVENT_GROUP_EDIT_ACTIONS].sort());
    for (const row of ROWS) { expect(MIDI_EVENT_GROUP_EDITS[row.action].eligible, row.action).toBe(row.eligible); expect(MIDI_EVENT_GROUP_DRAFTS[row.action].eligible, row.action).toBe(row.eligible); }
  });

  describe.each(ROWS.map(row => [row.action, row] as const))('%s', (_action, row) => {
    it('admits only its own strict packet', async () => {
      const id = await prepared(), value = await request(row, id);
      expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
      expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', row.key, 'expectedTrack', 'expectedClip', 'eventKind', 'eventIds', ...Object.keys(row.fields)].sort());
    });
    it.each(KINDS)('captures detached %s events in its own order without authored values and builds the same strict packet through the draft', async kind => {
      useEventKind(kind);
      const id = await prepared(), l = await local(id), captured = capture(row, l), saved = structuredClone(captured), value = await request(row, id);
      expect(Object.keys(captured).sort()).toEqual(['review', 'context', 'track', 'clip', 'eventKind', 'eventIds', 'events', 'projectName', 'variantName'].sort());
      expect(captured.eventKind).toBe(kind); expect(captured.eventIds).toEqual(value.eventIds); expect(captured.events).toEqual(value.eventIds.map((event: string) => eventMap(captured.clip as MidiClip, kind)[event]));
      if (row.order) expect(captured.eventIds).toEqual(eventOrder(captured.clip as MidiClip, kind).filter(event => selectedEventIds.includes(event))); else expect(captured.eventIds).toEqual(selectedEventIds);
      expect(captured.context).toEqual(snapshotContext((await projects.getBranch(id))!)); expect((captured.review.comparison as unknown as Any)[row.contextKey]).toEqual(captured.context);
      const packet = produce(row, captured, l); expect(packet).toEqual(value); expect(captured).toEqual(saved);
      for (const field of Object.keys(row.fields)) packet[field] = 'changed'; packet.eventIds.reverse(); eventMap(packet.expectedClip, kind)[value.eventIds[0]].value = 0.5; packet[row.key].takeLanes[laneIds[0]].name += ' mutation';
      expect(captured).toEqual(saved); expect(produce(row, captured, l)).toEqual(value);
    });
    it.each(KINDS)('commits one HUMAN transaction for %s events with its own operations, label, persistence and exact history', async kind => {
      useEventKind(kind);
      const id = await prepared(), before = (await projects.getBranch(id))!, beforeMain = structuredClone(main()), oldSnapshot = main().variants[id].snapshotAssetId, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, value = await request(row, id);
      const { applied } = dispatched();
      expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED);
      expect(applied).toHaveBeenCalledTimes(1); const [appliedId, tx, actor, observation] = applied.mock.calls[0];
      expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(observation).toEqual(value);
      expect(tx.clientOperationId.startsWith(row.operationId + '_')).toBe(true); expect(tx.label).toBe(row.label + BRANCH); expect(tx.checkpointPolicy).toBe('none');
      expectOperations(row, tx, before, value, kind);
      const after = (await projects.getBranch(id))!; expectEdited(row, before, after, tx.operations, kind);
      for (const key of retainedKeys) expect(main()[key], key).toEqual(beforeMain[key]);
      for (const key of ['clips', 'takeLanes', 'tracks', 'sends'] as const) expect(main()[key]).toEqual(beforeMain[key]);
      expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls + 1);
      const newSnapshot = main().variants[id].snapshotAssetId; expect(newSnapshot).not.toBe(oldSnapshot); const bytes = await snapshotBytes();
      (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id); expectEdited(row, before, (await projects.getBranch(id))!, tx.operations, kind);
      expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);
      const undone = (await projects.getBranch(id))!; for (const key of ['clips', 'tracks', 'takeLanes', 'compSegments'] as const) expect(undone[key]).toEqual(before[key]);
      expect(await projects.redo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);
      const redone = (await projects.getBranch(id))!; for (const key of ['clips', 'tracks', 'takeLanes', 'compSegments'] as const) expect(redone[key]).toEqual(after[key]);
      expect(await snapshotBytes()).toEqual(bytes);
    });
    if (row.malformed.length) it('refuses every malformed authored value in Main and in the draft', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      for (const [title, fields] of row.malformed) {
        const packet = { ...value, ...fields };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false); expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => produce(row, captured, l, { ...row.fields, ...fields }), title).toThrow(row.malformedDraft === 'schema' ? ZodError : exactly(row.messages.modelStale));
      }
    });
    if (row.malformed.length) it('checks a stale capture before or after its malformed values, as the edit did', async () => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), [title, fields] = row.malformed[0];
      expect(() => produce(row, { ...captured, projectName: 'Another project' }, l, { ...row.fields, ...fields }), title).toThrow(row.parsesAfterOriginals || row.malformedDraft === 'stale' ? exactly(row.messages.modelStale) : ZodError);
    });
    if (row.messages.unchanged !== undefined) it('refuses settings that change no selected event, in Main and in the draft with its own messages', async () => {
      expect(row.unchanged.length).toBeGreaterThan(0);
      for (const item of row.unchanged) {
        const fields = { ...row.fields, ...item.fields }, id = await prepared(), value = await request(row, id, fields);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true); expect(row.preview(value).changedCount, item.title).toBe(0);
        expect(await refuse(value, id), item.title).toBe(row.messages.unchanged!);
        const l = await local(id), captured = capture(row, l);
        expect(() => produce(row, captured, l, fields), item.title).toThrow(exactly(row.messages.modelUnchanged!));
      }
    });
    if (row.invalid.length) it('refuses settings its preview refuses for the recorded events, in Main with its own message and in the draft', async () => {
      const pristine = structuredClone(main());
      for (const item of row.invalid) {
        state.projects.set(projectId, structuredClone(pristine)); if (item.setup) changeStoredMain(project => item.setup!(project, { clipId: selectedClipId, kind: eventKind, eventIds: selectedEventIds }));
        const fields = { ...row.fields, ...item.fields }, id = await prepared(), value = await request(row, id, fields);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true); expect(() => row.preview(value), item.title).toThrow();
        expect(await refuse(value, id), item.title).toBe(row.messages.invalid!);
        const l = await local(id), captured = capture(row, l);
        expect(() => produce(row, captured, l, fields), item.title).toThrow();
      }
    });
    if (row.destinations.length) it('refuses destinations its own check refuses for the selection, in Main and in the draft with its own messages', async () => {
      for (const item of row.destinations) {
        const fields = { ...row.fields, ...item.fields }, id = await prepared(), value = await request(row, id, fields);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true);
        expect(await refuse(value, id), item.title).toBe(row.messages.slot);
        const l = await local(id), captured = capture(row, l);
        expect(() => produce(row, captured, l, fields), item.title).toThrow(exactly(row.messages.modelStale));
      }
    });
    if (row.messages.copies !== undefined) it('refuses a fresh copy identity that is already recorded, in Main with its own message', async () => {
      // Main allocates each copy's identity before the transaction's own, so the first allocation is the first copy's.
      const id = await prepared(), value = await request(row, id); vi.spyOn(core, 'createId').mockImplementationOnce(() => value.eventIds[0]);
      expect(await refuse(value, id)).toBe(row.messages.copies!);
    });
    it('refuses a stale comparison, changed originals and a stale draft with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      const projectFrame = structuredClone(value); projectFrame.expectedProject.revision += 1; expect(await refuse(projectFrame, id), 'stale request project frame').toBe('Project changed. Observe the current project before retrying.');
      const variantFrame = structuredClone(value); variantFrame.expectedVariant.revision += 1; expect(await refuse(variantFrame, id), 'stale request variant frame').toBe('Variant changed. Observe the current variant before retrying.');
      const project = structuredClone(value); project.expectedComparison.projectRevision += 1; expect(await refuse(project, id), 'stale comparison project revision').toBe(row.messages.stale);
      const variant = structuredClone(value); variant.expectedComparison.variantRevision += 1; expect(await refuse(variant, id), 'stale comparison variant revision').toBe(row.messages.stale);
      const hash = structuredClone(value); hash.expectedComparison.stateSha256 = '0'.repeat(64); expect(await refuse(hash, id), 'stale comparison hash').toBe(row.messages.observed);
      const context = structuredClone(value); context[row.key].takeLanes[laneIds[0]].name += ' changed'; expect(await refuse(context, id), 'changed context original').toBe(row.messages.changed);
      const clip = structuredClone(value); eventMap(clip.expectedClip, eventKind)[value.eventIds[0]].value = 0.5; expect(await refuse(clip, id), 'changed clip original').toBe(row.messages.slot);
      // Shallow copies: the draft also checks that its review still observes this very project.
      expect(() => produce(row, { ...captured, projectName: 'Another project' }, l), 'renamed project').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, eventIds: [...captured.eventIds].reverse() }, l), 'selection order').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, events: captured.events.map((event, index) => index ? event : { ...event, value: event.value / 2 }) }, l), 'changed selected event').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, track: { ...captured.track, name: 'Another track' } }, l), 'changed track').toThrow(exactly(row.messages.modelStale));
      drift(id, 'event'); expect(await refuse(value, id), 'drifted branch').toBe(row.messages.changed);
    });
    it('refuses caller-owned keys and requires every captured field, the full clip original included', async () => {
      const id = await prepared(), value = await request(row, id);
      const keys = EXTRA_KEYS.filter(field => !Object.hasOwn(value, field));
      const extras = Object.fromEntries(keys.map(field => [field, field === 'actor' ? 'caller_authored' : 0]));
      const injected = withRejectedAuthority(value, extras);
      expect(await refuse(injected, id)).toBe(INVALID_REQUEST);
      for (const field of Object.keys(value)) {
        const packet = { ...value }; delete packet[field];
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, field).toBe(false); expect(await refuse(packet, id), field).toBe(INVALID_REQUEST);
      }
      for (const [title, clip] of [['null', null], ['scalar', 'clip'], ['Boolean', true], ['array', [value.expectedClip]]] as const) {
        const packet = { ...value, expectedClip: clip };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false); expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
      }
    });
    it('refuses unsupported owners and refused event selections, in Main and in the draft with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id);
      for (const kind of ['audio', 'aux', 'folder', 'master'] as const) {
        const packet = structuredClone(value); packet.expectedTrack.kind = kind; packet[row.key].tracks[sourceId] = structuredClone(packet.expectedTrack);
        expect(row.eligible(packet[row.key], packet.expectedTrack, packet.expectedClip, packet.eventKind, packet.eventIds), kind).toBe(false);
        expect(await refuse(packet, id), kind).toBe(row.messages.changed);
        expect(() => capture(row, { ...l, review: { ...l.review, comparison: { ...l.review.comparison, [row.contextKey]: packet[row.key] } } }), kind).toThrow(exactly(row.messages.captureSlot));
      }
      const foreign = [...value.eventIds.slice(0, -1), 'control_foreign'];
      expect(await refuse({ ...value, eventIds: foreign }, id), 'foreign event').toBe(row.messages.slot);
      expect(() => captureAt(row, l, sourceId, selectedClipId, eventKind, foreign), 'foreign event').toThrow(exactly(row.messages.captureSlot));
      const refused: [string, unknown][] = [['omitted', undefined], ['null', null], ['scalar', selectedEventIds[0]], ['Boolean', true], ['empty', []], ['duplicate', [selectedEventIds[0], selectedEventIds[0]]], ['coerced', [1, 2]],
        ['oversized', Array.from({ length: 513 }, (_, index) => 'control_' + index)]];
      for (const [title, eventIds] of refused) {
        const packet = { ...value, eventIds };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false); expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => captureAt(row, l, sourceId, selectedClipId, eventKind, eventIds), title).toThrow(exactly(row.messages.captureSlot));
      }
    });
    it('refuses a draft without an observed comparison, complete originals or explicit IDs, with its own messages', async () => {
      const id = await prepared(), l = await local(id);
      expect(() => capture(row, { ...l, review: undefined as unknown as Local['review'] }), 'no review').toThrow(exactly(row.messages.contextStale));
      expect(() => capture(row, { ...l, variant: undefined as unknown as Local['variant'] }), 'no variant').toThrow(exactly(row.messages.contextStale));
      const comparison: Any = { ...l.review.comparison }; delete comparison[row.contextKey];
      expect(() => capture(row, { ...l, review: { ...l.review, comparison: comparison as Local['review']['comparison'] } }), 'missing originals').toThrow(exactly(row.messages.contextIncomplete));
      for (const [title, trackId, clipId] of [['omitted track', undefined, selectedClipId], ['number track', 1, selectedClipId], ['Boolean track', true, selectedClipId], ['omitted clip', sourceId, undefined], ['number clip', sourceId, 1], ['Boolean clip', sourceId, false]] as const)
        expect(() => captureAt(row, l, trackId, clipId, eventKind, selectedEventIds), title).toThrow(exactly(row.messages.ids));
      const captured = capture(row, l);
      expect(() => produce(row, captured, { project: l.project, variant: undefined }), 'no variant to produce for').toThrow(exactly(row.messages.contextStale));
    });
    it('refuses every event kind but the two recorded ones in Main and in the draft, and the draft pins its captured kind', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id);
      for (const [title, kind] of KINDS_REFUSED) {
        const packet = { ...value, eventKind: kind };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false); expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => captureAt(row, l, sourceId, selectedClipId, kind, selectedEventIds), title).toThrow(exactly(row.messages.captureSlot));
      }
      const captured = capture(row, l); captured.eventKind = eventKind === 'control' ? 'bend' : 'control';
      expect(() => produce(row, captured, l), 'the other kind').toThrow(exactly(row.messages.modelStale));
    });
  });

  // Each edit has its own eligibility function and its own producer order, so these run through every edit.
  describe.each(ROWS.map(row => [row.action, row] as const))('recorded sources, originals, pins and owner flags through %s', (_action, row) => {
    const SOURCES: [string, (value: Any, clip: Any, context: Any) => void][] = [
      ['note map identity', (_value, clip) => { (Object.values(clip.notes)[0] as Any).id = 'wrong_note'; }],
      ['missing note order', (_value, clip) => { clip.noteOrder = []; }],
      ['duplicate note order', (_value, clip) => { clip.noteOrder.push(clip.noteOrder[0]); }],
      ['missing controller order', (_value, clip) => { clip.controlOrder = []; }],
      ['missing bend order', (_value, clip) => { clip.pitchBendOrder = []; }],
      ['unsafe note end', (_value, clip) => { (Object.values(clip.notes)[0] as Any).durationTicks = Number.MAX_SAFE_INTEGER; }],
      ['unsafe clip end', (_value, clip) => { clip.startTick = Number.MAX_SAFE_INTEGER - 1000; }],
      ['unsafe canonical clip revision', (_value, clip) => { clip.revision = Number.MAX_SAFE_INTEGER; }],
      ['missing track membership', (value, clip, context) => { value.expectedTrack.clipIds = value.expectedTrack.clipIds.filter((id: string) => id !== clip.id); context.tracks[sourceId] = structuredClone(value.expectedTrack); }],
      ['duplicate track membership', (value, clip, context) => { value.expectedTrack.clipIds.push(clip.id); context.tracks[sourceId] = structuredClone(value.expectedTrack); }],
      ['missing take membership', (_value, _clip, context) => { context.takeLanes[laneIds[0]].clipIds = []; }],
      ['duplicate take membership', (_value, clip, context) => { context.takeLanes[laneIds[0]].clipIds.push(clip.id); }],
      ['foreign take owner', (_value, _clip, context) => { context.takeLanes[laneIds[0]].trackId = newSourceId; }],
      ['two take memberships', (_value, clip, context) => { context.takeLanes[laneIds[1]].clipIds.push(clip.id); }],
    ];
    it.each(SOURCES.filter(([title]) => !row.sourcesAdmitted?.includes(title)))('withholds an invalid recorded source (%s) in the draft and in Main', async (_title, change) => {
      const id = await prepared(), value = await request(row, id), clip = value.expectedClip, context = value[row.key];
      change(value, clip, context); context.clips[selectedClipId] = structuredClone(clip);
      expect(row.eligible(context, value.expectedTrack, clip, value.eventKind, value.eventIds)).toBe(false);
      const l = await local(id); (l.review.comparison as unknown as Any)[row.contextKey] = context;
      expect(() => capture(row, l)).toThrow(new RegExp(`^(${exactly(row.messages.captureSlot).source.slice(1, -1)}|${exactly(row.messages.contextIncomplete).source.slice(1, -1)})$`));
      expect(await refuse(value, id)).toBe(row.messages.changed);
    });
    // Main compares the request's clip and track originals, and the draft its capture's clip, inside the edit's own eligibility.
    const EXACT: [string, (value: Any) => void][] = [
      ['selected clip name', value => { value.expectedClip.name += ' changed'; }],
      ['selected clip revision', value => { value.expectedClip.revision++; }],
      ['selected clip creator', value => { value.expectedClip.createdBy += ' changed'; }],
      ['selected clip owner', value => { value.expectedClip.trackId = newSourceId; }],
      ['selected clip gain', value => { value.expectedClip.gainDb++; }],
      ['selected clip fade', value => { value.expectedClip.fadeIn.durationTicks++; }],
      ['track name', value => { value.expectedTrack.name += ' forged'; }],
      ['track revision', value => { value.expectedTrack.revision++; }],
      ['track creation', value => { expect(value.expectedTrack.createdAt).not.toBe('2026-10-15T10:00:00.000Z'); value.expectedTrack.createdAt = '2026-10-15T10:00:00.000Z'; }],
    ];
    it('rejects each changed context original without changing the branch', async () => {
      const id = await prepared(), original = await request(row, id);
      for (const [title, change] of EXACT) {
        const value = structuredClone(original);
        change(value);
        expect(await refuse(value, id), title).toBe(row.messages.slot);
      }
    });
    it('the draft pins its captured separate full chosen clip original', async () => {
      const id = await prepared(), l = await local(id), captured = capture(row, l); (captured.clip as Any).gainDb++;
      expect(() => produce(row, captured, l)).toThrow(exactly(row.messages.modelStale));
    });
    const PINS: [string, (captured: Any) => void][] = [
      ['selection order', captured => { captured.eventIds.reverse(); }],
      ['selection, emptied', captured => { captured.eventIds = []; }],
      ['selected originals order', captured => { captured.events.reverse(); }],
      ['selected event value', captured => { captured.events[0].value = 0.3; }],
      ['selected event metadata', captured => { captured.events[0].updatedBy = 'forged'; }],
      ['selected event without extra authority', captured => { Object.assign(captured.events[0], { actor: 'forged' }); }],
      ['selected events, all present', captured => { captured.events.pop(); }],
      ['selected event controller', captured => { captured.events[0].controller = captured.events[0].controller === 1 ? 2 : 1; }],
    ];
    it('pins each draft original against an isolated copy of one comparison', async () => {
      const original = await local(await prepared());
      for (const [title, change] of PINS) {
        const l = structuredClone(original), captured = capture(row, l);
        change(captured);
        expect(() => produce(row, captured, l), title).toThrow(exactly(row.messages.modelStale));
      }
    });
    const FLAGS: [string, (project: AIMuseProject) => void][] = [
      ['an armed, frozen and collapsed owner with monitor input and MIDI references', p => { const track = p.tracks[sourceId]; track.armed = true; track.frozen = true; track.collapsed = true; track.routing = { ...track.routing, inputDeviceId: 'Recorded input <img src=x> &🙂', inputChannels: [0, 7, 0], midiInputDeviceId: 'Recorded MIDI input', midiOutputDeviceId: 'Recorded MIDI output', monitor: 'on' }; }],
      ['a nested owner with the same flags', p => { p.tracks[sourceId].parentId = parentId!; p.tracks[parentId!].childTrackIds = [sourceId]; p.trackOrder = p.trackOrder.filter(id => id !== sourceId); const track = p.tracks[sourceId]; track.armed = true; track.frozen = true; track.collapsed = true; track.routing = { ...track.routing, inputDeviceId: 'Recorded input', inputChannels: [0, 7, 0], midiInputDeviceId: 'Recorded MIDI input', midiOutputDeviceId: 'Recorded MIDI output', monitor: 'on' }; }],
    ];
    it.each(FLAGS)('commits on %s, keeping every other record', async (_title, change) => {
      changeStoredMain(change); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id), { last } = dispatched();
      expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED);
      const tx = last(); expectOperations(row, tx, before, value); expectEdited(row, before, (await projects.getBranch(id))!, tx.operations);
    });
  });
});
