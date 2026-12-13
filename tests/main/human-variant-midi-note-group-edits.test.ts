import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ZodError } from 'zod';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, applyProjectTransaction, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import * as core from '@aimuse/core';
import { musicalNoteValues } from '../../src/common/midi-note-clipboard';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { MIDI_NOTE_GROUP_EDIT_ACTIONS, MIDI_NOTE_GROUP_EDITS, type MidiNoteGroupEditAction } from '../../src/main/human-variant-midi-note-group-edits';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import { deleteNoteGroup, noteGroupUpdates, previewNoteGroup, previewNoteVelocities, selectedNotes } from '../../src/renderer/midi-note-group';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiNoteGroupDraft, MIDI_NOTE_GROUP_DRAFTS, midiNoteGroupEditRequest, type MidiNoteGroupDraftAction, type MidiNoteGroupDraftCapture } from '../../src/renderer/variant-midi-note-group-drafts';

// The eight group edits of recorded MIDI notes (transpose, quantize, humanize, arpeggiate, legato, move, resize and shift
// velocities) share one handler and one draft model, driven by tables. Each row below checks one edit's own values,
// messages, operations and label in both layers. The shared steps run once per operation kind: through transposition,
// whose edit is one Core semantic operation, and through the group move, whose edit is one canonical update per touched
// note. The recorded-source refusals and the fixture variants that reach only eligibility run through one edit per
// eligibility function, and the variants that reach an edit's own preview through every edit. Each edit's own musical
// rules follow. The cases come from the per-edit files this suite replaced.

type Any = Record<string, any>;
/** The draft capture's arguments after its action, as the old per-edit capture functions took them. */
type DraftArgs = Parameters<typeof captureMidiNoteGroupDraft> extends [unknown, ...infer Rest] ? Rest : never;
/** The fixture's recorded IDs a case may use: the owner track, the selected clip and the current selection. */
interface Fixture { sourceId: string; clipId: string; noteIds: string[] }
/** Changes Main's recorded project before the variant is branched; it may return the selection to use instead. */
type Setup = (project: AIMuseProject, fixture: Fixture) => string[] | void;
/** A case: authored request fields over the row's own, an optional change to Main's recorded project, an optional selection, and the old file's own checks of the request. */
interface Item { title: string; fields: Any; setup?: Setup; select?: (ids: string[]) => string[]; checks?: (value: Any) => void; /** How many selected notes the unchanged preview still touches, where the old file pinned it. */ touched?: number }
interface Row {
  action: MidiNoteGroupEditAction;
  /** One Core semantic operation on the selection, one canonical note update per touched note, or one deletion per selected note. */
  kind: 'semantic' | 'update' | 'delete';
  /** The request key of the captured complete context, and the comparison key holding it. */
  key: string; contextKey: string;
  /** The transaction label before the variant name, and the client operation id prefix, of the original handler. */
  label: string; operationId: string;
  /** The original handler's and draft's own refusals, and the comparison guard's text for the edit. */
  messages: { stale: string; changed: string; slot: string; invalid: string; unchanged?: string; observed: string; contextStale: string; contextIncomplete: string; ids: string; captureSlot: string; modelStale: string; modelUnchanged?: string };
  /** The authored request fields under which the fixture's selected notes change. */
  fields: Any;
  /** The draft producer's authored values for request fields, in the old producer's argument order. */
  values(fields: Any): unknown[];
  /** The Main operations for the clip and selection, built without the tables. */
  operations(clip: MidiClip, noteIds: string[], fields: Any): ProjectOperation[];
  /** The edit's own preview of a request's selected notes, from the common module. */
  preview(value: Any): Any;
  /** The edit's own recorded-source eligibility, from the common module. Main and the draft must use this very function. */
  eligible(context: Any, track: Any, clip: Any, noteIds: string[]): boolean;
  /** The fewest notes a selection may hold. */
  minimum: number;
  /** Each selected note gains a copy, appended after the recorded notes. */
  copies?: true;
  /** Request field values the strict schema refuses; the draft producer refuses them too. */
  malformed: [title: string, fields: Any][];
  /** Authored values the draft producer refuses as given, beyond single malformed fields. */
  raw?: [title: string, values: unknown[]][];
  /** Valid settings that change no selected note. */
  unchanged: Item[];
  /** Valid settings the edit's preview refuses for the recorded notes. */
  invalid: Item[];
}
const TRANSPOSE: Row = {
  action: 'transpose-midi-notes', kind: 'semantic', key: 'expectedMidiNoteTransposition', contextKey: 'variantMidiNoteTranspositionContext',
  label: 'Transpose variant MIDI notes: ', operationId: 'human-variant-midi-note-transposition',
  messages: {
    stale: 'Variant comparison changed. Compare again before transposing recorded MIDI notes.',
    changed: 'Variant complete MIDI note transposition originals changed. Compare again before transposing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author whole semitones from minus127 to127 with valid full note originals.',
    unchanged: 'These semitones leave selected note pitches unchanged. Choose transposition before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note transposition originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes to transpose.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before transposing.',
    modelUnchanged: 'Choose semitones that change selected note pitches before saving.',
  },
  fields: { semitones: 12 }, values: f => [f.semitones],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'transpose', semitones: f.semitones, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteTranspositionPreview(value.expectedClip, value.noteIds, value.semitones),
  eligible: common.isHumanVariantMidiNoteTranspositionEligible,
  minimum: 1,
  malformed: [['below the minimum', { semitones: -128 }], ['above the maximum', { semitones: 128 }], ['a fraction', { semitones: 0.5 }], ['a numeric string', { semitones: '12' }], ['a blank string', { semitones: '' }], ['a Boolean', { semitones: true }], ['null', { semitones: null }],
    ['omitted', { semitones: undefined }], ['NaN', { semitones: Number.NaN }], ['Infinity', { semitones: Number.POSITIVE_INFINITY }], ['an unsafe integer', { semitones: Number.MAX_SAFE_INTEGER + 1 }]],
  unchanged: [
    { title: 'zero semitones', fields: { semitones: 0 }, touched: 2 },
    { title: 'fully upper-clamped pitches', fields: { semitones: 127 }, touched: 2, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) clip.notes[id].pitch = 127; } },
    { title: 'fully lower-clamped pitches', fields: { semitones: -127 }, touched: 2, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) clip.notes[id].pitch = 0; } },
  ],
  invalid: [],
};
const QUANTIZE: Row = {
  action: 'quantize-midi-notes', kind: 'semantic', key: 'expectedMidiNoteQuantization', contextKey: 'variantMidiNoteQuantizationContext',
  label: 'Quantize variant MIDI notes: ', operationId: 'human-variant-midi-note-quantization',
  messages: {
    stale: 'Variant comparison changed. Compare again before quantizing recorded MIDI notes.',
    changed: 'Variant complete MIDI note quantization originals changed. Compare again before quantizing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe positive whole grid and finite strength from zero to one with safe resulting note timing.',
    unchanged: 'These settings leave selected note starts unchanged. Choose quantization before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note quantization originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes to quantize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before quantizing.',
    modelUnchanged: 'Choose settings that change selected note starts before saving.',
  },
  fields: { gridTicks: 240, strength: 1 }, values: f => [{ gridTicks: f.gridTicks, strength: f.strength }],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'quantize', gridTicks: f.gridTicks, strength: f.strength, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteQuantizationPreview(value.expectedClip, value.noteIds, { gridTicks: value.gridTicks, strength: value.strength }),
  eligible: common.isHumanVariantMidiNoteQuantizationEligible,
  minimum: 1,
  malformed: [['a zero grid', { gridTicks: 0 }], ['a negative grid', { gridTicks: -1 }], ['a fraction grid', { gridTicks: 0.5 }], ['a numeric string grid', { gridTicks: '240' }], ['a blank string grid', { gridTicks: '' }], ['a Boolean grid', { gridTicks: true }], ['a null grid', { gridTicks: null }],
    ['an omitted grid', { gridTicks: undefined }], ['a NaN grid', { gridTicks: Number.NaN }], ['an Infinity grid', { gridTicks: Number.POSITIVE_INFINITY }], ['an unsafe integer grid', { gridTicks: Number.MAX_SAFE_INTEGER + 1 }],
    ['a negative strength', { strength: -0.1 }], ['a strength above one', { strength: 1.1 }], ['a numeric string strength', { strength: '0.5' }], ['a blank string strength', { strength: '' }], ['a Boolean strength', { strength: true }], ['a null strength', { strength: null }],
    ['an omitted strength', { strength: undefined }], ['a NaN strength', { strength: Number.NaN }], ['an Infinity strength', { strength: Number.POSITIVE_INFINITY }]],
  raw: [['absent settings', [undefined]], ['settings without a strength', [{ gridTicks: 240 }]], ['an extra setting', [{ gridTicks: 240, strength: 1, actor: HUMAN_ACTOR }]]],
  unchanged: [
    { title: 'zero strength', fields: { strength: 0 }, touched: 2 },
    { title: 'a unit grid', fields: { gridTicks: 1, strength: 1 }, touched: 2 },
    { title: 'a subnormal strength rounded to the original starts', fields: { strength: Number.MIN_VALUE }, touched: 2 },
    { title: 'already aligned notes', fields: {}, touched: 2, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; clip.notes[f.noteIds[0]].startTick = 240; clip.notes[f.noteIds[1]].startTick = 0; } },
  ],
  invalid: [
    { title: 'one resulting note end beyond safe timing', fields: { gridTicks: Number.MAX_SAFE_INTEGER, strength: 1 }, select: ids => [ids[1]], setup: (p, f) => { const note = (p.clips[f.clipId] as MidiClip).notes[f.noteIds[0]]; note.startTick = Number.MAX_SAFE_INTEGER - 4; note.durationTicks = 3; } },
  ],
};
const HUMANIZE: Row = {
  action: 'humanize-midi-notes', kind: 'semantic', key: 'expectedMidiNoteHumanization', contextKey: 'variantMidiNoteHumanizationContext',
  label: 'Humanize variant MIDI notes: ', operationId: 'human-variant-midi-note-humanization',
  messages: {
    stale: 'Variant comparison changed. Compare again before humanizing recorded MIDI notes.',
    changed: 'Variant complete MIDI note humanization originals changed. Compare again before humanizing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe integer seed, nonnegative safe timing ticks and velocity amount from zero to one with safe full note timing.',
    unchanged: 'These settings leave selected note starts and velocities unchanged. Choose humanization before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note humanization originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes to humanize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before humanizing.',
    modelUnchanged: 'Choose settings that change selected note starts or velocities before saving.',
  },
  fields: { seed: 42, timingTicks: 18, velocityAmount: 0.08 }, values: f => [{ seed: f.seed, timingTicks: f.timingTicks, velocityAmount: f.velocityAmount }],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'humanize', seed: f.seed, timingTicks: f.timingTicks, velocityAmount: f.velocityAmount, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteHumanizationPreview(value.expectedClip, value.noteIds, { seed: value.seed, timingTicks: value.timingTicks, velocityAmount: value.velocityAmount }),
  eligible: common.isHumanVariantMidiNoteHumanizationEligible,
  minimum: 1,
  malformed: [['an omitted seed', { seed: undefined }], ['a null seed', { seed: null }], ['a string seed', { seed: '42' }], ['a Boolean seed', { seed: true }], ['a fraction seed', { seed: 0.5 }], ['a NaN seed', { seed: Number.NaN }], ['an Infinity seed', { seed: Number.POSITIVE_INFINITY }],
    ['a negative Infinity seed', { seed: Number.NEGATIVE_INFINITY }], ['an unsafe positive seed', { seed: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative seed', { seed: -Number.MAX_SAFE_INTEGER - 1 }],
    ['omitted timing', { timingTicks: undefined }], ['null timing', { timingTicks: null }], ['string timing', { timingTicks: '18' }], ['Boolean timing', { timingTicks: true }], ['negative timing', { timingTicks: -1 }], ['fraction timing', { timingTicks: 0.5 }], ['NaN timing', { timingTicks: Number.NaN }],
    ['Infinity timing', { timingTicks: Number.POSITIVE_INFINITY }], ['negative Infinity timing', { timingTicks: Number.NEGATIVE_INFINITY }], ['unsafe timing', { timingTicks: Number.MAX_SAFE_INTEGER + 1 }], ['subnormal timing', { timingTicks: Number.MIN_VALUE }],
    ['an omitted velocity amount', { velocityAmount: undefined }], ['a null velocity amount', { velocityAmount: null }], ['a string velocity amount', { velocityAmount: '0.08' }], ['a Boolean velocity amount', { velocityAmount: true }], ['a negative velocity amount', { velocityAmount: -0.1 }],
    ['a velocity amount above one', { velocityAmount: 1.1 }], ['a NaN velocity amount', { velocityAmount: Number.NaN }], ['an Infinity velocity amount', { velocityAmount: Number.POSITIVE_INFINITY }], ['a negative Infinity velocity amount', { velocityAmount: Number.NEGATIVE_INFINITY }]],
  raw: [['absent settings', [undefined]], ['null settings', [null]], ['array settings', [[]]], ['an extra setting', [{ seed: 42, timingTicks: 18, velocityAmount: 0.08, gridTicks: 1 }]]],
  unchanged: [
    { title: 'zero timing and velocity amounts', fields: { timingTicks: 0, velocityAmount: 0 }, touched: 2 },
    { title: 'a subnormal velocity amount', fields: { timingTicks: 0, velocityAmount: Number.MIN_VALUE }, touched: 2 },
  ],
  invalid: [],
};
const ARPEGGIATE: Row = {
  action: 'arpeggiate-midi-notes', kind: 'semantic', key: 'expectedMidiNoteArpeggiation', contextKey: 'variantMidiNoteArpeggiationContext',
  label: 'Arpeggiate variant MIDI notes: ', operationId: 'human-variant-midi-note-arpeggiation',
  messages: {
    stale: 'Variant comparison changed. Compare again before arpeggiating recorded MIDI notes.',
    changed: 'Variant complete MIDI note arpeggiation originals changed. Compare again before arpeggiating.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a positive safe whole step in ticks with valid source and proposed full note ends.',
    unchanged: 'This step leaves selected note timing unchanged. Choose a step that changes musical timing before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note arpeggiation originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes to arpeggiate.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before arpeggiating.',
    modelUnchanged: 'Choose a positive step that changes selected note timing before saving.',
  },
  fields: { stepTicks: 12 }, values: f => [f.stepTicks],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'arpeggiate', stepTicks: f.stepTicks, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteArpeggiationPreview(value.expectedClip, value.noteIds, value.stepTicks),
  eligible: common.isHumanVariantMidiNoteArpeggiationEligible,
  minimum: 1,
  malformed: [['a zero step', { stepTicks: 0 }], ['a negative step', { stepTicks: -1 }], ['a fraction step', { stepTicks: 0.5 }], ['a numeric string step', { stepTicks: '12' }], ['a blank string step', { stepTicks: '' }], ['a Boolean step', { stepTicks: true }], ['a null step', { stepTicks: null }],
    ['an omitted step', { stepTicks: undefined }], ['a NaN step', { stepTicks: Number.NaN }], ['an Infinity step', { stepTicks: Number.POSITIVE_INFINITY }], ['a negative Infinity step', { stepTicks: Number.NEGATIVE_INFINITY }], ['an unsafe integer step', { stepTicks: Number.MAX_SAFE_INTEGER + 1 }], ['an object step', { stepTicks: {} }]],
  raw: [['no authored step', []]],
  unchanged: [
    { title: 'already spaced uncapped timing', fields: { stepTicks: 150 }, touched: 2 },
    { title: 'a single unchanged start and length', fields: { stepTicks: 47 }, select: ids => [ids[1]], touched: 1 },
    { title: 'a single note at the maximum valid step', fields: { stepTicks: Number.MAX_SAFE_INTEGER }, select: ids => [ids[1]], touched: 1 },
    { title: 'two already spaced one-tick lengths', fields: { stepTicks: 1 }, touched: 2, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; clip.notes[f.noteIds[1]].startTick = 0; clip.notes[f.noteIds[0]].startTick = 1; for (const id of f.noteIds) clip.notes[id].durationTicks = 1; } },
  ],
  invalid: [
    { title: 'a safe proposed start with an unsafe full end', fields: { stepTicks: Number.MAX_SAFE_INTEGER - 1 }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) { clip.notes[id].startTick = 1; clip.notes[id].durationTicks = 1; } } },
    { title: 'a maximum step whose second full end overflows', fields: { stepTicks: Number.MAX_SAFE_INTEGER }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) { clip.notes[id].startTick = 0; clip.notes[id].durationTicks = 1; } } },
    { title: 'an unsafe three-note step multiplication', fields: { stepTicks: 4503599627370496 }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of clip.noteOrder) { clip.notes[id].startTick = 0; clip.notes[id].durationTicks = 1; } return [...clip.noteOrder]; } },
  ],
};
const LEGATO: Row = {
  action: 'legato-midi-notes', kind: 'semantic', key: 'expectedMidiNoteLegato', contextKey: 'variantMidiNoteLegatoContext',
  label: 'Legato variant MIDI notes: ', operationId: 'human-variant-midi-note-legato',
  messages: {
    stale: 'Variant comparison changed. Compare again before applying legato to recorded MIDI notes.',
    changed: 'Variant complete MIDI note legato originals changed. Compare again before applying legato to.',
    slot: 'Choose one complete compatible MIDI clip and two to512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe whole gap in ticks with safe proposed full note ends.',
    unchanged: 'This gap leaves selected note lengths unchanged. Choose legato before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note legato originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes for legato.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and two to512 unique recorded notes with safe originals and canonical metadata revisions.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before applying legato to.',
    modelUnchanged: 'Choose a gap that changes selected note lengths before saving.',
  },
  fields: { gapTicks: 0 }, values: f => [f.gapTicks],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'legato', gapTicks: f.gapTicks, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteLegatoPreview(value.expectedClip, value.noteIds, value.gapTicks),
  eligible: common.isHumanVariantMidiNoteLegatoEligible,
  minimum: 2,
  malformed: [['an omitted gap', { gapTicks: undefined }], ['a null gap', { gapTicks: null }], ['a string gap', { gapTicks: '0' }], ['a Boolean gap', { gapTicks: true }], ['a fraction gap', { gapTicks: 0.5 }], ['a NaN gap', { gapTicks: Number.NaN }], ['an Infinity gap', { gapTicks: Number.POSITIVE_INFINITY }],
    ['a negative Infinity gap', { gapTicks: Number.NEGATIVE_INFINITY }], ['an unsafe positive gap', { gapTicks: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative gap', { gapTicks: -Number.MAX_SAFE_INTEGER - 1 }]],
  unchanged: [
    { title: 'an existing exact gap', fields: { gapTicks: 103 }, touched: 1 },
    { title: 'equal starts already at the minimum length', fields: { gapTicks: 0 }, touched: 1, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) { clip.notes[id].startTick = 100; clip.notes[id].durationTicks = 1; } } },
    { title: 'a maximum gap already at the minimum length', fields: { gapTicks: Number.MAX_SAFE_INTEGER }, touched: 1, setup: (p, f) => { (p.clips[f.clipId] as MidiClip).notes[f.noteIds[1]].durationTicks = 1; } },
  ],
  invalid: [
    { title: 'a resulting duration beyond safe timing', fields: { gapTicks: -Number.MAX_SAFE_INTEGER }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; clip.notes[f.noteIds[1]].startTick = 0; clip.notes[f.noteIds[1]].durationTicks = 1; clip.notes[f.noteIds[0]].startTick = 1; clip.notes[f.noteIds[0]].durationTicks = 1; } },
    { title: 'a resulting full end beyond safe timing', fields: { gapTicks: -Number.MAX_SAFE_INTEGER }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; clip.notes[f.noteIds[1]].startTick = 1; clip.notes[f.noteIds[1]].durationTicks = 1; clip.notes[f.noteIds[0]].startTick = 1; clip.notes[f.noteIds[0]].durationTicks = 1; } },
  ],
};
const MOVE: Row = {
  action: 'move-midi-notes', kind: 'update', key: 'expectedMidiNoteMove', contextKey: 'variantMidiNoteMoveContext',
  label: 'Move variant MIDI notes: ', operationId: 'human-variant-midi-note-move',
  messages: {
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI notes.',
    changed: 'Variant complete MIDI note group move originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a group move that changes selected MIDI notes before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note group move originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes for a group move.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before moving notes.',
    modelUnchanged: 'Author a group move that changes at least one selected note before saving.',
  },
  fields: { deltaTicks: 12, deltaPitch: 1 }, values: f => [f.deltaTicks, f.deltaPitch],
  operations: (clip, ids, f) => noteGroupUpdates(clip, previewNoteGroup(selectedNotes(clip, ids), 'move', f.deltaTicks, f.deltaPitch)),
  preview: value => common.humanVariantMidiNoteMovePreview(value.expectedClip, value.noteIds, value.deltaTicks, value.deltaPitch),
  eligible: common.isHumanVariantMidiNoteMoveEligible,
  minimum: 1,
  malformed: [['an omitted tick delta', { deltaTicks: undefined }], ['a null tick delta', { deltaTicks: null }], ['a Boolean tick delta', { deltaTicks: true }], ['a string tick delta', { deltaTicks: '1' }], ['a fraction tick delta', { deltaTicks: 1.5 }],
    ['an unsafe positive tick delta', { deltaTicks: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative tick delta', { deltaTicks: -Number.MAX_SAFE_INTEGER - 1 }], ['a NaN tick delta', { deltaTicks: Number.NaN }], ['an Infinity tick delta', { deltaTicks: Number.POSITIVE_INFINITY }],
    ['an omitted pitch delta', { deltaPitch: undefined }], ['a null pitch delta', { deltaPitch: null }], ['a Boolean pitch delta', { deltaPitch: true }], ['a string pitch delta', { deltaPitch: '1' }], ['a fraction pitch delta', { deltaPitch: 1.5 }],
    ['an unsafe positive pitch delta', { deltaPitch: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative pitch delta', { deltaPitch: -Number.MAX_SAFE_INTEGER - 1 }], ['a NaN pitch delta', { deltaPitch: Number.NaN }], ['an Infinity pitch delta', { deltaPitch: Number.POSITIVE_INFINITY }]],
  unchanged: [
    { title: 'both explicit zero deltas', fields: { deltaTicks: 0, deltaPitch: 0 } },
    { title: 'a joint move with both shared dimensions saturated', fields: { deltaTicks: -12, deltaPitch: 1 }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) { clip.notes[id].startTick = 0; clip.notes[id].pitch = 127; } },
      checks: value => { const preview = common.humanVariantMidiNoteMovePreview(value.expectedClip, value.noteIds, value.deltaTicks, value.deltaPitch); expect(preview.boundedDeltaTicks).toBe(-0); expect(preview.boundedDeltaPitch).toBe(0); } },
  ],
  invalid: [],
};
const RESIZE: Row = {
  action: 'resize-midi-notes', kind: 'update', key: 'expectedMidiNoteResize', contextKey: 'variantMidiNoteResizeContext',
  label: 'Resize variant MIDI notes: ', operationId: 'human-variant-midi-note-resize',
  messages: {
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI note lengths.',
    changed: 'Variant complete MIDI note group resize originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a group resize that changes selected MIDI notes before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note group resize originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes for a group resize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before resizing notes.',
    modelUnchanged: 'Author a group resize that changes at least one selected note before saving.',
  },
  fields: { deltaTicks: 12 }, values: f => [f.deltaTicks],
  operations: (clip, ids, f) => noteGroupUpdates(clip, previewNoteGroup(selectedNotes(clip, ids), 'resize', f.deltaTicks)),
  preview: value => common.humanVariantMidiNoteResizePreview(value.expectedClip, value.noteIds, value.deltaTicks),
  eligible: common.isHumanVariantMidiNoteResizeEligible,
  minimum: 1,
  malformed: [['an omitted delta', { deltaTicks: undefined }], ['a null delta', { deltaTicks: null }], ['a Boolean delta', { deltaTicks: true }], ['a string delta', { deltaTicks: '1' }], ['a fraction delta', { deltaTicks: 1.5 }],
    ['an unsafe positive delta', { deltaTicks: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative delta', { deltaTicks: -Number.MAX_SAFE_INTEGER - 1 }], ['a NaN delta', { deltaTicks: Number.NaN }], ['an Infinity delta', { deltaTicks: Number.POSITIVE_INFINITY }]],
  unchanged: [
    { title: 'an explicit zero duration delta', fields: { deltaTicks: 0 }, checks: value => { expect(common.humanVariantMidiNoteResizePreview(value.expectedClip, value.noteIds, value.deltaTicks).boundedDeltaTicks).toBe(0); } },
    { title: 'a one-tick shortest selected note', fields: { deltaTicks: -12 }, setup: (p, f) => { (p.clips[f.clipId] as MidiClip).notes[f.noteIds[1]].durationTicks = 1; },
      checks: value => { expect(common.humanVariantMidiNoteResizePreview(value.expectedClip, value.noteIds, value.deltaTicks).boundedDeltaTicks).toBe(0); } },
    { title: 'a selected full end at the safe maximum', fields: { deltaTicks: 12 }, setup: (p, f) => { const note = (p.clips[f.clipId] as MidiClip).notes[f.noteIds[0]]; note.startTick = Number.MAX_SAFE_INTEGER - note.durationTicks; },
      checks: value => { expect(common.humanVariantMidiNoteResizePreview(value.expectedClip, value.noteIds, value.deltaTicks).boundedDeltaTicks).toBe(0); } },
  ],
  invalid: [],
};
const SHIFT_VELOCITIES: Row = {
  action: 'shift-midi-note-velocities', kind: 'update', key: 'expectedMidiNoteVelocityShift', contextKey: 'variantMidiNoteVelocityShiftContext',
  label: 'Shift variant MIDI note velocities: ', operationId: 'human-variant-midi-note-velocity-shift',
  messages: {
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI note velocities.',
    changed: 'Variant complete MIDI note velocity shift originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a velocity shift that changes selected MIDI notes before saving.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note velocity shift originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes for a velocity shift.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before shifting velocities.',
    modelUnchanged: 'Author a velocity shift that changes at least one selected note before saving.',
  },
  fields: { velocityDelta: 0.125 }, values: f => [f.velocityDelta],
  operations: (clip, ids, f) => noteGroupUpdates(clip, previewNoteVelocities(selectedNotes(clip, ids), f.velocityDelta)),
  preview: value => common.humanVariantMidiNoteVelocityShiftPreview(value.expectedClip, value.noteIds, value.velocityDelta),
  eligible: common.isHumanVariantMidiNoteVelocityShiftEligible,
  minimum: 1,
  malformed: [['an omitted shift', { velocityDelta: undefined }], ['a null shift', { velocityDelta: null }], ['a Boolean shift', { velocityDelta: true }], ['a string shift', { velocityDelta: '0.125' }], ['an array shift', { velocityDelta: [] }], ['an object shift', { velocityDelta: {} }],
    ['a NaN shift', { velocityDelta: Number.NaN }], ['an Infinity shift', { velocityDelta: Number.POSITIVE_INFINITY }], ['a negative Infinity shift', { velocityDelta: Number.NEGATIVE_INFINITY }]],
  unchanged: [
    { title: 'a zero shift', fields: { velocityDelta: 0 } },
    { title: 'a negative zero shift', fields: { velocityDelta: -0 } },
    { title: 'an upper-saturated peer', fields: { velocityDelta: 0.125 }, setup: (p, f) => { (p.clips[f.clipId] as MidiClip).notes[f.noteIds[0]].velocity = 1; } },
    { title: 'a lower-saturated peer', fields: { velocityDelta: -0.125 }, setup: (p, f) => { (p.clips[f.clipId] as MidiClip).notes[f.noteIds[1]].velocity = 0; } },
    { title: 'the full dynamic range', fields: { velocityDelta: 0.9 }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; clip.notes[f.noteIds[0]].velocity = 1; clip.notes[f.noteIds[1]].velocity = 0; } },
    { title: 'a nonzero shift below one unit in the last place', fields: { velocityDelta: Number.MIN_VALUE }, setup: (p, f) => { const clip = p.clips[f.clipId] as MidiClip; for (const id of f.noteIds) clip.notes[id].velocity = 0.5; } },
  ],
  invalid: [],
};
const REMOVE: Row = {
  action: 'delete-midi-notes', kind: 'delete', key: 'expectedMidiNotePhraseRemoval', contextKey: 'variantMidiNotePhraseRemovalContext',
  label: 'Remove variant MIDI notes: ', operationId: 'human-variant-midi-note-phrase-removal',
  messages: {
    stale: 'Variant comparison changed. Compare again before removing recorded MIDI notes.',
    changed: 'Variant complete MIDI note phrase removal originals changed. Compare again before removing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note phrase removal originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes to remove.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before removing.',
  },
  fields: {}, values: () => [],
  operations: (clip, ids) => deleteNoteGroup(clip, ids),
  preview: value => common.humanVariantMidiNotePhraseRemovalPreview(value.expectedClip, value.noteIds),
  eligible: common.isHumanVariantMidiNotePhraseRemovalEligible,
  minimum: 1,
  malformed: [],
  unchanged: [],
  invalid: [],
};
const DUPLICATE_BY_OFFSET: Row = {
  action: 'duplicate-midi-notes', kind: 'semantic', key: 'expectedMidiNoteOffsetDuplication', contextKey: 'variantMidiNoteOffsetDuplicationContext',
  label: 'Duplicate variant MIDI notes by offset: ', operationId: 'human-variant-midi-note-offset-duplication',
  messages: {
    stale: 'Variant comparison changed. Compare again before duplicating recorded MIDI notes by offset.',
    changed: 'Variant complete MIDI note offset duplication originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe originals and one exact clip revision step.',
    invalid: 'Author a signed safe whole tick offset with exact nonnegative copied starts and full ends.',
    observed: 'Variant comparison changed. Compare the current variant before editing the complete captured MIDI note offset duplication originals.',
    contextStale: 'Compare this active variant again before choosing MIDI notes for a offset duplication.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before duplicating notes by offset.',
  },
  fields: { offsetTicks: 12 }, values: f => [f.offsetTicks],
  operations: (clip, ids, f) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...ids], action: 'duplicate', offsetTicks: f.offsetTicks, expectedRevision: clip.revision }],
  preview: value => common.humanVariantMidiNoteOffsetDuplicationPreview(value.expectedClip, value.noteIds, value.offsetTicks),
  eligible: common.isHumanVariantMidiNoteOffsetDuplicationEligible,
  minimum: 1,
  copies: true,
  malformed: [['an omitted offset', { offsetTicks: undefined }], ['a null offset', { offsetTicks: null }], ['a Boolean offset', { offsetTicks: true }], ['a string offset', { offsetTicks: '1' }], ['a fraction offset', { offsetTicks: 1.5 }],
    ['an unsafe positive offset', { offsetTicks: Number.MAX_SAFE_INTEGER + 1 }], ['an unsafe negative offset', { offsetTicks: -Number.MAX_SAFE_INTEGER - 1 }], ['a NaN offset', { offsetTicks: Number.NaN }], ['an Infinity offset', { offsetTicks: Number.POSITIVE_INFINITY }]],
  raw: [['a producer offset omitted', [undefined]], ['a producer offset null', [null]]],
  unchanged: [],
  invalid: [
    { title: 'an offset whose copied start is unsafe (-24)', fields: { offsetTicks: -24 } },
    { title: 'an offset whose copied full end is unsafe (MAX_SAFE_INTEGER)', fields: { offsetTicks: Number.MAX_SAFE_INTEGER } },
    { title: 'an offset whose copied start is unsafe (-MAX_SAFE_INTEGER)', fields: { offsetTicks: -Number.MAX_SAFE_INTEGER } },
  ],
};
const ROWS: Row[] = [TRANSPOSE, QUANTIZE, HUMANIZE, ARPEGGIATE, LEGATO, MOVE, RESIZE, SHIFT_VELOCITIES, REMOVE, DUPLICATE_BY_OFFSET];
const originalAtomicWrite = persistence.atomicWriteFile;
const INVALID_REQUEST = 'Invalid named-variant request.';
const COMMITTED = { kind: 'edit', result: { status: 'committed' } };
const exactly = (message: string) => new RegExp('^' + message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
const BRANCH = 'MIDI note group proposal';
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;
/** Keys a caller might add. None belongs in a request unless it is that row's own field or context key. */
const EXTRA_KEYS = [...new Set(['actor', 'allNotes', 'boundedVelocityDelta', 'canonicalClipRevisionIncrement', 'canonicalTouchedNoteIds', 'canonicalUpdates', 'change', 'clipId', 'clipboard', 'destinationTick', 'expectedClipRevision', 'expectedNotes', 'expectedRevision', 'expectedTakeLaneId', 'gapTicks', 'gridTicks', 'noteValues', 'notes', 'offsetTicks', 'operations', 'orderedSourceNoteIds', 'primaryNoteId', 'proposedEndTick', 'remainingNoteCount', 'remainingNoteOrder', 'removedCount', 'removedNotes', 'scope', 'seed', 'semitones', 'settings', 'sourceNoteIds', 'sourceStartTick', 'stepTicks', 'strength', 'timeScale', 'timingTicks', 'valueCenter', 'valueScale', 'velocityAmount', ...ROWS.flatMap(row => [...Object.keys(row.fields), row.key, row.contextKey])])];
describe('variant MIDI note group edits', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedNoteIds: string[];
  let pristine: AIMuseProject, pristineSelection: string[];
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_NOTE_GROUP_EDIT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-note-group-')); await mkdir(root, { recursive: true });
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
    seedComp(project); makeInstrument(project); seedPhrase(project);
    pristine = structuredClone(project); pristineSelection = [...selectedNoteIds];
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
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment'|'note') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else if(mode==='note')(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+=0.01;else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }
  function seedPhrase(p:AIMuseProject) {
    const clip=p.clips[selectedClipId]as MidiClip,first=Object.values(clip.notes)[0],second={...entityBase('note',HUMAN_ACTOR),startTick:173,durationTicks:93,pitch:67,velocity:0.73456789,releaseVelocity:0.3456789,channel:12,probability:0.625},unselected={...entityBase('note',HUMAN_ACTOR),startTick:901,durationTicks:12,pitch:40,velocity:0.2,releaseVelocity:0.7,channel:1,probability:0.5};
    clip.notes[second.id]=second;clip.notes[unselected.id]=unselected;clip.noteOrder.push(second.id,unselected.id);selectedNoteIds=[second.id,first.id];
  }
  /** Starts Main again from the fixture and its selection, then applies a case's selection and setup. */
  function reset(setup?: Setup, select?: (ids: string[]) => string[]) {
    const project = structuredClone(pristine); selectedNoteIds = select ? select([...pristineSelection]) : [...pristineSelection];
    const chosen = setup?.(project, { sourceId, clipId: selectedClipId, noteIds: selectedNoteIds }); if (chosen) selectedNoteIds = chosen; state.projects.set(projectId, project);
  }
  /** The raw request a caller would send after Compare, with the row's own authored fields unless others are given. */
  async function request(row: Row, id: string, fields: Any = row.fields): Promise<Any> {
    const comparison = await compare(id), context = snapshotContext((await projects.getBranch(id))!);
    return { action: row.action, ...frame(id), expectedComparison: comparison.comparisonCapture, [row.key]: context, expectedTrack: structuredClone(context.tracks[sourceId]), expectedClip: AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]), noteIds: [...selectedNoteIds], ...fields };
  }
  type Local = Awaited<ReturnType<typeof local>>;
  /** The row's draft capture of a track, clip and selection, exactly as given, absent arguments included. */
  const captureAt = (row: Row, l: Pick<Local, 'review' | 'project' | 'variant'>, trackId: unknown, clipId: unknown, noteIds: unknown): MidiNoteGroupDraftCapture =>
    captureMidiNoteGroupDraft(row.action as MidiNoteGroupDraftAction, l.review, l.project, l.variant, trackId as string, clipId as string, noteIds as string[]);
  /** The row's draft capture of the fixture's track, clip and selection. */
  const capture = (row: Row, l: Pick<Local, 'review' | 'project' | 'variant'>) => captureAt(row, l, sourceId, selectedClipId, selectedNoteIds);
  /** The row's draft request from a capture and authored request fields, passed as the old producer's arguments. */
  const produce = (row: Row, captured: MidiNoteGroupDraftCapture, l: { project: AIMuseProject; variant: Local['variant'] | undefined }, fields: Any = row.fields): Any =>
    midiNoteGroupEditRequest(row.action as MidiNoteGroupDraftAction, captured, l.project, l.variant, row.values(fields));
  /** Expects a conflict with no effect at all and returns its message. */
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toStrictEqual(before); expect(await projects.getBranch(id)).toStrictEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
    return (response as Any).result.message as string;
  }
  /** Main's own result of the row's operations on the selection, applied by Core. */
  /** Core's own result of the row's operations; a copy's identity derives from the transaction's, so give the committed one's. */
  function canonical(row: Row, before: AIMuseProject, fields: Any = row.fields, noteIds = selectedNoteIds, txId = 'expected_main_edit') {
    const clip = before.clips[selectedClipId] as MidiClip, tx: ProjectTransaction = { id: txId, clientOperationId: 'expected_main_edit', projectId: before.id, actor: HUMAN_ACTOR, label: 'Expected MIDI note group edit', createdAt: new Date().toISOString(), checkpointPolicy: 'none', operations: row.operations(clip, noteIds, fields) };
    return applyProjectTransaction(before, tx, { authenticatedActor: HUMAN_ACTOR }).project;
  }
  /** The branch after the row's edit: the selected clip is Core's own result, and every other record stays exact. */
  function expectEdited(row: Row, before: AIMuseProject, after: AIMuseProject, fields: Any = row.fields, noteIds = selectedNoteIds, title = '', txId?: string) {
    const original = before.clips[selectedClipId] as MidiClip, clip = after.clips[selectedClipId] as MidiClip, operations = row.operations(original, noteIds, fields);
    expect(clip, title).toEqual(canonical(row, before, fields, noteIds, txId).clips[selectedClipId]); expect(clip.revision, title).toBe(original.revision + (row.kind === 'semantic' ? 1 : operations.length));
    if (row.kind === 'delete') { expect(clip.noteOrder, title).toEqual(original.noteOrder.filter(id => !noteIds.includes(id))); expect(Object.keys(clip.notes), title).toEqual(Object.keys(original.notes).filter(id => !noteIds.includes(id))); }
    else if (row.copies) {
      const copies = clip.noteOrder.slice(original.noteOrder.length); expect(clip.noteOrder.slice(0, original.noteOrder.length), title).toEqual(original.noteOrder); expect(copies, title).toHaveLength(noteIds.length); expect(Object.keys(clip.notes), title).toEqual([...Object.keys(original.notes), ...copies]);
      // Each copy's identity derives from the transaction's, in caller order; it is a new HUMAN note at revision zero with its source's values moved by the offset, and the sources stay as they were.
      if (txId !== undefined) expect(copies, title).toEqual(noteIds.map(id => 'note_' + createHash('sha256').update(`${txId}:0:${id}`).digest('hex').slice(0, 24)));
      copies.forEach((copyId, index) => { const copy = clip.notes[copyId], source = original.notes[noteIds[index]]; expect(copy, title).toMatchObject({ ...musicalNoteValues(source), startTick: source.startTick + fields.offsetTicks, id: copyId, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id }); expect(copy.updatedAt, title).toBe(copy.createdAt); });
      for (const id of noteIds) expect(clip.notes[id], title).toEqual(original.notes[id]);
    }
    else { expect(clip.noteOrder, title).toEqual(original.noteOrder); expect(Object.keys(clip.notes), title).toEqual(Object.keys(original.notes)); }
    expect(clip.controls, title).toEqual(original.controls); expect(clip.pitchBends, title).toEqual(original.pitchBends); expect(clip.controlOrder, title).toEqual(original.controlOrder); expect(clip.pitchBendOrder, title).toEqual(original.pitchBendOrder);
    for (const [id, note] of Object.entries(original.notes)) if (!noteIds.includes(id)) expect(clip.notes[id], title).toEqual(note);
    expect(after.tracks, title).toEqual(before.tracks); expect(after.takeLanes, title).toEqual(before.takeLanes); expect(after.trackOrder, title).toEqual(before.trackOrder);
    for (const [id, other] of Object.entries(before.clips)) if (id !== selectedClipId) expect(after.clips[id], title).toEqual(other);
    for (const key of retainedKeys) expect(after[key], title + ' ' + key).toEqual(before[key]); expect(after.sends, title).toEqual(before.sends); expect(after.assets, title).toEqual(before.assets);
    return { original, clip, notes: noteIds.map(id => clip.notes[id]), operations };
  }
  /** An update edit's preview reports exactly the canonical updates Main sends, built independently: their notes, their count and clip revision cost, and Core's resulting musical values. */
  function expectUpdatePreview(row: Row, value: Any, fields: Any = row.fields, title = '') {
    const clip = value.expectedClip as MidiClip, preview = row.preview(value), operations = row.operations(clip, value.noteIds, fields);
    expect(preview.canonicalTouchedNoteIds, title).toEqual(operations.map(op => 'noteId' in op ? op.noteId : ''));
    expect(preview.canonicalTouchedNoteCount, title).toBe(operations.length); expect(preview.canonicalClipRevisionIncrement, title).toBe(operations.length);
    const core = operations.length ? canonical(row, { ...main(), clips: { ...main().clips, [clip.id]: clip } }, fields, value.noteIds).clips[clip.id] as MidiClip : clip;
    expect(preview.proposedNotes, title).toEqual(value.noteIds.map((id: string) => ({ sourceNoteId: id, ...musicalNoteValues(core.notes[id]) })));
    return preview;
  }

  it('covers every table-driven MIDI note group edit exactly once, each with its own eligibility in Main and in the draft', () => {
    expect(ROWS.map(row => row.action).sort()).toEqual([...MIDI_NOTE_GROUP_EDIT_ACTIONS].sort());
    for (const row of ROWS) { expect(MIDI_NOTE_GROUP_EDITS[row.action].eligible, row.action).toBe(row.eligible); expect(MIDI_NOTE_GROUP_DRAFTS[row.action].eligible, row.action).toBe(row.eligible); }
  });

  describe.each(ROWS.map(row => [row.action, row] as const))('%s', (_action, row) => {
    it('admits only its own strict packet', async () => {
      const id = await prepared(), value = await request(row, id);
      expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
      expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', row.key, 'expectedTrack', 'expectedClip', 'noteIds', ...Object.keys(row.fields)].sort());
    });
    it('captures detached notes without authored values and builds the same strict packet through the draft', async () => {
      const id = await prepared(), l = await local(id), captured = capture(row, l), saved = structuredClone(captured);
      expect(Object.keys(captured).sort()).toEqual(['review', 'context', 'track', 'clip', 'noteIds', 'notes', 'projectName', 'variantName'].sort());
      expect(captured.noteIds).toEqual(selectedNoteIds); expect(captured.notes).toEqual(selectedNoteIds.map(note => captured.clip.notes[note]));
      expect(captured.context).toEqual(snapshotContext((await projects.getBranch(id))!)); expect((captured.review.comparison as unknown as Any)[row.contextKey]).toEqual(captured.context);
      const packet = produce(row, captured, l); expect(packet).toEqual(await request(row, id)); expect(captured).toEqual(saved);
      for (const field of Object.keys(row.fields)) packet[field] = 'changed'; packet.noteIds.reverse(); packet.expectedClip.notes[selectedNoteIds[0]].pitch = 3; packet[row.key].takeLanes[laneIds[0]].name += ' mutation';
      expect(captured).toEqual(saved); expect(produce(row, captured, l)).toEqual(await request(row, id));
    });
    it('commits one HUMAN transaction with its own operations, label, persistence and exact history', async () => {
      const id = await prepared(), before = (await projects.getBranch(id))!, beforeMain = structuredClone(main()), oldSnapshot = main().variants[id].snapshotAssetId, count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, value = await request(row, id);
      const dispatcher = projects as unknown as { applyBranchUnlocked: (id: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
      expect(await projects.manageHumanVariants(value)).toMatchObject(COMMITTED);
      expect(applied).toHaveBeenCalledTimes(1); const [appliedId, tx, actor, observed] = applied.mock.calls[0];
      expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(observed).toEqual(value);
      expect(tx.clientOperationId.startsWith(row.operationId + '_')).toBe(true); expect(tx.label).toBe(row.label + BRANCH); expect(tx.checkpointPolicy).toBe('none');
      expect(tx.operations).toEqual(row.operations(before.clips[selectedClipId] as MidiClip, selectedNoteIds, row.fields));
      // The fixture selects its notes out of recorded order, so the deletes follow the caller's order.
      if (row.kind === 'delete') expect(tx.operations).toEqual(selectedNoteIds.map((noteId, index) => ({ kind: 'midi.note.delete', clipId: selectedClipId, noteId, expectedRevision: (before.clips[selectedClipId] as MidiClip).revision + index })));
      const after = (await projects.getBranch(id))!; expectEdited(row, before, after, row.fields, selectedNoteIds, '', tx.id);
      for (const key of retainedKeys) expect(main()[key], key).toEqual(beforeMain[key]);
      for (const key of ['clips', 'takeLanes', 'tracks', 'sends'] as const) expect(main()[key]).toEqual(beforeMain[key]);
      expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls + 1);
      const newSnapshot = main().variants[id].snapshotAssetId; expect(newSnapshot).not.toBe(oldSnapshot); const bytes = await snapshotBytes();
      (projects as unknown as { branches: Map<string, unknown> }).branches.delete(id); expectEdited(row, before, (await projects.getBranch(id))!, row.fields, selectedNoteIds, '', tx.id);
      expect(await projects.undo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);
      const undone = (await projects.getBranch(id))!; for (const key of ['clips', 'tracks', 'takeLanes', 'compSegments'] as const) expect(undone[key]).toEqual(before[key]);
      expect(await projects.redo(projectId, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);
      const redone = (await projects.getBranch(id))!; for (const key of ['clips', 'tracks', 'takeLanes', 'compSegments'] as const) expect(redone[key]).toEqual(after[key]);
      expect(await snapshotBytes()).toEqual(bytes);
    });
    if (Object.keys(row.fields).length) it('refuses every malformed authored value in Main and in the draft', async () => {
      expect(row.malformed.length).toBeGreaterThan(0);
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      for (const [title, fields] of row.malformed) {
        const packet = { ...value, ...fields };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false);
        expect(await refuse(packet, id), title).toBe(INVALID_REQUEST); expect(() => row.preview(packet), title).toThrow();
        expect(() => produce(row, captured, l, { ...row.fields, ...fields }), title).toThrow(ZodError);
      }
      for (const [title, values] of row.raw ?? []) expect(() => midiNoteGroupEditRequest(row.action as MidiNoteGroupDraftAction, captured, l.project, l.variant, values), title).toThrow(ZodError);
    });
    if (row.messages.unchanged !== undefined) it('refuses settings that change no selected note, in Main and in the draft with its own messages', async () => {
      expect(row.unchanged.length).toBeGreaterThan(0);
      for (const item of row.unchanged) {
        reset(item.setup, item.select); const fields = { ...row.fields, ...item.fields }, id = await prepared(), value = await request(row, id, fields);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true); item.checks?.(value);
        const preview = row.preview(value); expect(preview.changedCount, item.title).toBe(0); if (item.touched !== undefined) expect(preview.canonicalTouchedNoteCount, item.title).toBe(item.touched);
        if (row.kind === 'update') expectUpdatePreview(row, value, fields, item.title);
        expect(await refuse(value, id), item.title).toBe(row.messages.unchanged!);
        const l = await local(id), captured = capture(row, l);
        expect(() => produce(row, captured, l, fields), item.title).toThrow(exactly(row.messages.modelUnchanged!));
      }
    });
    if (row.invalid.length) it('refuses settings its preview refuses for the recorded notes, in Main with its own message and in the draft', async () => {
      for (const item of row.invalid) {
        reset(item.setup, item.select); const fields = { ...row.fields, ...item.fields }, id = await prepared(), value = await request(row, id, fields);
        expect(common.HumanVariantRequestSchema.safeParse(value).success, item.title).toBe(true); item.checks?.(value); expect(() => row.preview(value), item.title).toThrow();
        expect(await refuse(value, id), item.title).toBe(row.messages.invalid);
        const l = await local(id), captured = capture(row, l);
        expect(() => produce(row, captured, l, fields), item.title).toThrow();
      }
    });
    it('refuses a stale comparison, changed originals and a stale draft with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id), captured = capture(row, l);
      const projectFrame = structuredClone(value); projectFrame.expectedProject.revision += 1; expect(await refuse(projectFrame, id), 'stale request project frame').toBe('Project changed. Observe the current project before retrying.');
      const variantFrame = structuredClone(value); variantFrame.expectedVariant.revision += 1; expect(await refuse(variantFrame, id), 'stale request variant frame').toBe('Variant changed. Observe the current variant before retrying.');
      const project = structuredClone(value); project.expectedComparison.projectRevision += 1; expect(await refuse(project, id), 'stale comparison project revision').toBe(row.messages.stale);
      const variant = structuredClone(value); variant.expectedComparison.variantRevision += 1; expect(await refuse(variant, id), 'stale comparison variant revision').toBe(row.messages.stale);
      const hash = structuredClone(value); hash.expectedComparison.stateSha256 = '0'.repeat(64); expect(await refuse(hash, id), 'stale comparison hash').toBe(row.messages.observed);
      const context = structuredClone(value); context[row.key].takeLanes[laneIds[0]].name += ' changed'; expect(await refuse(context, id), 'changed context original').toBe(row.messages.changed);
      const clip = structuredClone(value); clip.expectedClip.notes[selectedNoteIds[0]].pitch++; expect(await refuse(clip, id), 'changed clip original').toBe(row.messages.slot);
      // Shallow copies: the draft also checks that its review still observes this very project.
      expect(() => produce(row, { ...captured, projectName: 'Another project' }, l), 'renamed project').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, noteIds: [...captured.noteIds].reverse() }, l), 'selection order').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, notes: captured.notes.map((note, index) => index ? note : { ...note, velocity: note.velocity / 2 }) }, l), 'changed selected note').toThrow(exactly(row.messages.modelStale));
      expect(() => produce(row, { ...captured, track: { ...captured.track, name: 'Another track' } }, l), 'changed track').toThrow(exactly(row.messages.modelStale));
      drift(id, 'note'); expect(await refuse(value, id), 'drifted branch').toBe(row.messages.changed);
    });
    it('refuses caller-owned keys and requires every captured field', async () => {
      const id = await prepared(), value = await request(row, id);
      const keys = EXTRA_KEYS.filter(field => !Object.hasOwn(value, field));
      const extras = Object.fromEntries(keys.map(field => [field, field === 'actor' ? 'caller_authored' : 0]));
      const injected = withRejectedAuthority(value, extras);
      expect(await refuse(injected, id)).toBe(INVALID_REQUEST);
      for (const field of Object.keys(value)) {
        const packet = { ...value }; delete packet[field];
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, field).toBe(false); expect(await refuse(packet, id), field).toBe(INVALID_REQUEST);
      }
    });
    it('refuses unsupported owners and refused note selections, in Main and in the draft with its own messages', async () => {
      const id = await prepared(), value = await request(row, id), l = await local(id);
      for (const kind of ['audio', 'aux', 'folder', 'master'] as const) {
        const packet = structuredClone(value); packet.expectedTrack.kind = kind; packet[row.key].tracks[sourceId] = structuredClone(packet.expectedTrack);
        expect(await refuse(packet, id), kind).toBe(row.messages.changed);
        expect(() => capture(row, { ...l, review: { ...l.review, comparison: { ...l.review.comparison, [row.contextKey]: packet[row.key] } } }), kind).toThrow(exactly(row.messages.captureSlot));
      }
      const foreign = [...selectedNoteIds.slice(0, -1), 'note_foreign'];
      expect(await refuse({ ...value, noteIds: foreign }, id), 'foreign note').toBe(row.messages.slot);
      expect(() => captureAt(row, l, sourceId, selectedClipId, foreign), 'foreign note').toThrow(exactly(row.messages.captureSlot));
      const refused: [string, unknown][] = [['omitted', undefined], ['null', null], ['scalar', selectedNoteIds[0]], ['Boolean', true], ['empty', []], ['duplicate', [selectedNoteIds[0], selectedNoteIds[0]]], ['coerced', [1, 2]],
        ['oversized', Array.from({ length: 513 }, (_, index) => 'note_' + index)], ...(row.minimum > 1 ? [['too few', selectedNoteIds.slice(0, row.minimum - 1)] as [string, unknown]] : [])];
      for (const [title, noteIds] of refused) {
        const packet = { ...value, noteIds };
        expect(common.HumanVariantRequestSchema.safeParse(packet).success, title).toBe(false); expect(await refuse(packet, id), title).toBe(INVALID_REQUEST);
        expect(() => captureAt(row, l, sourceId, selectedClipId, noteIds), title).toThrow(exactly(row.messages.captureSlot));
      }
    });
    it('refuses a draft without an observed comparison, complete originals or explicit IDs, with its own messages', async () => {
      const id = await prepared(), l = await local(id);
      expect(() => capture(row, { ...l, review: undefined as unknown as Local['review'] }), 'no review').toThrow(exactly(row.messages.contextStale));
      expect(() => capture(row, { ...l, variant: undefined as unknown as Local['variant'] }), 'no variant').toThrow(exactly(row.messages.contextStale));
      const comparison: Any = { ...l.review.comparison }; delete comparison[row.contextKey];
      expect(() => capture(row, { ...l, review: { ...l.review, comparison: comparison as Local['review']['comparison'] } }), 'missing originals').toThrow(exactly(row.messages.contextIncomplete));
      for (const [title, trackId, clipId] of [['omitted track', undefined, selectedClipId], ['number track', 1, selectedClipId], ['Boolean track', true, selectedClipId], ['omitted clip', sourceId, undefined], ['number clip', sourceId, 1], ['Boolean clip', sourceId, false]] as const)
        expect(() => captureAt(row, l, trackId, clipId, selectedNoteIds), title).toThrow(exactly(row.messages.ids));
      const captured = capture(row, l);
      expect(() => produce(row, captured, { project: l.project, variant: undefined }), 'no variant to produce for').toThrow(exactly(row.messages.contextStale));
    });
  });

  /** A message of the row's own, or the strict schema's refusal of the whole request. */
  type Said = Exclude<keyof Row['messages'], 'unchanged' | 'modelUnchanged'> | 'request';
  const say = (row: Row, key: Said) => key === 'request' ? INVALID_REQUEST : row.messages[key];
  /** One edit per eligibility function. Every edit's Main and draft entries use its own row's function (checked first), so the recorded-source refusals, the exact clip and track originals and the fixture variants that reach only eligibility run through these. */
  const ELIGIBILITY_ROWS = ROWS.filter((row, index) => ROWS.findIndex(other => other.eligible === row.eligible) === index);
  /** Expects a commit whose clip is Core's own result, from a request or a draft packet. */
  async function commits(row: Row, id: string, before: AIMuseProject, packet?: Any) {
    const applied = vi.spyOn(projects as unknown as { applyBranchUnlocked(...args: unknown[]): Promise<unknown> }, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(packet ?? await request(row, id))).toMatchObject(COMMITTED);
    return expectEdited(row, before, (await projects.getBranch(id))!, row.fields, selectedNoteIds, '', (applied.mock.calls.at(-1)![1] as ProjectTransaction).id);
  }

  describe.each([TRANSPOSE, MOVE].map(row => [row.kind, row] as const))('shared steps of every %s edit, through its representative', (_kind, row) => {
    const EXACT: [string, (value: Any) => void, Said][] = [
      ['context creation', value => { expect(value[row.key].createdAt).not.toBe('2026-10-15T10:00:00.000Z'); value[row.key].createdAt = '2026-10-15T10:00:00.000Z'; }, 'changed'],
      ['context project', value => { value[row.key].id = 'forged'; }, 'changed'],
      ['peer active flag', value => { value[row.key].takeLanes[laneIds[0]].active = false; }, 'changed'],
      ['full clip name', value => { value[row.key].clips[clipIds[0]].name += ' forged'; }, 'changed'],
      ['comp range', value => { value[row.key].compSegments[segmentIds[0]].endTick--; }, 'changed'],
      ['missing lane', value => { delete value[row.key].takeLanes[laneIds[0]]; }, 'changed'],
      ['missing clip', value => { delete value[row.key].clips[clipIds[0]]; }, 'changed'],
      ['dictionary identity', value => { value[row.key].takeLanes[laneIds[1]].id = 'wrong'; }, 'request'],
      ['extra context', value => { Object.assign(value[row.key], { actor: 'forged' }); }, 'request'],
    ];
    it('rejects each changed context original without changing the branch', async () => {
      const id = await prepared(), original = await request(row, id);
      for (const [title, change, said] of EXACT) {
        const value = structuredClone(original);
        change(value);
        expect(await refuse(value, id), title).toBe(say(row, said));
      }
    });
    const PINS: [string, (capture: Any, l: Local) => Partial<Pick<Local, 'project' | 'variant'>> | void, Said][] = [
      ['selection order', capture => { capture.noteIds.reverse(); }, 'modelStale'],
      ['selection presence', capture => { capture.noteIds = []; }, 'modelStale'],
      ['selected originals order', capture => { capture.notes.reverse(); }, 'modelStale'],
      ['selected velocity', capture => { capture.notes[0].velocity = 0.3; }, 'modelStale'],
      ['selected metadata', capture => { capture.notes[0].updatedBy = 'forged'; }, 'modelStale'],
      ['selected extra authority', capture => { Object.assign(capture.notes[0], { actor: 'forged' }); }, 'modelStale'],
      ['selected note presence', capture => { capture.notes.pop(); }, 'modelStale'],
      ['context', capture => { capture.context.takeLanes[laneIds[0]].name += ' changed'; }, 'modelStale'],
      ['track', capture => { capture.track.name += ' changed'; }, 'modelStale'],
      ['project name', capture => { capture.projectName += ' changed'; }, 'modelStale'],
      ['variant name', capture => { capture.variantName += ' changed'; }, 'modelStale'],
      ['review context', capture => { capture.review.comparison[row.contextKey].clips[clipIds[0]].name += ' changed'; }, 'modelStale'],
      ['review context presence', capture => { delete capture.review.comparison[row.contextKey]; }, 'contextIncomplete'],
      ['project creation', (_capture, l) => ({ project: { ...l.project, createdAt: '2026-10-15T10:00:00.000Z' } }), 'contextStale'],
      ['variant creation', (_capture, l) => ({ variant: { ...l.variant, createdAt: '2026-10-15T10:00:00.000Z' } }), 'contextStale'],
    ];
    it('pins each draft original against an isolated copy of one comparison', async () => {
      const original = await local(await prepared());
      for (const [title, change, said] of PINS) {
        const l = structuredClone(original), captured = capture(row, l);
        const elsewhere = change(captured as unknown as Any, l) ?? {};
        expect(() => produce(row, captured, { project: elsewhere.project ?? l.project, variant: elsewhere.variant ?? l.variant }), title).toThrow(exactly(say(row, said)));
      }
    });
    it('refuses malformed full source clip originals before mutation', async () => {
      const id = await prepared(), packet = await request(row, id);
      for (const clip of [undefined, null, 7, true, []]) {
        const value = { ...structuredClone(packet), expectedClip: clip };
        expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);
        expect(await refuse(value, id)).toBe(INVALID_REQUEST);
      }
    });
    it.each([['track', 'changed'], ['parent', 'changed'], ['device', 'observed'], ['order', 'observed'], ['sends', 'observed'], ['peer', 'observed'], ['clip', 'changed'], ['lane', 'changed'], ['segment', 'changed'], ['note', 'changed']] as const)('refuses current %s drift', async (mode, said) => {
      const id = await prepared(), value = await request(row, id); drift(id, mode); expect(await refuse(value, id)).toBe(say(row, said));
    });
    it.each([['parent', 'changed'], ['order', 'observed'], ['peer', 'observed'], ['note', 'changed']] as const)('refuses queued %s drift at admission', async (mode, said) => {
      const id = await prepared(), value = await request(row, id), beforeMain = structuredClone(main()), beforeBytes = await snapshotBytes(), writeCount = writes.mock.calls.length, journalCount = journal.appendTransaction.mock.calls.length, prepareCount = audio.prepareProject.mock.calls.length;
      const queue = (projects as unknown as { mutateProject<T>(id: string, task: () => Promise<T>): Promise<T> }).mutateProject.bind(projects);
      let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), held = queue('branch:' + id, async () => { await gate; drift(id, mode); });
      const pending = projects.manageHumanVariants(value); await Promise.resolve(); release(); await held;
      const response = await pending; expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect((response as Any).result.message).toBe(say(row, said));
      expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision); expect(main()).toEqual(beforeMain);
      expect(writes.mock.calls).toHaveLength(writeCount); expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount); expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount); expect(await snapshotBytes()).toEqual(beforeBytes);
    });
    it.each((['snapshot', 'graph'] as const).flatMap(phase => (['parent', 'peer', 'Main', 'note'] as const).map(drifted => [phase, drifted] as const)))('preserves late %s %s drift and the attempted snapshot', async (phase, drifted) => {
      const id = await prepared(), value = await request(row, id), before = (await projects.getBranch(id))!, oldSnapshot = main().variants[id].snapshotAssetId, beforeAssets = structuredClone(main().assets);
      const count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, commitCount = audio.commitPreparedProject.mock.calls.length, aborts = audio.abortPreparedProject.mock.calls.length;
      const change = () => { if (drifted === 'Main') changeStoredMain(p => { p.lyrics += ' late'; }); else drift(id, drifted); };
      if (phase === 'snapshot') writes.mockImplementationOnce(async (...args) => { await originalAtomicWrite(...args); change(); }); else audio.prepareProject.mockImplementationOnce(async () => { change(); });
      const response = await projects.manageHumanVariants(value); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect((response as Any).result.message).toBe(row.messages.observed);
      expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot); expect(main().assets).toEqual(beforeAssets); expect(writes.mock.calls).toHaveLength(count + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
      expect(audio.commitPreparedProject.mock.calls).toHaveLength(commitCount); expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts + (phase === 'graph' ? 1 : 0));
      const after = (await projects.getBranch(id))!; expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]); expect(after.trackOrder).toEqual(before.trackOrder);
      expect(after.tracks[parentId!]).toEqual(drifted === 'parent' ? { ...before.tracks[parentId!], name: before.tracks[parentId!].name + ' drift' } : before.tracks[parentId!]); expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex + (drifted === 'peer' ? 1 : 0));
      if (drifted === 'note') expect((after.clips[selectedClipId] as MidiClip).notes[selectedNoteIds[0]].velocity).toBe((before.clips[selectedClipId] as MidiClip).notes[selectedNoteIds[0]].velocity + 0.01);
      expectEdited(row, before, JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()));
    });
    it('allows only one of two simultaneous captured commits', async () => {
      const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id), snapshots = writes.mock.calls.length, transactions = journal.appendTransaction.mock.calls.length;
      const results = await Promise.all([projects.manageHumanVariants(value), projects.manageHumanVariants(structuredClone(value))]);
      expect(results.map(result => result.kind === 'edit' ? result.result.status : result.kind).sort()).toEqual(['committed', 'conflict']);
      expectEdited(row, before, (await projects.getBranch(id))!); expect(writes.mock.calls).toHaveLength(snapshots + 1); expect(journal.appendTransaction.mock.calls).toHaveLength(transactions + 1);
    });
    it('captures all 123 complete track originals and commits through the draft, retaining every peer', async () => {
      changeStoredMain(p => { for (let index = 0; index < 118; index++) { const track = createTrack('audio', 'Recorded peer ' + index, '#123456', HUMAN_ACTOR); p.tracks[track.id] = track; p.trackOrder.push(track.id); } });
      const id = await prepared(), l = await local(id), captured = capture(row, l), before = (await projects.getBranch(id))!;
      expect(Object.keys(captured.context.tracks)).toHaveLength(123); await commits(row, id, before, produce(row, captured, l));
    });
    it('uses the captured branch originals when Main differs, and keeps Main', async () => {
      const id = await prepared(); changeStoredMain(p => { p.trackOrder.reverse(); p.tracks[sourceId].name += ' Main'; });
      const l = await local(id), captured = capture(row, l), before = (await projects.getBranch(id))!;
      expect(captured.context.tracks[sourceId].name).not.toBe(l.project.tracks[sourceId].name); await commits(row, id, before, produce(row, captured, l));
      expect(main().tracks).toEqual(l.project.tracks); expect(main().trackOrder).toEqual(l.project.trackOrder);
    });
  });

  describe.each(ROWS.map(row => [row.action, row] as const))('recorded sources and fixture variants through %s', (_action, row) => {
    const SOURCES: [string, (value: Any, clip: Any, context: Any) => void][] = [
      ['note map identity', (_value, clip, context) => { (Object.values(clip.notes)[0] as Any).id = 'wrong_note'; context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing note order', (_value, clip, context) => { clip.noteOrder = []; context.clips[selectedClipId] = structuredClone(clip); }],
      ['duplicate note order', (_value, clip, context) => { clip.noteOrder.push(clip.noteOrder[0]); context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing controller order', (_value, clip, context) => { clip.controlOrder = []; context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing bend order', (_value, clip, context) => { clip.pitchBendOrder = []; context.clips[selectedClipId] = structuredClone(clip); }],
      ['unsafe note end', (_value, clip, context) => { clip.notes[selectedNoteIds[0]].durationTicks = Number.MAX_SAFE_INTEGER; context.clips[selectedClipId] = structuredClone(clip); }],
      ['unsafe clip end', (_value, clip, context) => { clip.startTick = Number.MAX_SAFE_INTEGER - 1000; context.clips[selectedClipId] = structuredClone(clip); }],
      ['unsafe canonical clip revision', (_value, clip, context) => { clip.revision = Number.MAX_SAFE_INTEGER; context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing track membership', (value, clip, context) => { value.expectedTrack.clipIds = value.expectedTrack.clipIds.filter((id: string) => id !== clip.id); context.tracks[sourceId] = structuredClone(value.expectedTrack); context.clips[selectedClipId] = structuredClone(clip); }],
      ['duplicate track membership', (value, clip, context) => { value.expectedTrack.clipIds.push(clip.id); context.tracks[sourceId] = structuredClone(value.expectedTrack); context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing take membership', (_value, clip, context) => { context.takeLanes[laneIds[0]].clipIds = []; context.clips[selectedClipId] = structuredClone(clip); }],
      ['duplicate take membership', (_value, clip, context) => { context.takeLanes[laneIds[0]].clipIds.push(clip.id); context.clips[selectedClipId] = structuredClone(clip); }],
      ['foreign take owner', (_value, clip, context) => { context.takeLanes[laneIds[0]].trackId = newSourceId; context.clips[selectedClipId] = structuredClone(clip); }],
      ['two take memberships', (_value, clip, context) => { context.takeLanes[laneIds[1]].clipIds.push(clip.id); context.clips[selectedClipId] = structuredClone(clip); }],
      ['foreign clip owner', (_value, clip, context) => { clip.trackId = newSourceId; context.clips[selectedClipId] = structuredClone(clip); }],
      ['missing bound take lane', (_value, clip, context) => { delete context.takeLanes[clip.takeLaneId]; context.clips[selectedClipId] = structuredClone(clip); }],
    ];
    // Main compares the request's clip and track originals, and the draft its capture's clip, inside each edit's own eligibility.
    const EXACT_SLOT: [string, (value: Any) => void][] = [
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
    if (ELIGIBILITY_ROWS.includes(row)) it('rejects each changed slot original without changing the branch', async () => {
      const id = await prepared(), original = await request(row, id);
      for (const [title, change] of EXACT_SLOT) {
        const value = structuredClone(original);
        change(value);
        expect(await refuse(value, id), title).toBe(row.messages.slot);
      }
    });
    if (ELIGIBILITY_ROWS.includes(row)) it('the draft pins its captured separate full chosen clip original', async () => {
      const id = await prepared(), l = await local(id), captured = capture(row, l); (captured.clip as Any).gainDb++;
      expect(() => produce(row, captured, l)).toThrow(exactly(row.messages.modelStale));
    });
    if (ELIGIBILITY_ROWS.includes(row)) it.each(SOURCES)('withholds an invalid recorded source (%s) in the draft and in Main', async (_title, change) => {
      const id = await prepared(), value = await request(row, id), clip = value.expectedClip, context = value[row.key]; change(value, clip, context);
      expect(row.eligible(context, value.expectedTrack, clip, value.noteIds)).toBe(false);
      const l = await local(id); expect(() => capture(row, { ...l, review: { ...l.review, comparison: { ...l.review.comparison, [row.contextKey]: context } } })).toThrow(exactly(row.messages.captureSlot));
      expect(await refuse(value, id)).toBe(row.messages.changed);
    });
    /** Fixture variants. The first two reach the edit's own preview, through its selection size and its revision budget, so they run through every edit that admits them; the rest reach only eligibility. */
    const VARIANTS: [string, 'preview' | 'eligibility', Setup, ((ids: string[]) => string[])?][] = [
      ['one explicit note', 'preview', () => undefined, ids => [ids[1]]],
      ['an unselected maximum-revision note', 'preview', p => { const clip = p.clips[selectedClipId] as MidiClip, keep = clip.noteOrder.find(id => !selectedNoteIds.includes(id))!; clip.notes[keep].revision = Number.MAX_SAFE_INTEGER; }],
      ['an unlaned MIDI owner', 'eligibility', p => { p.tracks[sourceId].kind = 'midi'; for (const clip of Object.values(p.clips)) delete clip.takeLaneId; p.takeLanes = {}; p.compSegments = {}; p.sends = {}; p.sidechains = {}; }],
      ['a one-tick clip', 'eligibility', p => { const clip = p.clips[selectedClipId] as MidiClip; clip.durationTicks = 1; clip.fadeIn.durationTicks = 0; clip.fadeOut.durationTicks = 0; }],
      ['a take lane shared with a peer clip', 'eligibility', p => { p.takeLanes[laneIds[0]].clipIds.push(clipIds[2]); p.clips[clipIds[2]].takeLaneId = laneIds[0]; }],
      ['a full 200-character clip name', 'eligibility', p => { p.clips[selectedClipId].name = '界'.repeat(200); }],
      ['an armed, frozen and collapsed owner with monitor input and MIDI references', 'eligibility', p => { const track = p.tracks[sourceId]; track.armed = true; track.frozen = true; track.collapsed = true; track.routing = { ...track.routing, inputDeviceId: 'Recorded input <img src=x> &🙂', inputChannels: [0, 7, 0], midiInputDeviceId: 'Recorded MIDI input', midiOutputDeviceId: 'Recorded MIDI output', monitor: 'on' }; }],
      ['a nested owner with the same flags', 'eligibility', p => { p.tracks[sourceId].parentId = parentId!; p.tracks[parentId!].childTrackIds = [sourceId]; p.trackOrder = p.trackOrder.filter(id => id !== sourceId); const track = p.tracks[sourceId]; track.armed = true; track.frozen = true; track.collapsed = true; track.routing = { ...track.routing, inputDeviceId: 'Recorded input', inputChannels: [0, 7, 0], midiInputDeviceId: 'Recorded MIDI input', midiOutputDeviceId: 'Recorded MIDI output', monitor: 'on' }; }],
    ];
    it.each(VARIANTS.filter(([, reach, , select]) => (reach === 'preview' || ELIGIBILITY_ROWS.includes(row)) && (select?.(['first', 'second']).length ?? row.minimum) >= row.minimum))('commits on %s, keeping every other record', async (_title, _reach, setup, select) => {
      reset(setup, select); const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(row, id);
      if (row.kind === 'update') expectUpdatePreview(row, value);
      const edited = await commits(row, id, before, value);
      expect(edited.notes).toHaveLength(selectedNoteIds.length); expect(edited.clip.takeLaneId).toBe(edited.original.takeLaneId); expect(edited.clip.name).toBe(edited.original.name); expect(edited.clip.durationTicks).toBe(edited.original.durationTicks);
    });
  });

  describe('shared steps of the semantic edits, through transposition', () => {
    const row = TRANSPOSE;
    it('accepts 512 explicit notes in one semantic operation without adding or reordering notes', async () => {
      reset(p => { const clip = p.clips[selectedClipId] as MidiClip; clip.notes = {}; clip.noteOrder = []; for (let index = 0; index < 512; index++) { const note = { ...entityBase('note', HUMAN_ACTOR), startTick: index * 2 + 1, durationTicks: 1 + index % 3, pitch: index % 128, velocity: 0.75, releaseVelocity: 0.125, channel: index % 16, probability: 0.7 }; clip.notes[note.id] = note; clip.noteOrder.push(note.id); } return [...clip.noteOrder].reverse(); });
      const id = await prepared(), before = (await projects.getBranch(id))!, applied = vi.spyOn(projects as unknown as { applyBranchUnlocked(...args: unknown[]): Promise<unknown> }, 'applyBranchUnlocked');
      expect(await projects.manageHumanVariants(await request(row, id))).toMatchObject(COMMITTED); expect((applied.mock.calls[0][1] as ProjectTransaction).operations).toHaveLength(1);
      const edited = expectEdited(row, before, (await projects.getBranch(id))!); expect(edited.notes).toHaveLength(512); expect(Object.keys(edited.clip.notes)).toHaveLength(512);
    });
    // Each semantic edit's own preview guards the clip's revision budget.
    it.each(ROWS.filter(edit => edit.kind === 'semantic').map(edit => [edit.action, edit] as const))('consumes one clip revision for two selected notes at the last safe revision (%s)', async (_action, edit) => {
      changeStoredMain(p => { p.clips[selectedClipId].revision = Number.MAX_SAFE_INTEGER - 1; }); const id = await prepared(), before = (await projects.getBranch(id))!;
      expect((await commits(edit, id, before)).clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });
    // Each preview guards every selected note's revision. Arpeggiation's and legato's rules pin their own boundary; legato leaves its last note untouched.
    it.each([TRANSPOSE, QUANTIZE, HUMANIZE].map(edit => [edit.action, edit] as const))('lets a selected note revision reach exactly the safe maximum (%s)', async (_action, edit) => {
      changeStoredMain(p => { (p.clips[selectedClipId] as MidiClip).notes[selectedNoteIds[0]].revision = Number.MAX_SAFE_INTEGER - 1; }); const id = await prepared(), before = (await projects.getBranch(id))!;
      expect((await commits(edit, id, before)).notes[0].revision).toBe(Number.MAX_SAFE_INTEGER);
    });
    it('withholds an unsafe canonical clip revision in the draft and in Main', async () => {
      changeStoredMain(p => { p.clips[selectedClipId].revision = Number.MAX_SAFE_INTEGER; }); const id = await prepared(), value = await request(row, id), l = await local(id);
      expect(() => capture(row, l)).toThrow(exactly(row.messages.captureSlot)); expect(await refuse(value, id)).toBe(row.messages.slot);
    });
  });

  // The group move and resize budget a revision for every selected note before capture. The velocity shift budgets only
  // the notes it changes, and its rules pin that.
  describe.each([MOVE, RESIZE].map(row => [row.action, row] as const))('revision budgets of %s, which budgets every selected note', (_action, row) => {
    it('admits exactly complete canonical note and clip revision budgets', async () => {
      changeStoredMain(p => { const clip = p.clips[selectedClipId] as MidiClip; clip.revision = Number.MAX_SAFE_INTEGER - 2; for (const id of selectedNoteIds) clip.notes[id].revision = Number.MAX_SAFE_INTEGER - 1; });
      const id = await prepared(), before = (await projects.getBranch(id))!, edited = await commits(row, id, before);
      expect(edited.clip.revision).toBe(Number.MAX_SAFE_INTEGER); expect(edited.notes.every(note => note.revision === Number.MAX_SAFE_INTEGER)).toBe(true);
    });
    it.each([['selected maximum metadata', (clip: MidiClip) => { clip.notes[selectedNoteIds[0]].revision = Number.MAX_SAFE_INTEGER; }], ['an incomplete clip step budget', (clip: MidiClip) => { clip.revision = Number.MAX_SAFE_INTEGER - 1; }]] as const)('refuses %s before capture and all side effects', async (_title, change) => {
      changeStoredMain(p => { change(p.clips[selectedClipId] as MidiClip); }); const id = await prepared(), value = await request(row, id), l = await local(id);
      expect(() => capture(row, l)).toThrow(exactly(row.messages.captureSlot)); expect(() => row.preview(value)).toThrow();
      expect(await refuse(value, id)).toBe(row.messages.slot);
    });
  });

  describe('transposition rules the per-edit file pinned', () => {
    type MidiNoteTranspositionRequest = Extract<common.HumanVariantRequest, { action: 'transpose-midi-notes' }>;
    let semitones: number;
    beforeEach(() => { semitones = 12; });
    async function request(id:string):Promise<MidiNoteTranspositionRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'transpose-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteTransposition:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],semitones};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('transpose-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function canonicalTransposition(before:AIMuseProject,selection=selectedNoteIds,authored=semitones) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_transposition',clientOperationId:'expected_main_transposition',projectId:before.id,actor:HUMAN_ACTOR,label:'Transpose MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',
        operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'transpose',semitones:authored,expectedRevision:clip.revision}]};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectTransposed(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalTransposition(before),expected=canonical.clips[selectedClipId]as MidiClip;
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.pitchBends).toEqual(original.pitchBends);
      for(const[id,note]of Object.entries(original.notes))if(selectedNoteIds.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selectedNoteIds.map(id=>clip.notes[id]),selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),changedIds:selectedNoteIds.filter(id=>clip.notes[id].pitch!==original.notes[id].pitch),canonical};
    }

    it("clamps only pitches while retaining IDs order starts lengths expression and channels independently", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.pitch)).toEqual([79,73]);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,47]);expect(parts.notes.map(n=>n.velocity)).toEqual([0.73456789,0.8123456789]);expect(parts.notes.map(n=>n.releaseVelocity)).toEqual([0.3456789,0.123456789]);expect(parts.notes.map(n=>n.channel)).toEqual([12,3]);expect(parts.notes.map(n=>n.probability)).toEqual([0.625,0.875]);
    });

    it("matches Main canonical pitch clamping at semitones -12", async () => {
      semitones=-12;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.pitch)).toEqual([55,49]);
    });

    it("matches Main canonical pitch clamping at semitones 127", async () => {
      semitones=127;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.pitch)).toEqual([127,127]);
    });

    it("matches Main canonical pitch clamping at semitones -127", async () => {
      semitones=-127;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.pitch)).toEqual([0,0]);
    });

    it("touches an already clamped selected note while only another pitch changes", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].pitch=127;});const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteTranspositionPreview(value.expectedClip,value.noteIds,semitones);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.changedCount).toBe(1);expect(preview.canonicalTouchedNoteCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.pitch)).toEqual([127,73]);expect(parts.notes[0].revision).toBe(parts.selectedOriginals[0].revision+1);
    });

    it("retains own-map selected note IDs named revision and updatedAt while transposing", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.clip.notes.revision.pitch).toBe(79);expect(parts.clip.notes.updatedAt.pitch).toBe(73);
    });

    it("keeps loop and stored note timing while transposing outside playback scope", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=120;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.clip.loopLengthTicks).toBe(120);expect(parts.notes[0].startTick).toBe(173);expect(parts.notes[0].durationTicks).toBe(93);
    });

    it("keeps a safe-maximum full note end unchanged while changing pitch", async () => {
      selectedNoteIds=[selectedNoteIds[1]];changeStoredMain(p=>{const note=(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]];note.startTick=Number.MAX_SAFE_INTEGER-1;note.durationTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransposed(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick+parts.notes[0].durationTicks).toBe(Number.MAX_SAFE_INTEGER);expect(parts.notes[0].pitch).toBe(73);
    });

    it("withholds unsafe canonical changed selected note revision", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds unsafe canonical clamped selected note revision still touched by Core", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].pitch=127;clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("exposes detached musical-only clamped pitch preview separate from full originals", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=common.humanVariantMidiNoteTranspositionPreview(value.expectedClip,value.noteIds,semitones);expect(preview).toEqual({clipId:selectedClipId,sourceNoteIds:selectedNoteIds,semitones:12,proposedNotes:selectedNoteIds.map((id,index)=>({sourceNoteId:id,...musicalNoteValues(value.expectedClip.notes[id]),pitch:index===0?79:73})),changedNoteIds:selectedNoteIds,changedCount:2,canonicalTouchedNoteCount:2});for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.proposedNotes[0].pitch=1;expect(value).toEqual(before);
    });
  });

  describe('quantization rules the per-edit file pinned', () => {
    type MidiNoteQuantizationRequest = Extract<common.HumanVariantRequest, { action: 'quantize-midi-notes' }>;
    let settings: common.HumanVariantMidiNoteQuantizationSettings;
    beforeEach(() => { settings = {gridTicks:240,strength:1}; });
    async function request(id:string):Promise<MidiNoteQuantizationRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'quantize-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteQuantization:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],...settings};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('quantize-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function canonicalQuantization(before:AIMuseProject,selection=selectedNoteIds,authored=settings) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_quantization',clientOperationId:'expected_main_quantization',projectId:before.id,actor:HUMAN_ACTOR,label:'Quantize MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',
        operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'quantize',gridTicks:authored.gridTicks,strength:authored.strength,expectedRevision:clip.revision}]};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectQuantized(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalQuantization(before),expected=canonical.clips[selectedClipId]as MidiClip;
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.pitchBends).toEqual(original.pitchBends);
      for(const[id,note]of Object.entries(original.notes))if(selectedNoteIds.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selectedNoteIds.map(id=>clip.notes[id]),selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),changedIds:selectedNoteIds.filter(id=>clip.notes[id].startTick!==original.notes[id].startTick),canonical};
    }

    it("retains selected note identities recorded order lengths pitches expression and channels with independently expected grid positions", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([240,0]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,47]);expect(parts.notes.map(note=>note.pitch)).toEqual([67,61]);expect(parts.notes.map(note=>note.channel)).toEqual([12,3]);expect(parts.notes.map(note=>note.probability)).toEqual([0.625,0.875]);expect(parts.notes.map(note=>note.velocity)).toEqual([0.73456789,0.8123456789]);expect(parts.notes.map(note=>note.releaseVelocity)).toEqual([0.3456789,0.123456789]);expect(Object.keys(parts.clip.notes)).toEqual(Object.keys(parts.original.notes));
    });

    it("rounds partial strength half ticks exactly as Main rather than changing note lengths", async () => {
      settings={gridTicks:240,strength:0.5};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([207,12]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,47]);
    });

    it("accepts authored nonintegral strength without percentage coercion", async () => {
      settings={gridTicks:240,strength:0.1};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([180,21]);
    });

    it("keeps note order when quantization collapses both starts onto zero", async () => {
      settings={gridTicks:480,strength:1};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([0,0]);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);
    });

    it("rounds nearest grid ties upward while keeping overlapping note durations", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].startTick=120;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([240,240]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,47]);
    });

    it("touches every selected canonical note even when only one selected start changes", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].startTick=0;});const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteQuantizationPreview(value.expectedClip,value.noteIds,settings);expect(preview.changedNoteIds).toEqual([selectedNoteIds[0]]);expect(preview.changedCount).toBe(1);expect(preview.canonicalTouchedNoteCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes[1].startTick).toBe(parts.selectedOriginals[1].startTick);expect(parts.notes[1].revision).toBe(parts.selectedOriginals[1].revision+1);expect(parts.clip.revision).toBe(parts.original.revision+1);
    });

    it("retains own-map selected note IDs named revision and updatedAt while quantizing", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.clip.notes.revision.id).toBe('revision');expect(parts.clip.notes.updatedAt.id).toBe('updatedAt');expect(parts.clip.notes.revision.startTick).toBe(240);expect(parts.clip.notes.updatedAt.startTick).toBe(0);
    });

    it("keeps loop and arrangement bounds while quantized note end remains outside playback", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=240;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.clip.loopLengthTicks).toBe(240);expect(parts.notes[0].startTick).toBe(240);expect(parts.notes[0].startTick+parts.notes[0].durationTicks).toBe(333);
    });

    it("accepts a partial quantized note whose full end reaches exactly the safe maximum", async () => {
      selectedNoteIds=[selectedNoteIds[1]];changeStoredMain(p=>{const note=(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]];note.startTick=Number.MAX_SAFE_INTEGER-2;note.durationTicks=1;});settings={gridTicks:Number.MAX_SAFE_INTEGER,strength:0.5};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectQuantized(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick).toBe(Number.MAX_SAFE_INTEGER-1);expect(parts.notes[0].startTick+parts.notes[0].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("separates musical-only preview settings changed starts and canonical selected touch count from full originals", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=common.humanVariantMidiNoteQuantizationPreview(value.expectedClip,value.noteIds,settings);expect(preview).toEqual({clipId:selectedClipId,sourceNoteIds:selectedNoteIds,sourceStartTick:23,sourceEndTick:266,settings,proposedStartTick:0,proposedEndTick:333,proposedNotes:selectedNoteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(value.expectedClip.notes[id]),startTick:id===selectedNoteIds[0]?240:0})),changedNoteIds:selectedNoteIds,changedCount:2,canonicalTouchedNoteCount:2});for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.settings.gridTicks=480;preview.sourceNoteIds.reverse();preview.proposedNotes[0].velocity=0.1;expect(value).toEqual(before);
    });

    it("withholds unsafe canonical changed selected note revision", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds unsafe canonical unchanged selected note revision still touched by Core", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[1]].startTick=0;clip.notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });
  });

  describe('humanization rules the per-edit file pinned', () => {
    type MidiNoteHumanizationRequest = Extract<common.HumanVariantRequest, { action: 'humanize-midi-notes' }>;
    let settings: common.HumanVariantMidiNoteHumanizationSettings;
    beforeEach(() => { settings = {seed:42,timingTicks:18,velocityAmount:0.08}; });
    async function request(id:string):Promise<MidiNoteHumanizationRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'humanize-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteHumanization:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],...settings};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('humanize-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function producerFunction(){const fn=(captured: MidiNoteGroupDraftCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, ...values: unknown[]) => midiNoteGroupEditRequest('humanize-midi-notes', captured, project, variant, values);expect(typeof fn).toBe('function');return fn;}
    function canonicalHumanization(before:AIMuseProject,selection=selectedNoteIds,authored=settings) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_humanization',clientOperationId:'expected_main_humanization',projectId:before.id,actor:HUMAN_ACTOR,label:'Humanize MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',
        operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'humanize',seed:authored.seed,timingTicks:authored.timingTicks,velocityAmount:authored.velocityAmount,expectedRevision:clip.revision}]};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectHumanized(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalHumanization(before),expected=canonical.clips[selectedClipId]as MidiClip;
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.pitchBends).toEqual(original.pitchBends);
      for(const[id,note]of Object.entries(original.notes))if(selectedNoteIds.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selectedNoteIds.map(id=>clip.notes[id]),selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),changedIds:selectedNoteIds.filter(id=>clip.notes[id].startTick!==original.notes[id].startTick||clip.notes[id].velocity!==original.notes[id].velocity),canonical};
    }
    function humanizationUnitOracle(seed:number,key:string){return createHash('sha256').update(`${seed}:${key}`).digest().readUInt32LE(0)/0xffffffff;}
    function independentHumanizedValues(note:MidiClip['notes'][string],authored=settings){
      return {...musicalNoteValues(note),startTick:Math.max(0,Math.round(note.startTick+(humanizationUnitOracle(authored.seed,note.id+':t')*2-1)*authored.timingTicks)),velocity:Math.max(0,Math.min(1,note.velocity+(humanizationUnitOracle(authored.seed,note.id+':v')*2-1)*authored.velocityAmount))};
    }
    function updateSelectedOriginals(update:(note:MidiClip['notes'][string],index:number)=>MidiClip['notes'][string]){
      let nextIds:string[]=[];
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,oldIds=[...selectedNoteIds],rows=oldIds.map((id,index)=>update(structuredClone(clip.notes[id]),index)),mapping=new Map(oldIds.map((id,index)=>[id,rows[index].id]));
        for(const id of oldIds)delete clip.notes[id];for(const row of rows)clip.notes[row.id]=row;
        clip.noteOrder=clip.noteOrder.map(id=>mapping.get(id)??id);nextIds=rows.map(row=>row.id);
      });selectedNoteIds=nextIds;
    }
    function noteIdWithTimingDirection(direction:'positive'|'negative',salt=''){
      for(let index=0;index<1000;index++){const id='seeded_direction_'+salt+'_'+index,unit=humanizationUnitOracle(settings.seed,id+':t');if(direction==='positive'?unit>0.75:unit<0.25)return id;}throw new Error('Fixture could not find bounded deterministic direction.');
    }

    it("[625 baseline] captures detached full selected notes and requires separately authored humanization settings", async () => {
      const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=structuredClone(capture),authored={...settings},value=producerFunction()(capture,h.project,h.variant,authored);expect(value).toEqual(await request(id));expect(capture.notes).toEqual(selectedNoteIds.map(id=>capture.clip.notes[id]));expect(capture.noteIds).toEqual(selectedNoteIds);expect(Object.hasOwn(capture,'settings')).toBe(false);authored.seed=-17;expect(value.seed).toBe(settings.seed);value.seed=-18;value.timingTicks=0;value.velocityAmount=0.33;value.noteIds.reverse();value.expectedClip.notes[selectedNoteIds[0]].velocity=0.3;value.expectedMidiNoteHumanization.takeLanes[laneIds[0]].name+=' mutation';expect(capture).toEqual(before);
    });

    it("changes only starts and velocities with independent Node SHA256 expected musical values", async () => {
      updateSelectedOriginals((note,index)=>({...note,id:'independent_humanization_'+index}));const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));expect(parts.notes.map(n=>n.pitch)).toEqual([67,61]);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,47]);expect(parts.notes.map(n=>n.releaseVelocity)).toEqual([0.3456789,0.123456789]);expect(parts.notes.map(n=>n.channel)).toEqual([12,3]);expect(parts.notes.map(n=>n.probability)).toEqual([0.625,0.875]);
    });

    it("retains own-map selected note IDs named revision and updatedAt while humanizing", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.clip.notes.revision.id).toBe('revision');expect(parts.clip.notes.updatedAt.id).toBe('updatedAt');for(const noteId of['revision','updatedAt'])expect(musicalNoteValues(parts.clip.notes[noteId])).toEqual(independentHumanizedValues(parts.original.notes[noteId]));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed zero", async () => {
      settings={seed:0,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed negative-one", async () => {
      settings={seed:-1,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed one", async () => {
      settings={seed:1,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed Main42", async () => {
      settings={seed:42,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed maximum", async () => {
      settings={seed:Number.MAX_SAFE_INTEGER,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed minimum", async () => {
      settings={seed:-Number.MAX_SAFE_INTEGER,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed above32bits", async () => {
      settings={seed:0x100000001,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("matches unchanged actual Core and independent UTF8 SHA256 across block boundaries with seed below32bits", async () => {
      settings={seed:-0x100000001,timingTicks:18,velocityAmount:0.25};const ids=[...([1,31,47,48,49,50,51,52,53,54,55,56,57,63,64,65,119,120,127,128,239,240].map(n=>'a'.repeat(n))),'界'.repeat(80),'🙂'.repeat(120),'lone_high_\ud800','lone_low_\udc00','colon:key:with:separators'];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);for(const note of selectedNoteIds)delete clip.notes[note];clip.noteOrder=clip.noteOrder.filter(note=>!selectedNoteIds.includes(note));for(const[index,noteId]of ids.entries()){clip.notes[noteId]={...structuredClone(original),id:noteId,startTick:1000+index*31,durationTicks:47,pitch:60+index%40,velocity:0.5,releaseVelocity:0.123456789,channel:index%16,probability:0.875};clip.noteOrder.push(noteId);}});selectedNoteIds=ids;const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,settings);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.settings).toEqual(settings);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("withholds valid musical no-op rounded central timing offsets from producer and Main", async () => {
      settings={seed:42,timingTicks:1,velocityAmount:0};updateSelectedOriginals((note,index)=>{let candidate='';for(let n=0;n<1000;n++){const id='rounded_'+index+'_'+n;if(Math.abs(humanizationUnitOracle(settings.seed,id+':t')*2-1)<0.49){candidate=id;break;}}expect(candidate).not.toBe('');return{...note,id:candidate,startTick:100};});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),preview=common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,settings),value=await request(id);expect(preview.changedCount).toBe(0);expect(preview.canonicalTouchedNoteCount).toBe(selectedNoteIds.length);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(()=>producerFunction()(capture,h.project,h.variant,settings)).toThrow();await refuse(value,id);
    });

    it("withholds valid musical no-op all velocity-clamped selected notes from producer and Main", async () => {
      settings={seed:42,timingTicks:0,velocityAmount:1};updateSelectedOriginals(note=>({...note,velocity:humanizationUnitOracle(settings.seed,note.id+':v')>0.5?1:0}));const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),preview=common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,settings),value=await request(id);expect(preview.changedCount).toBe(0);expect(preview.canonicalTouchedNoteCount).toBe(selectedNoteIds.length);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(()=>producerFunction()(capture,h.project,h.variant,settings)).toThrow();await refuse(value,id);
    });

    it("withholds valid musical no-op negative timing clamped at zero from producer and Main", async () => {
      settings={seed:42,timingTicks:1,velocityAmount:0};updateSelectedOriginals((note,index)=>({...note,id:noteIdWithTimingDirection('negative',String(index)),startTick:0}));const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),preview=common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,settings),value=await request(id);expect(preview.changedCount).toBe(0);expect(preview.canonicalTouchedNoteCount).toBe(selectedNoteIds.length);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(()=>producerFunction()(capture,h.project,h.variant,settings)).toThrow();await refuse(value,id);
    });

    it("distinguishes one changed selected note from two canonical metadata updates", async () => {
      settings={seed:42,timingTicks:0,velocityAmount:1};updateSelectedOriginals((note,index)=>({...note,velocity:index===0?(humanizationUnitOracle(settings.seed,note.id+':v')>0.5?1:0):0.5}));const id=await prepared(),before=(await projects.getBranch(id))!,original=before.clips[selectedClipId]as MidiClip,preview=common.humanVariantMidiNoteHumanizationPreview(original,selectedNoteIds,settings);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.changedCount).toBe(1);expect(preview.canonicalTouchedNoteCount).toBe(2);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes[0].velocity).toBe(parts.selectedOriginals[0].velocity);expect(parts.notes[0].revision).toBe(parts.selectedOriginals[0].revision+1);
    });

    it("keeps a full note end exactly at the safe maximum with velocity-only humanization", async () => {
      settings={seed:42,timingTicks:0,velocityAmount:0.25};selectedNoteIds=[selectedNoteIds[0]];updateSelectedOriginals(note=>({...note,startTick:Number.MAX_SAFE_INTEGER-1,durationTicks:1}));const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick+parts.notes[0].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("refuses the whole proposal when a positive offset makes one full note end unsafe", async () => {
      settings={seed:42,timingTicks:2,velocityAmount:0};selectedNoteIds=[selectedNoteIds[0]];updateSelectedOriginals(note=>({...note,id:noteIdWithTimingDirection('positive'),startTick:Number.MAX_SAFE_INTEGER-note.durationTicks}));const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,settings)).toThrow();expect(()=>producerFunction()(capture,h.project,h.variant,settings)).toThrow();await refuse(await request(id),id);
    });

    it("accepts maximum timing and clamps negative starts to zero without changing lengths", async () => {
      settings={seed:Number.MAX_SAFE_INTEGER,timingTicks:Number.MAX_SAFE_INTEGER,velocityAmount:0.25};updateSelectedOriginals((note,index)=>({...note,id:noteIdWithTimingDirection('negative',String(index))}));const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([0,0]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,47]);
    });

    it("retains loop playback and stored notes beyond the arrangement after humanization", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.clip.durationTicks).toBe(1920);expect(parts.clip.loopLengthTicks).toBe(1);expect(parts.notes.some(note=>note.startTick+note.durationTicks>1)).toBe(true);
    });

    it("exposes detached linked-source musical preview settings ranges and touch counts", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,original=structuredClone(clip),authored={...settings},preview=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,authored);expect(preview.proposedNotes).toEqual(selectedNoteIds.map(sourceNoteId=>({sourceNoteId,...independentHumanizedValues(clip.notes[sourceNoteId])})));for(const note of preview.proposedNotes)expect(Object.keys(note).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());expect(preview.sourceStartTick).toBe(23);expect(preview.sourceEndTick).toBe(266);expect(preview.proposedStartTick).toBe(Math.min(...preview.proposedNotes.map(note=>note.startTick)));expect(preview.proposedEndTick).toBe(Math.max(...preview.proposedNotes.map(note=>note.startTick+note.durationTicks)));expect(preview.changedCount).toBe(preview.changedNoteIds.length);expect(preview.canonicalTouchedNoteCount).toBe(2);preview.settings.seed=-100;preview.sourceNoteIds.reverse();preview.proposedNotes[0].velocity=0.1;expect(clip).toEqual(original);expect(authored).toEqual(settings);
    });

    it("repeats the same ID-seeded pattern cumulatively through fresh captured frames", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const first=(await projects.getBranch(id))!;expectHumanized(before,first);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const second=(await projects.getBranch(id))!,parts=expectHumanized(first,second);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));for(const note of parts.notes)expect(note.velocity).not.toBe((before.clips[selectedClipId]as MidiClip).notes[note.id].velocity);
    });

    it("keys the same offsets by note ID independently of explicit selection order", async () => {
      const original=main().clips[selectedClipId]as MidiClip,a=common.humanVariantMidiNoteHumanizationPreview(original,selectedNoteIds,settings);selectedNoteIds.reverse();const b=common.humanVariantMidiNoteHumanizationPreview(original,selectedNoteIds,settings);expect(b.proposedNotes).toEqual([...a.proposedNotes].reverse());expect(b.changedNoteIds).toEqual([...a.changedNoteIds].reverse());const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectHumanized(before,(await projects.getBranch(id))!);
    });

    it("uses identical Core seed text for zero and negative zero", async () => {
      const clip=main().clips[selectedClipId]as MidiClip,a=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,{...settings,seed:0}),b=common.humanVariantMidiNoteHumanizationPreview(clip,selectedNoteIds,{...settings,seed:-0});expect(a.proposedNotes).toEqual(b.proposedNotes);settings={...settings,seed:-0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectHumanized(before,(await projects.getBranch(id))!);
    });

    it("accepts a fractional normalized velocity amount without percentage coercion", async () => {
      settings={seed:-17,timingTicks:0,velocityAmount:0.123456789};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(value.velocityAmount).toBe(0.123456789);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectHumanized(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([173,23]);expect(parts.notes.map(musicalNoteValues)).toEqual(parts.selectedOriginals.map(note=>independentHumanizedValues(note)));
    });

    it("withholds unsafe canonical changed selected note revision", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds a maximum-revision clamped selected note still touched by Core", async () => {
      settings={seed:42,timingTicks:0,velocityAmount:1};updateSelectedOriginals((note,index)=>({...note,velocity:index===0?(humanizationUnitOracle(settings.seed,note.id+':v')>0.5?1:0):0.5,revision:index===0?Number.MAX_SAFE_INTEGER:note.revision}));const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(await request(id),id);
    });

    it("refuses missing producer and preview settings containers", async () => {
      const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),bad=undefined as unknown as common.HumanVariantMidiNoteHumanizationSettings;expect(()=>producerFunction()(capture,h.project,h.variant,bad)).toThrow();expect(()=>common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,bad)).toThrow();
    });

    it("refuses null producer and preview settings containers", async () => {
      const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),bad=null as unknown as common.HumanVariantMidiNoteHumanizationSettings;expect(()=>producerFunction()(capture,h.project,h.variant,bad)).toThrow();expect(()=>common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,bad)).toThrow();
    });

    it("refuses array producer and preview settings containers", async () => {
      const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),bad=[]as unknown as common.HumanVariantMidiNoteHumanizationSettings;expect(()=>producerFunction()(capture,h.project,h.variant,bad)).toThrow();expect(()=>common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,bad)).toThrow();
    });

    it("refuses extra producer and preview settings containers", async () => {
      const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),bad=({...settings,gridTicks:1})as unknown as common.HumanVariantMidiNoteHumanizationSettings;expect(()=>producerFunction()(capture,h.project,h.variant,bad)).toThrow();expect(()=>common.humanVariantMidiNoteHumanizationPreview(capture.clip,selectedNoteIds,bad)).toThrow();
    });
  });

  describe('arpeggiation rules the per-edit file pinned', () => {
    type MidiNoteArpeggiationRequest = Extract<common.HumanVariantRequest, { action: 'arpeggiate-midi-notes' }>;
    let stepTicks: number;
    beforeEach(() => { stepTicks = 12; });
    async function request(id:string):Promise<MidiNoteArpeggiationRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'arpeggiate-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteArpeggiation:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],stepTicks};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('arpeggiate-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function canonicalArpeggiation(before:AIMuseProject,selection=selectedNoteIds,authored=stepTicks) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_arpeggiation',clientOperationId:'expected_main_arpeggiation',projectId:before.id,actor:HUMAN_ACTOR,label:'Arpeggiate MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',
        operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'arpeggiate',stepTicks:authored,expectedRevision:clip.revision}]};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectArpeggiated(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalArpeggiation(before),expected=canonical.clips[selectedClipId]as MidiClip;
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.pitchBends).toEqual(original.pitchBends);
      for(const[id,note]of Object.entries(original.notes))if(selectedNoteIds.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selectedNoteIds.map(id=>clip.notes[id]),selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),changedIds:selectedNoteIds.filter(id=>clip.notes[id].startTick!==original.notes[id].startTick||clip.notes[id].durationTicks!==original.notes[id].durationTicks),canonical};
    }

    it("orders by ascending pitch from earliest selected start while capping only lengths independently", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>({start:n.startTick,length:n.durationTicks,pitch:n.pitch,channel:n.channel}))).toEqual([{start:35,length:12,pitch:67,channel:12},{start:23,length:12,pitch:61,channel:3}]);for(const[index,note]of parts.notes.entries())for(const key of['id','pitch','velocity','releaseVelocity','channel','probability']as const)expect(note[key]).toEqual(parts.selectedOriginals[index][key]);
    });

    it("matches actual Core arpeggiation at authored step 1", async () => {
      stepTicks=1;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>[n.startTick,n.durationTicks])).toEqual([[24,1],[23,1]]);
    });

    it("matches actual Core arpeggiation at authored step 47", async () => {
      stepTicks=47;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>[n.startTick,n.durationTicks])).toEqual([[70,47],[23,47]]);
    });

    it("matches actual Core arpeggiation at authored step 75", async () => {
      stepTicks=75;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>[n.startTick,n.durationTicks])).toEqual([[98,75],[23,47]]);
    });

    it("preserves pitch-zero and pitch127 while sorting across selected channels", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].pitch=0;clip.notes[selectedNoteIds[1]].pitch=127;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>[n.startTick,n.durationTicks,n.pitch,n.channel])).toEqual([[23,12,0,12],[35,12,127,3]]);
    });

    it("anchors the lowest-pitch note at the earliest start even when that start belonged to the higher pitch", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].startTick=5;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.startTick)).toEqual([17,5]);
    });

    it("uses original start as the secondary key for equal pitches", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].pitch=60;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.startTick)).toEqual([35,23]);
    });

    it("retains explicit caller order for exact pitch and start ties across channels", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds){clip.notes[id].pitch=60;clip.notes[id].startTick=100;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.startTick)).toEqual([100,112]);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);
    });

    it("retains explicit caller order for exact pitch and start ties after reversing selection", async () => {
      selectedNoteIds.reverse();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds){clip.notes[id].pitch=60;clip.notes[id].startTick=100;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.startTick)).toEqual([100,112]);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);
    });

    it("updates an already aligned selected peer metadata while only another musical note changes", async () => {
      stepTicks=47;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.changedIds).toEqual([selectedNoteIds[0]]);expect(parts.clip.notes[selectedNoteIds[1]].startTick).toBe(23);expect(parts.clip.notes[selectedNoteIds[1]].durationTicks).toBe(47);expect(parts.clip.notes[selectedNoteIds[1]].revision).toBe(parts.original.notes[selectedNoteIds[1]].revision+1);
    });

    it("retains own-map note IDs named revision and updatedAt while arpeggiating", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.clip.notes.revision.startTick).toBe(35);expect(parts.clip.notes.updatedAt.startTick).toBe(23);expect(parts.clip.notes.revision.durationTicks).toBe(12);expect(parts.clip.notes.updatedAt.durationTicks).toBe(12);expect(parts.clip.notes.revision.pitch).toBe(67);expect(parts.clip.notes.updatedAt.pitch).toBe(61);
    });

    it("retains the stored loop and arrangement while previewing proposed notes beyond playback", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=1;clip.durationTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.clip.loopEnabled).toBe(true);expect(parts.clip.loopLengthTicks).toBe(1);expect(parts.clip.durationTicks).toBe(1);expect(parts.notes.every(n=>n.startTick>1)).toBe(true);
    });

    it("produces a one-tick single selected note without shortening any unselected note", async () => {
      selectedNoteIds=[selectedNoteIds[1]];changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].durationTicks=2;});stepTicks=1;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick).toBe(23);expect(parts.notes[0].durationTicks).toBe(1);
    });

    it("retains a single selected source end at the safe maximum while shortening its duration", async () => {
      selectedNoteIds=[selectedNoteIds[1]];changeStoredMain(p=>{const note=(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]];note.startTick=Number.MAX_SAFE_INTEGER-2;note.durationTicks=2;});stepTicks=1;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick).toBe(Number.MAX_SAFE_INTEGER-2);expect(parts.notes[0].durationTicks).toBe(1);
    });

    it("keeps a two-note proposed full end exactly at the safe maximum", async () => {
      stepTicks=Number.MAX_SAFE_INTEGER-1;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds){clip.notes[id].startTick=0;clip.notes[id].durationTicks=1;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes[0].startTick).toBe(Number.MAX_SAFE_INTEGER-1);expect(parts.notes[0].startTick+parts.notes[0].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("keeps a three-note multiplication and full end exactly inside the safe maximum", async () => {
      stepTicks=4503599627370495;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=[...clip.noteOrder];for(const id of selectedNoteIds){clip.notes[id].startTick=0;clip.notes[id].durationTicks=1;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);const ends=parts.notes.map(n=>n.startTick+n.durationTicks);expect(Math.max(...ends)).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("withholds exhausted selected revision whose musical timing changes", async () => {
      stepTicks=12;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds exhausted already-aligned selected revision still touched by Core", async () => {
      stepTicks=47;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("allows every selected metadata revision to reach the exact safe maximum", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectArpeggiated(before,(await projects.getBranch(id))!);expect(parts.notes.every(n=>n.revision===Number.MAX_SAFE_INTEGER)).toBe(true);
    });

    it("exposes exact detached linked timing sorted IDs ranges and all-selected metadata without inferred identities", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=common.humanVariantMidiNoteArpeggiationPreview(value.expectedClip,value.noteIds,stepTicks);expect(preview).toEqual({clipId:selectedClipId,sourceNoteIds:selectedNoteIds,orderedSourceNoteIds:[...selectedNoteIds].reverse(),sourceStartTick:23,sourceEndTick:266,stepTicks:12,proposedStartTick:23,proposedEndTick:47,proposedNotes:selectedNoteIds.map((id,index)=>({sourceNoteId:id,...musicalNoteValues(value.expectedClip.notes[id]),startTick:index===0?35:23,durationTicks:12})),changedNoteIds:selectedNoteIds,changedCount:2,canonicalTouchedNoteIds:[...selectedNoteIds].reverse(),canonicalTouchedNoteCount:2});for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.orderedSourceNoteIds.reverse();preview.canonicalTouchedNoteIds.reverse();preview.proposedNotes[0].startTick=1;expect(value).toEqual(before);
    });
  });

  describe('legato rules the per-edit file pinned', () => {
    type MidiNoteLegatoRequest = Extract<common.HumanVariantRequest, { action: 'legato-midi-notes' }>;
    let gapTicks: number;
    beforeEach(() => { gapTicks = 0; });
    async function request(id:string):Promise<MidiNoteLegatoRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'legato-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteLegato:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],gapTicks};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('legato-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function canonicalLegato(before:AIMuseProject,selection=selectedNoteIds,authored=gapTicks) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_legato',clientOperationId:'expected_main_legato',projectId:before.id,actor:HUMAN_ACTOR,label:'Legato MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',
        operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'legato',gapTicks:authored,expectedRevision:clip.revision}]};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectLegato(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalLegato(before),expected=canonical.clips[selectedClipId]as MidiClip;
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.pitchBends).toEqual(original.pitchBends);
      const touchedIds=selectedNoteIds.map(id=>original.notes[id]).sort((a,b)=>a.startTick-b.startTick).slice(0,-1).map(note=>note.id);
      for(const[id,note]of Object.entries(original.notes))if(touchedIds.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selectedNoteIds.map(id=>clip.notes[id]),selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),changedIds:selectedNoteIds.filter(id=>clip.notes[id].durationTicks!==original.notes[id].durationTicks),canonical};
    }

    it("connects lengths in start order across selected channels while retaining starts and final note", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,150]);expect(parts.notes.map(n=>n.channel)).toEqual([12,3]);expect(parts.notes.map(n=>n.pitch)).toEqual([67,61]);expect(parts.notes.map(n=>n.velocity)).toEqual([0.73456789,0.8123456789]);expect(parts.clip.notes[selectedNoteIds[0]]).toEqual(parts.original.notes[selectedNoteIds[0]]);
    });

    it("matches Main minimum-length and gap semantics at 10", async () => {
      gapTicks=10;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,140]);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);
    });

    it("matches Main minimum-length and gap semantics at -10", async () => {
      gapTicks=-10;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,160]);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);
    });

    it("matches Main minimum-length and gap semantics at 150", async () => {
      gapTicks=150;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,1]);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);
    });

    it("matches Main minimum-length and gap semantics at 9007199254740991", async () => {
      gapTicks=9007199254740991;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes.map(n=>n.durationTicks)).toEqual([93,1]);expect(parts.notes.map(n=>n.startTick)).toEqual([173,23]);
    });

    it("retains own-map selected note IDs named revision and updatedAt while applying legato", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.notes.revision.id).toBe('revision');expect(parts.clip.notes.updatedAt.id).toBe('updatedAt');expect(musicalNoteValues(parts.clip.notes.revision)).toEqual(musicalNoteValues(parts.original.notes.revision));expect(musicalNoteValues(parts.clip.notes.updatedAt)).toEqual({...musicalNoteValues(parts.original.notes.updatedAt),durationTicks:150});
    });

    it("allows untouched final selected note at maximum revision", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.notes[selectedNoteIds[0]]).toEqual(parts.original.notes[selectedNoteIds[0]]);
    });

    it("lets a touched note revision reach the exact safe maximum", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.notes[selectedNoteIds[1]].revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("withholds a touched maximum revision before canonical mutation", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(await request(id),id);
    });

    it("retains caller-order tie precedence with reversed selection false", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].startTick=100;});const id=await prepared(),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteLegatoPreview(before.clips[selectedClipId]as MidiClip,selectedNoteIds,gapTicks);expect(preview.orderedSourceNoteIds).toEqual(selectedNoteIds);expect(preview.unchangedLastNoteId).toBe(selectedNoteIds[1]);expect(preview.canonicalTouchedNoteIds).toEqual([selectedNoteIds[0]]);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes[0].durationTicks).toBe(1);expect(parts.notes[1]).toEqual(parts.selectedOriginals[1]);
    });

    it("retains caller-order tie precedence with reversed selection true", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].startTick=100;});selectedNoteIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteLegatoPreview(before.clips[selectedClipId]as MidiClip,selectedNoteIds,gapTicks);expect(preview.orderedSourceNoteIds).toEqual(selectedNoteIds);expect(preview.unchangedLastNoteId).toBe(selectedNoteIds[1]);expect(preview.canonicalTouchedNoteIds).toEqual([selectedNoteIds[0]]);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.notes[0].durationTicks).toBe(1);expect(parts.notes[1]).toEqual(parts.selectedOriginals[1]);
    });

    it("allows maximum revision on the final caller-ordered equal-start note", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].startTick=100;clip.notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectLegato(before,(await projects.getBranch(id))!);
    });

    it("distinguishes one changed length from two preceding-note metadata updates and untouched last MAX", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[1]].durationTicks=150;const last=clip.noteOrder.find(id=>!selectedNoteIds.includes(id))!;clip.notes[last].revision=Number.MAX_SAFE_INTEGER;selectedNoteIds.push(last);});const id=await prepared(),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteLegatoPreview(before.clips[selectedClipId]as MidiClip,selectedNoteIds,gapTicks);expect(preview.changedNoteIds).toEqual([selectedNoteIds[0]]);expect(preview.changedCount).toBe(1);expect(preview.canonicalTouchedNoteIds).toEqual([selectedNoteIds[1],selectedNoteIds[0]]);expect(preview.canonicalTouchedNoteCount).toBe(2);expect(preview.unchangedLastNoteId).toBe(selectedNoteIds[2]);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.notes[selectedNoteIds[1]].durationTicks).toBe(150);expect(parts.clip.notes[selectedNoteIds[1]].revision).toBe(parts.original.notes[selectedNoteIds[1]].revision+1);expect(parts.clip.notes[selectedNoteIds[2]]).toEqual(parts.original.notes[selectedNoteIds[2]]);
    });

    it("accepts512 explicit notes while touching only511 preceding sorted notes", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,original=structuredClone(clip.notes[selectedNoteIds[0]]);clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const id='legato_source_'+i;clip.notes[id]={...structuredClone(original),id,startTick:i*5,durationTicks:2,pitch:i%128,channel:i%16};clip.noteOrder.push(id);}selectedNoteIds=[...clip.noteOrder].reverse();clip.notes[clip.noteOrder[511]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,preview=common.humanVariantMidiNoteLegatoPreview(before.clips[selectedClipId]as MidiClip,selectedNoteIds,gapTicks);expect(preview.canonicalTouchedNoteCount).toBe(511);expect(preview.changedCount).toBe(511);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);expect(parts.clip.notes.legato_source_511).toEqual(parts.original.notes.legato_source_511);
    });

    it("accepts a negative gap producing a full note end exactly at the safe maximum", async () => {
      gapTicks=-Number.MAX_SAFE_INTEGER+1;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[1]].startTick=0;clip.notes[selectedNoteIds[1]].durationTicks=1;clip.notes[selectedNoteIds[0]].startTick=1;clip.notes[selectedNoteIds[0]].durationTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.notes[selectedNoteIds[1]].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("separates musical duration preview sorted/touched IDs and unchanged final note from full originals", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!,clip=before.clips[selectedClipId]as MidiClip,original=structuredClone(clip),preview=common.humanVariantMidiNoteLegatoPreview(clip,selectedNoteIds,gapTicks);expect(preview.sourceNoteIds).toEqual(selectedNoteIds);expect(preview.orderedSourceNoteIds).toEqual([selectedNoteIds[1],selectedNoteIds[0]]);expect(preview.canonicalTouchedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.unchangedLastNoteId).toBe(selectedNoteIds[0]);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.gapTicks).toBe(0);expect(preview.sourceStartTick).toBe(23);expect(preview.sourceEndTick).toBe(266);expect(preview.proposedEndTick).toBe(266);for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.orderedSourceNoteIds.reverse();preview.canonicalTouchedNoteIds.reverse();preview.proposedNotes[0].durationTicks=1;expect(clip).toEqual(original);
    });

    it("retains loop arrangement and notes stored beyond playback after legato", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.durationTicks).toBe(1920);expect(parts.clip.loopLengthTicks).toBe(1);expect(parts.notes.some(note=>note.startTick+note.durationTicks>1)).toBe(true);
    });

    it("retains nonzero arrangement offset while connecting relative source starts", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).startTick=960;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectLegato(before,(await projects.getBranch(id))!);expect(parts.clip.startTick).toBe(960);expect(parts.notes.map(note=>note.startTick)).toEqual([173,23]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,150]);
    });
  });

  describe('group move rules the per-edit file pinned', () => {
    type MidiNoteMoveRequest = Extract<common.HumanVariantRequest, { action: 'move-midi-notes' }>;
    let deltaTicks:number, deltaPitch:number;
    beforeEach(() => { deltaTicks = 12; deltaPitch = 1; });
    async function request(id:string):Promise<MidiNoteMoveRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'move-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteMove:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],deltaTicks,deltaPitch};
    }
    function canonicalMove(before:AIMuseProject,selection=selectedNoteIds,ticks=deltaTicks,pitch=deltaPitch) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_group_move',clientOperationId:'expected_main_group_move',projectId:before.id,actor:HUMAN_ACTOR,label:'Move MIDI notes',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:noteGroupUpdates(clip,previewNoteGroup(selectedNotes(clip,selection),'move',ticks,pitch))};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectEdited(before:AIMuseProject,after:AIMuseProject,ticks=deltaTicks,pitch=deltaPitch,selection=selectedNoteIds) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalMove(before,selection,ticks,pitch),expected=canonical.clips[selectedClipId]as MidiClip,operations=noteGroupUpdates(original,previewNoteGroup(selectedNotes(original,selection),'move',ticks,pitch)),touched=operations.map(op=>'noteId'in op?op.noteId:'');
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+operations.length);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
      for(const[id,note]of Object.entries(original.notes))if(touched.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selection.map(id=>clip.notes[id]),selectedOriginals:selection.map(id=>original.notes[id]),canonical,operations,touched};
    }
    function previewFor(value:MidiNoteMoveRequest) { return common.humanVariantMidiNoteMovePreview(value.expectedClip,value.noteIds,value.deltaTicks,value.deltaPitch); }
    function expectPreviewOracle(value:MidiNoteMoveRequest) {
      const before=value.expectedClip,preview=previewFor(value),operations=noteGroupUpdates(before as MidiClip,previewNoteGroup(selectedNotes(before as MidiClip,value.noteIds),'move',value.deltaTicks,value.deltaPitch));
      expect(preview.canonicalTouchedNoteIds).toEqual(operations.map(op=>'noteId'in op?op.noteId:''));expect(preview.canonicalClipRevisionIncrement).toBe(operations.length);expect(preview.canonicalTouchedNoteCount).toBe(operations.length);
      const core=operations.length?canonicalMove({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.noteIds,value.deltaTicks,value.deltaPitch).clips[selectedClipId]as MidiClip:before as MidiClip;
      expect(preview.proposedNotes).toEqual(value.noteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(core.notes[id])})));
      return preview;
    }

    it("matches Main joint move with independent exact values", async () => {
      deltaTicks=12;deltaPitch=1;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([185,35]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([68,62]);expect(preview.boundedDeltaTicks).toBe(12);expect(preview.boundedDeltaPitch).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([185,35]);expect(r.notes.map(n=>n.pitch)).toEqual([68,62]);
    });

    it("matches Main time only with explicit zero pitch with independent exact values", async () => {
      deltaTicks=12;deltaPitch=0;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([185,35]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(12);expect(preview.boundedDeltaPitch).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([185,35]);expect(r.notes.map(n=>n.pitch)).toEqual([67,61]);
    });

    it("matches Main pitch only with explicit zero time with independent exact values", async () => {
      deltaTicks=0;deltaPitch=1;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([68,62]);expect(preview.boundedDeltaTicks).toBe(0);expect(preview.boundedDeltaPitch).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([173,23]);expect(r.notes.map(n=>n.pitch)).toEqual([68,62]);
    });

    it("matches Main shared lower time and pitch bound with independent exact values", async () => {
      deltaTicks=-1000;deltaPitch=-1000;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([150,0]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([6,0]);expect(preview.boundedDeltaTicks).toBe(-23);expect(preview.boundedDeltaPitch).toBe(-61);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([150,0]);expect(r.notes.map(n=>n.pitch)).toEqual([6,0]);
    });

    it("matches Main shared upper pitch bound with independent exact values", async () => {
      deltaTicks=12;deltaPitch=1000;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([185,35]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([127,121]);expect(preview.boundedDeltaTicks).toBe(12);expect(preview.boundedDeltaPitch).toBe(60);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([185,35]);expect(r.notes.map(n=>n.pitch)).toEqual([127,121]);
    });

    it("matches Main safe maximum time and pitch with independent exact values", async () => {
      deltaTicks=Number.MAX_SAFE_INTEGER;deltaPitch=Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([Number.MAX_SAFE_INTEGER-93,Number.MAX_SAFE_INTEGER-243]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([127,121]);expect(preview.boundedDeltaTicks).toBe(Number.MAX_SAFE_INTEGER-266);expect(preview.boundedDeltaPitch).toBe(60);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([Number.MAX_SAFE_INTEGER-93,Number.MAX_SAFE_INTEGER-243]);expect(r.notes.map(n=>n.pitch)).toEqual([127,121]);
    });

    it("matches Main safe minimum time and pitch with independent exact values", async () => {
      deltaTicks=-Number.MAX_SAFE_INTEGER;deltaPitch=-Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([150,0]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([6,0]);expect(preview.boundedDeltaTicks).toBe(-23);expect(preview.boundedDeltaPitch).toBe(-61);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([150,0]);expect(r.notes.map(n=>n.pitch)).toEqual([6,0]);
    });

    it("bounds time at safe end while an effectful pitch-only result updates all notes", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].startTick=Number.MAX_SAFE_INTEGER-clip.notes[selectedNoteIds[0]].durationTicks;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.boundedDeltaTicks).toBe(0);expect(preview.boundedDeltaPitch).toBe(1);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.operations.every(op=>op.kind==='midi.note.update'&&JSON.stringify(op.changes).startsWith('{"pitch":'))).toBe(true);
    });

    it("keeps caller musical order separate from numeric-ID canonical operation order", async () => {
      const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedNoteIds.map(id=>clip.notes[id]),keep=clip.notes[clip.noteOrder.at(-1)!];clip.notes={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['10','2'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceNoteIds).toEqual(['10','2']);expect(preview.canonicalTouchedNoteIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("supports512 explicit notes when pitch saturates but time changes every note", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,seed=clip.notes[selectedNoteIds[0]];clip.notes=Object.fromEntries(Array.from({length:512},(_,i)=>{const note={...structuredClone(seed),id:'move_group_'+i,startTick:i*3,durationTicks:2,pitch:i%128};return[note.id,note];}));clip.noteOrder=Object.keys(clip.notes);selectedNoteIds=[...clip.noteOrder].reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.boundedDeltaPitch).toBe(0);expect(preview.canonicalClipRevisionIncrement).toBe(512);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("preserves stored notes beyond clip and loop without moving arrangement or controllers", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=40;clip.loopEnabled=true;clip.loopLengthTicks=20;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).proposedEndTick).toBe(278);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("links eight detached musical fields without authoring identities or operations", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=expectPreviewOracle(value);for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.proposedNotes[0].pitch=0;preview.canonicalUpdates[0].changes.pitch=0;expect(value).toEqual(before);
    });
  });

  describe('group resize rules the per-edit file pinned', () => {
    type MidiNoteResizeRequest = Extract<common.HumanVariantRequest, { action: 'resize-midi-notes' }>;
    let deltaTicks:number;
    beforeEach(() => { deltaTicks = 12; });
    async function request(id:string):Promise<MidiNoteResizeRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'resize-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteResize:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],deltaTicks};
    }
    function canonicalResize(before:AIMuseProject,selection=selectedNoteIds,ticks=deltaTicks) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_group_resize',clientOperationId:'expected_main_group_resize',projectId:before.id,actor:HUMAN_ACTOR,label:'Resize MIDI notes',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:noteGroupUpdates(clip,previewNoteGroup(selectedNotes(clip,selection),'resize',ticks,0))};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectEdited(before:AIMuseProject,after:AIMuseProject,ticks=deltaTicks,selection=selectedNoteIds) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalResize(before,selection,ticks),expected=canonical.clips[selectedClipId]as MidiClip,operations=noteGroupUpdates(original,previewNoteGroup(selectedNotes(original,selection),'resize',ticks,0)),touched=operations.map(op=>'noteId'in op?op.noteId:'');
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+operations.length);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
      for(const[id,note]of Object.entries(original.notes))if(touched.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selection.map(id=>clip.notes[id]),selectedOriginals:selection.map(id=>original.notes[id]),canonical,operations,touched};
    }
    function previewFor(value:MidiNoteResizeRequest) { return common.humanVariantMidiNoteResizePreview(value.expectedClip,value.noteIds,value.deltaTicks); }
    function expectPreviewOracle(value:MidiNoteResizeRequest) {
      const before=value.expectedClip,preview=previewFor(value),operations=noteGroupUpdates(before as MidiClip,previewNoteGroup(selectedNotes(before as MidiClip,value.noteIds),'resize',value.deltaTicks,0));
      expect(preview.canonicalTouchedNoteIds).toEqual(operations.map(op=>'noteId'in op?op.noteId:''));expect(preview.canonicalClipRevisionIncrement).toBe(operations.length);expect(preview.canonicalTouchedNoteCount).toBe(operations.length);
      const core=operations.length?canonicalResize({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.noteIds,value.deltaTicks).clips[selectedClipId]as MidiClip:before as MidiClip;
      expect(preview.proposedNotes).toEqual(value.noteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(core.notes[id])})));
      return preview;
    }

    it("matches Main positive duration shift with independent exact durations", async () => {
      deltaTicks=12;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([105,59]);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(12);expect(preview.changedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([105,59]);expect(r.operations.every(op=>op.kind==='midi.note.update'&&Object.keys(op.changes).join(',')==='durationTicks')).toBe(true);
    });

    it("matches Main negative duration shift with independent exact durations", async () => {
      deltaTicks=-12;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([81,35]);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(-12);expect(preview.changedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([81,35]);expect(r.operations.every(op=>op.kind==='midi.note.update'&&Object.keys(op.changes).join(',')==='durationTicks')).toBe(true);
    });

    it("matches Main shared minimum length bound with independent exact durations", async () => {
      deltaTicks=-1000;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([47,1]);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(-46);expect(preview.changedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([47,1]);expect(r.operations.every(op=>op.kind==='midi.note.update'&&Object.keys(op.changes).join(',')==='durationTicks')).toBe(true);
    });

    it("matches Main safe maximum end bound with independent exact durations", async () => {
      deltaTicks=Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([Number.MAX_SAFE_INTEGER-173,Number.MAX_SAFE_INTEGER-219]);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(Number.MAX_SAFE_INTEGER-266);expect(preview.changedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([Number.MAX_SAFE_INTEGER-173,Number.MAX_SAFE_INTEGER-219]);expect(r.operations.every(op=>op.kind==='midi.note.update'&&Object.keys(op.changes).join(',')==='durationTicks')).toBe(true);
    });

    it("matches Main safe minimum request bound with independent exact durations", async () => {
      deltaTicks=-Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([47,1]);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([67,61]);expect(preview.boundedDeltaTicks).toBe(-46);expect(preview.changedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([47,1]);expect(r.operations.every(op=>op.kind==='midi.note.update'&&Object.keys(op.changes).join(',')==='durationTicks')).toBe(true);
    });

    it("keeps caller musical order separate from numeric-ID canonical operation order", async () => {
      const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedNoteIds.map(id=>clip.notes[id]),keep=clip.notes[clip.noteOrder.at(-1)!];clip.notes={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['10','2'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceNoteIds).toEqual(['10','2']);expect(preview.canonicalTouchedNoteIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("supports512 explicit notes with one shared duration shift and complete revision cost", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,seed=clip.notes[selectedNoteIds[0]];clip.notes=Object.fromEntries(Array.from({length:512},(_,i)=>{const note={...structuredClone(seed),id:'resize_group_'+i,startTick:i*3,durationTicks:2,pitch:i%128};return[note.id,note];}));clip.noteOrder=Object.keys(clip.notes);selectedNoteIds=[...clip.noteOrder].reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.every(n=>n.durationTicks===14)).toBe(true);expect(preview.canonicalClipRevisionIncrement).toBe(512);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("preserves stored notes beyond clip and loop without moving arrangement or controllers", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=40;clip.loopEnabled=true;clip.loopLengthTicks=20;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).proposedEndTick).toBe(278);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("links eight detached musical fields without authoring identities or operations", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=expectPreviewOracle(value);for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.proposedNotes[0].durationTicks=1;preview.canonicalUpdates[0].changes.durationTicks=1;expect(value).toEqual(before);
    });
  });

  describe('velocity shift rules the per-edit file pinned', () => {
    type MidiNoteVelocityShiftRequest = Extract<common.HumanVariantRequest, { action: 'shift-midi-note-velocities' }>;
    let velocityDelta:number;
    beforeEach(() => { velocityDelta = 0.125; });
    async function request(id:string):Promise<MidiNoteVelocityShiftRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'shift-midi-note-velocities',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteVelocityShift:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],velocityDelta};
    }
    function canonicalVelocity(before:AIMuseProject,selection=selectedNoteIds,delta=velocityDelta) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_velocity_shift',clientOperationId:'expected_main_velocity_shift',projectId:before.id,actor:HUMAN_ACTOR,label:'Change MIDI note velocities',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:noteGroupUpdates(clip,previewNoteVelocities(selectedNotes(clip,selection),delta))};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectEdited(before:AIMuseProject,after:AIMuseProject,delta=velocityDelta,selection=selectedNoteIds) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalVelocity(before,selection,delta),expected=canonical.clips[selectedClipId]as MidiClip,operations=noteGroupUpdates(original,previewNoteVelocities(selectedNotes(original,selection),delta)),touched=operations.map(op=>'noteId'in op?op.noteId:'');
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+operations.length);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
      for(const[id,note]of Object.entries(original.notes))if(touched.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:selection.map(id=>clip.notes[id]),selectedOriginals:selection.map(id=>original.notes[id]),canonical,operations,touched};
    }
    function previewFor(value:MidiNoteVelocityShiftRequest) { return common.humanVariantMidiNoteVelocityShiftPreview(value.expectedClip,value.noteIds,value.velocityDelta); }
    function expectPreviewOracle(value:MidiNoteVelocityShiftRequest) {
      const before=value.expectedClip,preview=previewFor(value),operations=noteGroupUpdates(before as MidiClip,previewNoteVelocities(selectedNotes(before as MidiClip,value.noteIds),value.velocityDelta));
      expect(preview.canonicalTouchedNoteIds).toEqual(operations.map(op=>'noteId'in op?op.noteId:''));expect(preview.canonicalClipRevisionIncrement).toBe(operations.length);expect(preview.canonicalTouchedNoteCount).toBe(operations.length);
      const core=operations.length?canonicalVelocity({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.noteIds,value.velocityDelta).clips[selectedClipId]as MidiClip:before as MidiClip;
      expect(preview.proposedNotes).toEqual(value.noteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(core.notes[id])})));
      return preview;
    }
    function binaryVelocities() { changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].velocity=0.75;clip.notes[selectedNoteIds[1]].velocity=0.25;}); }

    it("matches Main positive velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.875,0.375]);expect(preview.boundedVelocityDelta).toBe(0.125);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0.875,0.375]);
    });

    it("matches Main negative velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=-0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.625,0.125]);expect(preview.boundedVelocityDelta).toBe(-0.125);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0.625,0.125]);
    });

    it("matches Main upper shared bound velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=0.9;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([1,0.5]);expect(preview.boundedVelocityDelta).toBe(0.25);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([1,0.5]);
    });

    it("matches Main lower shared bound velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=-0.9;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.5,0]);expect(preview.boundedVelocityDelta).toBe(-0.25);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0.5,0]);
    });

    it("matches Main finite positive maximum velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([1,0.5]);expect(preview.boundedVelocityDelta).toBe(0.25);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([1,0.5]);
    });

    it("matches Main finite negative maximum velocity shift with independent binary values", async () => {
      binaryVelocities();velocityDelta=-Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.5,0]);expect(preview.boundedVelocityDelta).toBe(-0.25);expect(preview.canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0.5,0]);
    });

    it("admits rounding-unchanged selected maximum peer for tiny delta 1e-18", async () => {
      velocityDelta=1e-18;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].velocity=0.5;clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;clip.notes[selectedNoteIds[1]].velocity=0;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.canonicalClipRevisionIncrement).toBe(1);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.5,velocityDelta]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.clip.notes[selectedNoteIds[0]]).toEqual(r.original.notes[selectedNoteIds[0]]);
    });

    it("admits rounding-unchanged selected maximum peer for tiny delta Number.MIN_VALUE", async () => {
      velocityDelta=Number.MIN_VALUE;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].velocity=0.5;clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;clip.notes[selectedNoteIds[1]].velocity=0;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.canonicalClipRevisionIncrement).toBe(1);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.5,velocityDelta]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.clip.notes[selectedNoteIds[0]]).toEqual(r.original.notes[selectedNoteIds[0]]);
    });

    it("refuses touched maximum note metadata before transaction snapshot graph or history", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id);expect(()=>previewFor(value)).toThrow();await refuse(value,id);
    });

    it("refuses full two-update clip cost when only one safe step remains", async () => {
      changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),value=await request(id);expect(()=>previewFor(value)).toThrow();await refuse(value,id);
    });

    it("preserves explicit caller preview order versus numeric canonical operation order", async () => {
      const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedNoteIds.map(id=>clip.notes[id]),keep=clip.notes[clip.noteOrder.at(-1)!];clip.notes={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['10','2'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceNoteIds).toEqual(['10','2']);expect(preview.canonicalTouchedNoteIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("supports single explicit recorded note without a fallback", async () => {
      selectedNoteIds=[selectedNoteIds[1]];const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalTouchedNoteCount).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("supports512 explicit caller notes with exact512 revision cost", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,seed=clip.notes[selectedNoteIds[0]];clip.notes=Object.fromEntries(Array.from({length:512},(_,i)=>{const note={...structuredClone(seed),id:'velocity_group_'+i,startTick:i*3,durationTicks:2,pitch:i%128,velocity:0.25};return[note.id,note];}));clip.noteOrder=Object.keys(clip.notes);selectedNoteIds=[...clip.noteOrder].reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(512);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("preserves stored notes beyond clip and loop without arrangement changes", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=40;clip.loopEnabled=true;clip.loopLengthTicks=20;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceEndTick).toBe(266);expect(preview.proposedEndTick).toBe(266);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("links exactly eight detached musical fields and preserves complete request originals", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=expectPreviewOracle(value);for(const row of preview.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.proposedNotes[0].velocity=0;preview.canonicalUpdates[0].changes.velocity=0;expect(value).toEqual(before);
    });
  });

  describe('phrase removal rules the per-edit file pinned', () => {
    type MidiNotePhraseRemovalRequest = Extract<common.HumanVariantRequest, { action: 'delete-midi-notes' }>;
    async function request(id:string):Promise<MidiNotePhraseRemovalRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'delete-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNotePhraseRemoval:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds]};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('delete-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function canonicalRemoval(before:AIMuseProject,selection=selectedNoteIds) {
      const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_phrase_removal',clientOperationId:'expected_main_phrase_removal',projectId:before.id,actor:HUMAN_ACTOR,label:'Delete MIDI notes',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:deleteNoteGroup(clip,selection)};
      return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
    }
    function expectRemoved(before:AIMuseProject,after:AIMuseProject) {
      const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalRemoval(before),expected=canonical.clips[selectedClipId]as MidiClip,chosen=new Set(selectedNoteIds);
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+selectedNoteIds.length);expect(clip.noteOrder).toEqual(original.noteOrder.filter(id=>!chosen.has(id)));expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes).filter(id=>!chosen.has(id)));expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
      for(const[id,note]of Object.entries(original.notes))if(chosen.has(id))expect(Object.hasOwn(clip.notes,id)).toBe(false);else expect(clip.notes[id]).toEqual(note);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,selectedOriginals:selectedNoteIds.map(id=>original.notes[id]),canonical};
    }

    it("removes exactly caller-selected records while independently retaining the surviving full note", async () => {
      const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);const survivor=parts.original.noteOrder.find(id=>!selectedNoteIds.includes(id))!;expect(Object.keys(parts.clip.notes)).toEqual([survivor]);expect(parts.clip.noteOrder).toEqual([survivor]);expect(parts.clip.notes[survivor]).toEqual(parts.original.notes[survivor]);expect(parts.clip.revision).toBe(parts.original.revision+2);
    });

    it("removes all three explicit notes while retaining controllers bends and arrangement", async () => {
      changeStoredMain(p=>{selectedNoteIds=[...(p.clips[selectedClipId]as MidiClip).noteOrder].reverse();});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.notes).toEqual({});expect(parts.clip.noteOrder).toEqual([]);expect(Object.keys(parts.clip.controls)).toHaveLength(1);expect(Object.keys(parts.clip.pitchBends)).toHaveLength(1);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
    });

    it("removes a singleton recorded note and keeps the valid empty MIDI clip", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=[selectedNoteIds[1]];clip.notes={[selectedNoteIds[0]]:clip.notes[selectedNoteIds[0]]};clip.noteOrder=[...selectedNoteIds];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.notes).toEqual({});expect(parts.clip.noteOrder).toEqual([]);expect(parts.clip.revision).toBe(parts.original.revision+1);
    });

    it("preserves every surviving record when caller order differs from recorded order", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=[clip.noteOrder[2],clip.noteOrder[0]];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.noteOrder).toEqual([parts.original.noteOrder[1]]);
    });

    it("uses caller order for sequential expected revisions without reordering survivors", async () => {
      selectedNoteIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const clip=before.clips[selectedClipId]as MidiClip,tx=spy.mock.calls[0][1]as ProjectTransaction;expect(tx.operations).toEqual(selectedNoteIds.map((noteId,index)=>({kind:'midi.note.delete',clipId:selectedClipId,noteId,expectedRevision:clip.revision+index})));expectRemoved(before,(await projects.getBranch(id))!);
    });

    it("keeps one-tick arrangement while removing stored selected notes outside playback", async () => {
      changeStoredMain(p=>{p.clips[selectedClipId].durationTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.durationTicks).toBe(1);
    });

    it("keeps loop length and clip shaping while deleting outside the loop", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.loopLengthTicks).toBe(1);expect(parts.clip.loopEnabled).toBe(true);expect(parts.clip.fadeIn).toEqual(parts.original.fadeIn);expect(parts.clip.fadeOut).toEqual(parts.original.fadeOut);
    });

    it("allows selected maximum metadata revisions because removed notes are never touched", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedNoteIds)clip.notes[id].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.selectedOriginals.every(n=>n.revision===Number.MAX_SAFE_INTEGER)).toBe(true);
    });

    it("consumes exactly one clip revision step at the last safe starting revision", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,1).reverse();clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("consumes exactly 2 clip revision steps at the last safe starting revision", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,2).reverse();clip.revision=Number.MAX_SAFE_INTEGER-2;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("consumes exactly 3 clip revision steps at the last safe starting revision", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,3).reverse();clip.revision=Number.MAX_SAFE_INTEGER-3;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("withholds one removal when final clip revision would exceed the safe maximum", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,1);clip.revision=Number.MAX_SAFE_INTEGER-1+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>common.humanVariantMidiNotePhraseRemovalPreview(value.expectedClip,value.noteIds)).toThrow();expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds 2 removals when final clip revision would exceed the safe maximum", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,2);clip.revision=Number.MAX_SAFE_INTEGER-2+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>common.humanVariantMidiNotePhraseRemovalPreview(value.expectedClip,value.noteIds)).toThrow();expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("withholds 3 removals when final clip revision would exceed the safe maximum", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;selectedNoteIds=clip.noteOrder.slice(0,3);clip.revision=Number.MAX_SAFE_INTEGER-3+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>common.humanVariantMidiNotePhraseRemovalPreview(value.expectedClip,value.noteIds)).toThrow();expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("removes512 explicit notes in one atomic transaction with512 sequential revisions", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const note={...entityBase('note',HUMAN_ACTOR),startTick:i*2+1,durationTicks:1+i%3,pitch:i%128,velocity:0.75,releaseVelocity:0.125,channel:i%16,probability:0.7,revision:Number.MAX_SAFE_INTEGER};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=clip.noteOrder.slice(0,512).reverse();clip.revision=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.notes).toEqual({});expect(parts.clip.noteOrder).toEqual([]);expect(parts.clip.revision).toBe(parts.original.revision+512);
    });

    it("removes512 notes at the exact safe clip revision budget", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const note={...entityBase('note',HUMAN_ACTOR),startTick:i*2+1,durationTicks:1+i%3,pitch:i%128,velocity:0.75,releaseVelocity:0.125,channel:i%16,probability:0.7,revision:Number.MAX_SAFE_INTEGER};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=clip.noteOrder.slice(0,512).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("withholds512 deletions when only511 safe clip revisions remain", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const note={...entityBase('note',HUMAN_ACTOR),startTick:i*2+1,durationTicks:1+i%3,pitch:i%128,velocity:0.75,releaseVelocity:0.125,channel:i%16,probability:0.7,revision:Number.MAX_SAFE_INTEGER};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=clip.noteOrder.slice(0,512).reverse();clip.revision=Number.MAX_SAFE_INTEGER-511;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
    });

    it("removes512 while retaining the513th full maximum-revision note", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];for(let i=0;i<513;i++){const note={...entityBase('note',HUMAN_ACTOR),startTick:i*2+1,durationTicks:1+i%3,pitch:i%128,velocity:0.75,releaseVelocity:0.125,channel:i%16,probability:0.7,revision:Number.MAX_SAFE_INTEGER};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=clip.noteOrder.slice(0,512).reverse();clip.revision=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.clip.noteOrder).toEqual([parts.original.noteOrder[512]]);expect(parts.clip.notes[parts.original.noteOrder[512]]).toEqual(parts.original.notes[parts.original.noteOrder[512]]);
    });

    it("retains own-map IDs named revision and updatedAt without confusing clip metadata", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(Object.hasOwn(parts.clip.notes,'revision')).toBe(false);expect(Object.hasOwn(parts.clip.notes,'updatedAt')).toBe(false);expect(parts.clip.revision).toBe(parts.original.revision+2);
    });

    it("removes a selected safe-maximum full note end without changing survivors", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,note=clip.notes[selectedNoteIds[0]];note.startTick=Number.MAX_SAFE_INTEGER-1;note.durationTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectRemoved(before,(await projects.getBranch(id))!);expect(parts.selectedOriginals[0].startTick+parts.selectedOriginals[0].durationTicks).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("exposes detached linked removed musical rows remaining order and canonical revision costs", async () => {
      const id=await prepared(),value=await request(id),before=structuredClone(value),preview=common.humanVariantMidiNotePhraseRemovalPreview(value.expectedClip,value.noteIds),keep=value.expectedClip.noteOrder.filter(id=>!selectedNoteIds.includes(id));expect(preview).toEqual({clipId:selectedClipId,sourceNoteIds:selectedNoteIds,removedNoteIds:selectedNoteIds,removedNotes:selectedNoteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(value.expectedClip.notes[id])})),sourceStartTick:23,sourceEndTick:266,removedCount:2,remainingNoteOrder:keep,remainingNoteCount:1,canonicalTouchedNoteIds:[],canonicalTouchedNoteCount:0,canonicalClipRevisionIncrement:2});for(const row of preview.removedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());preview.sourceNoteIds.reverse();preview.removedNoteIds.reverse();preview.removedNotes[0].pitch=1;preview.remainingNoteOrder.push('not_an_original');expect(value).toEqual(before);
    });

    it("withholds a second stale request after committed removal instead of deleting any fallback", async () => {
      const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);await refuse(value,id);
    });
  });

  describe('offset duplication rules the per-edit file pinned', () => {
    type MidiNoteOffsetDuplicationRequest = Extract<common.HumanVariantRequest, { action: 'duplicate-midi-notes' }>;
    let offsetTicks:number;
    beforeEach(() => { offsetTicks = 12; });
    let applies: MockInstance<(...args:unknown[])=>Promise<unknown>>;
    beforeEach(() => { applies=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked'); });
    async function request(id:string):Promise<MidiNoteOffsetDuplicationRequest> {
      const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
      return {action:'duplicate-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteOffsetDuplication:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],offsetTicks};
    }
    function captureFunction(){const fn=(...args: DraftArgs) => captureMidiNoteGroupDraft('duplicate-midi-notes', ...args);expect(typeof fn).toBe('function');return fn;}
    function producerFunction(){const fn=(captured: MidiNoteGroupDraftCapture, project: AIMuseProject, variant: AIMuseProject['variants'][string] | undefined, ...values: unknown[]) => midiNoteGroupEditRequest('duplicate-midi-notes', captured, project, variant, values);expect(typeof fn).toBe('function');return (capture:MidiNoteGroupDraftCapture,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,ticks=offsetTicks)=>fn(capture,project,variant,ticks);}
    function duplicateTransaction(before:AIMuseProject,selection=selectedNoteIds,ticks=offsetTicks,id='expected_main_offset_duplication'):ProjectTransaction {
      const clip=before.clips[selectedClipId]as MidiClip;return{id,clientOperationId:id,projectId:before.id,actor:HUMAN_ACTOR,label:'Duplicate MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:[{kind:'midi.semantic',clipId:clip.id,noteIds:[...selection],action:'duplicate',offsetTicks:ticks,expectedRevision:clip.revision}]};
    }
    function copyIds(tx:ProjectTransaction,selection=selectedNoteIds){return selection.map(id=>'note_'+createHash('sha256').update(tx.id+':0:'+id).digest('hex').slice(0,24));}
    function canonicalOffsetDuplication(before:AIMuseProject,selection=selectedNoteIds,ticks=offsetTicks,tx=duplicateTransaction(before,selection,ticks)) {return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;}
    function expectEdited(before:AIMuseProject,after:AIMuseProject,ticks=offsetTicks,selection=selectedNoteIds) {
      const tx=applies.mock.calls.at(-1)![1]as ProjectTransaction,original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalOffsetDuplication(before,selection,ticks,tx),expected=canonical.clips[selectedClipId]as MidiClip,addedIds=copyIds(tx,selection);
      expect(tx.operations).toEqual([{kind:'midi.semantic',clipId:original.id,noteIds:[...selection],action:'duplicate',offsetTicks:ticks,expectedRevision:original.revision}]);
      expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+1);expect(clip.noteOrder).toEqual([...original.noteOrder,...addedIds]);expect(new Set(addedIds).size).toBe(selection.length);expect(Object.keys(clip.notes)).toHaveLength(Object.keys(original.notes).length+selection.length);
      for(const[id,note]of Object.entries(original.notes))expect(clip.notes[id]).toEqual(note);
      for(const id of addedIds){expect(Object.hasOwn(original.notes,id)).toBe(false);expect(clip.notes[id]).toMatchObject({revision:0,createdAt:tx.createdAt,updatedAt:tx.createdAt,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});}
      expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
      expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
      for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
      for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
      return {original,clip,notes:addedIds.map(id=>clip.notes[id]),selectedOriginals:selection.map(id=>original.notes[id]),canonical,addedIds};
    }
    function previewFor(value:MidiNoteOffsetDuplicationRequest){return common.humanVariantMidiNoteOffsetDuplicationPreview(value.expectedClip,value.noteIds,value.offsetTicks);}
    function expectPreviewOracle(value:MidiNoteOffsetDuplicationRequest){
      const before={...main(),clips:{...main().clips,[value.expectedClip.id]:value.expectedClip as MidiClip}},tx=duplicateTransaction(before,value.noteIds,value.offsetTicks),canonical=canonicalOffsetDuplication(before,value.noteIds,value.offsetTicks,tx),clip=canonical.clips[selectedClipId]as MidiClip,preview=previewFor(value),ids=copyIds(tx,value.noteIds);
      expect(preview.proposedNotes).toEqual(value.noteIds.map((sourceNoteId,index)=>({sourceNoteId,...musicalNoteValues(clip.notes[ids[index]])})));expect(preview.canonicalSourceNoteIds).toEqual(value.noteIds);expect(preview.canonicalTouchedNoteCount).toBe(0);expect(preview.canonicalNewNoteCount).toBe(value.noteIds.length);expect(preview.canonicalNewNoteRevision).toBe(0);expect(preview.canonicalClipRevisionIncrement).toBe(1);return preview;
    }

    it("duplicates notes through exact independent offset 12", async () => {
      offsetTicks=12;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(note=>note.startTick)).toEqual([185,35]);expect(preview.proposedNotes.map(note=>note.durationTicks)).toEqual([93,47]);expect(preview.offsetTicks).toBe(offsetTicks);expect(preview.duplicatedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("duplicates notes through exact independent offset -12", async () => {
      offsetTicks=-12;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(note=>note.startTick)).toEqual([161,11]);expect(preview.proposedNotes.map(note=>note.durationTicks)).toEqual([93,47]);expect(preview.offsetTicks).toBe(offsetTicks);expect(preview.duplicatedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("duplicates notes through exact independent offset 0", async () => {
      offsetTicks=0;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(note=>note.startTick)).toEqual([173,23]);expect(preview.proposedNotes.map(note=>note.durationTicks)).toEqual([93,47]);expect(preview.offsetTicks).toBe(offsetTicks);expect(preview.duplicatedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("duplicates notes through exact independent offset -23", async () => {
      offsetTicks=-23;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(note=>note.startTick)).toEqual([150,0]);expect(preview.proposedNotes.map(note=>note.durationTicks)).toEqual([93,47]);expect(preview.offsetTicks).toBe(offsetTicks);expect(preview.duplicatedCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("accepts one exact safe positive offset through every copied full end", async () => {
      offsetTicks=Number.MAX_SAFE_INTEGER-266;const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.proposedEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(preview.proposedNotes.map(note=>note.startTick)).toEqual([Number.MAX_SAFE_INTEGER-93,Number.MAX_SAFE_INTEGER-243]);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("accepts exact existing maximum full ends at an explicit zero offset", async () => {
      changeStoredMain(p=>{offsetTicks=0;const c=p.clips[selectedClipId]as MidiClip;for(const key of selectedNoteIds)c.notes[key].startTick=Number.MAX_SAFE_INTEGER-c.notes[key].durationTicks;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expect(expectPreviewOracle(q).proposedEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("retains selected maximum metadata and creates new HUMAN revision-zero copies", async () => {
      changeStoredMain(p=>{const c=p.clips[selectedClipId]as MidiClip;for(const key of selectedNoteIds)c.notes[key].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,sourceId,selectedClipId,selectedNoteIds),q=producerFunction()(capture,l.project,l.variant);expect(expectPreviewOracle(q).canonicalTouchedNoteCount).toBe(0);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const result=expectEdited(before,(await projects.getBranch(id))!);for(const key of selectedNoteIds)expect(result.clip.notes[key].revision).toBe(Number.MAX_SAFE_INTEGER);for(const note of result.notes)expect(note.revision).toBe(0);
    });

    it("consumes only the last one clip revision step for multiple new notes", async () => {
      changeStoredMain(p=>{(p.clips[selectedClipId]as MidiClip).revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expect(expectPreviewOracle(q).canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});expect(expectEdited(before,(await projects.getBranch(id))!).clip.revision).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("duplicates one explicit recorded note and retains every original record", async () => {
      selectedNoteIds=[selectedNoteIds[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expect(expectPreviewOracle(q).canonicalNewNoteCount).toBe(1);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("duplicates512 caller-reversed notes with one clip step and source maximum metadata", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,template=clip.notes[selectedNoteIds[0]];clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const note={...structuredClone(template),id:String(i),startTick:i*2,durationTicks:1,revision:Number.MAX_SAFE_INTEGER};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=[...clip.noteOrder].reverse();clip.revision=Number.MAX_SAFE_INTEGER-1;offsetTicks=0;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.canonicalSourceNoteIds).toEqual(selectedNoteIds);expect(preview.canonicalNewNoteCount).toBe(512);expect(preview.canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const result=expectEdited(before,(await projects.getBranch(id))!);expect(result.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(result.notes.map(note=>note.startTick)).toEqual(selectedNoteIds.map(key=>(before.clips[selectedClipId]as MidiClip).notes[key].startTick));
    });

    it("appends new identities in caller order independently of numeric and saved source order", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,a=structuredClone(clip.notes[selectedNoteIds[0]]),b=structuredClone(clip.notes[selectedNoteIds[1]]);clip.notes={'10':{...a,id:'10'},keep:{...b,id:'keep',startTick:901},'2':{...b,id:'2'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['2','10'];});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expect(expectPreviewOracle(q).canonicalSourceNoteIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const result=expectEdited(before,(await projects.getBranch(id))!);expect(result.notes.map(note=>note.startTick)).toEqual([35,185]);expect(result.clip.noteOrder.slice(0,3)).toEqual(['10','keep','2']);
    });

    it("preserves metadata-shaped recorded IDs and new caller append order", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,a=structuredClone(clip.notes[selectedNoteIds[0]]),b=structuredClone(clip.notes[selectedNoteIds[1]]);clip.notes={revision:{...a,id:'revision'},keep:{...b,id:'keep',startTick:901},updatedAt:{...b,id:'updatedAt'}};clip.noteOrder=['revision','keep','updatedAt'];selectedNoteIds=['updatedAt','revision'];});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
    });

    it("keeps notes outside the audible clip or loop while retaining arrangement length", async () => {
      changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=96;clip.durationTicks=128;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.proposedEndTick).toBe(278);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const result=expectEdited(before,(await projects.getBranch(id))!);expect(result.clip.durationTicks).toBe(128);expect(result.clip.loopLengthTicks).toBe(96);
    });

    it("detaches eight-field proposed copies full originals and cost records", async () => {
      const id=await prepared(),q=await request(id),before=structuredClone(q),a=previewFor(q),b=previewFor(q);a.proposedNotes[0].startTick=0;a.proposedNotes[0].velocity=0;a.sourceNoteIds.reverse();a.canonicalSourceNoteIds.reverse();expect(q).toEqual(before);expect(previewFor(q)).toEqual(b);for(const row of b.proposedNotes)expect(Object.keys(row).sort()).toEqual(['sourceNoteId','startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort());
    });

    it("refuses a Core-derived new identity collision before snapshot graph history or overwrite", async () => {
      const fixed='tx_collision_offset645';changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,source=clip.notes[selectedNoteIds[0]],collision='note_'+createHash('sha256').update(fixed+':0:'+source.id).digest('hex').slice(0,24);clip.notes[collision]={...structuredClone(source),id:collision,startTick:901};clip.noteOrder.push(collision);});const id=await prepared(),q=await request(id);vi.spyOn(core,'createId').mockImplementationOnce(()=>fixed);await refuse(q,id);expect(applies).not.toHaveBeenCalled();
    });
  });
});
