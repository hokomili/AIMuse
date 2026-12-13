// Table-driven variant MIDI note group edits: transpose, quantize, humanize, arpeggiate, legato, move, resize, shift
// velocities, remove and duplicate by offset one to 512 recorded notes in one captured MIDI clip.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants that differed only in these values.
// The shared steps live in ProjectService.editHumanVariantMidiNoteGroup, generated from the transposition copy, so the
// checks, their order, the messages, transaction labels and operations stay exactly as they were. Removal and offset
// duplication always change their notes, so they have no unchanged step, and offset duplication checks the copy
// identities its transaction will generate. The group property, phrase duplication and groove edits differ in more
// than data and stay hand-written.
import { createHash } from 'node:crypto';
import type { AIMuseProject, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { buildHumanVariantMidiNoteArpeggiationContext, buildHumanVariantMidiNoteOffsetDuplicationContext, buildHumanVariantMidiNotePhraseRemovalContext, humanVariantMidiNoteOffsetDuplicationPreview, humanVariantMidiNotePhraseRemovalPreview, isHumanVariantMidiNoteOffsetDuplicationEligible, isHumanVariantMidiNotePhraseRemovalEligible, buildHumanVariantMidiNoteHumanizationContext, buildHumanVariantMidiNoteLegatoContext, buildHumanVariantMidiNoteMoveContext, buildHumanVariantMidiNoteQuantizationContext, buildHumanVariantMidiNoteResizeContext, buildHumanVariantMidiNoteTranspositionContext, buildHumanVariantMidiNoteVelocityShiftContext, humanVariantMidiNoteArpeggiationPreview, humanVariantMidiNoteHumanizationPreview, humanVariantMidiNoteLegatoPreview, humanVariantMidiNoteMovePreview, humanVariantMidiNoteQuantizationPreview, humanVariantMidiNoteResizePreview, humanVariantMidiNoteTranspositionPreview, humanVariantMidiNoteVelocityShiftPreview, isHumanVariantMidiNoteArpeggiationEligible, isHumanVariantMidiNoteHumanizationEligible, isHumanVariantMidiNoteLegatoEligible, isHumanVariantMidiNoteMoveEligible, isHumanVariantMidiNoteQuantizationEligible, isHumanVariantMidiNoteResizeEligible, isHumanVariantMidiNoteTranspositionEligible, isHumanVariantMidiNoteVelocityShiftEligible } from '../common/human-variants';
import type { HumanVariantRequest } from '../common/human-variants';

export const MIDI_NOTE_GROUP_EDIT_ACTIONS = [
  'transpose-midi-notes',
  'quantize-midi-notes',
  'humanize-midi-notes',
  'arpeggiate-midi-notes',
  'legato-midi-notes',
  'move-midi-notes',
  'resize-midi-notes',
  'shift-midi-note-velocities',
  'delete-midi-notes',
  'duplicate-midi-notes',
] as const;
export type MidiNoteGroupEditAction = (typeof MIDI_NOTE_GROUP_EDIT_ACTIONS)[number];
export type MidiNoteGroupEditRequest = Extract<HumanVariantRequest, { action: MidiNoteGroupEditAction }>;

// Each edit has its own captured context, clip original and preview types; the shared steps read only what they have
// in common (the context's tracks and clips, the clip's kind, id and revision, and the preview's changed count).
interface Spec<R> {
  /** Prefix of the transaction's client operation id. */
  operationId: string;
  /** The transaction label is this prefix followed by the variant name. */
  label: string;
  /** Thrown when the comparison frame no longer matches the project or variant. */
  stale: string;
  /** Thrown when the complete captured originals changed in the branch. */
  changed: string;
  /** Thrown when the captured track, clip or note selection cannot be edited. */
  slot: string;
  /** Thrown when the preview refuses the authored settings. */
  invalid: string;
  /** Thrown when the authored settings change no selected note; edits that always change their notes have none. */
  unchanged?: string;
  /** Builds the edit's complete context from the branch. */
  build(project: AIMuseProject): any;
  /** The complete context the request captured. */
  expected(request: R): unknown;
  /** Whether the captured track, clip and note selection may be edited. */
  eligible(context: any, track: any, clip: any, noteIds: string[]): boolean;
  /** The edit's preview of the selected notes under the authored settings; it throws for settings it refuses. */
  preview(clip: any, request: R): any;
  /** The transaction's operations, from the clip, the request and its preview. */
  operations(clip: any, request: R, preview: any): ProjectOperation[];
  /** For an edit whose transaction generates note identities: whether they conflict with each other or the clip. */
  identities?: { conflict: string; conflicts(edit: ProjectTransaction, clip: any, request: R): boolean };
}
export type MidiNoteGroupEdit = Spec<MidiNoteGroupEditRequest>;
const edit = <A extends MidiNoteGroupEditAction>(_action: A, spec: Spec<Extract<HumanVariantRequest, { action: A }>>) => spec as unknown as MidiNoteGroupEdit;

export const MIDI_NOTE_GROUP_EDITS: { readonly [A in MidiNoteGroupEditAction]: MidiNoteGroupEdit } = {
  'transpose-midi-notes': edit('transpose-midi-notes', {
    operationId: 'human-variant-midi-note-transposition', label: 'Transpose variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before transposing recorded MIDI notes.',
    changed: 'Variant complete MIDI note transposition originals changed. Compare again before transposing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author whole semitones from minus127 to127 with valid full note originals.',
    unchanged: 'These semitones leave selected note pitches unchanged. Choose transposition before saving.',
    build: buildHumanVariantMidiNoteTranspositionContext,
    expected: request => request.expectedMidiNoteTransposition,
    eligible: isHumanVariantMidiNoteTranspositionEligible,
    preview: (clip, request) => humanVariantMidiNoteTranspositionPreview(clip, request.noteIds, request.semitones),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'transpose', semitones: request.semitones, expectedRevision: clip.revision }],
  }),
  'quantize-midi-notes': edit('quantize-midi-notes', {
    operationId: 'human-variant-midi-note-quantization', label: 'Quantize variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before quantizing recorded MIDI notes.',
    changed: 'Variant complete MIDI note quantization originals changed. Compare again before quantizing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe positive whole grid and finite strength from zero to one with safe resulting note timing.',
    unchanged: 'These settings leave selected note starts unchanged. Choose quantization before saving.',
    build: buildHumanVariantMidiNoteQuantizationContext,
    expected: request => request.expectedMidiNoteQuantization,
    eligible: isHumanVariantMidiNoteQuantizationEligible,
    preview: (clip, request) => humanVariantMidiNoteQuantizationPreview(clip, request.noteIds, { gridTicks: request.gridTicks, strength: request.strength }),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'quantize', gridTicks: request.gridTicks, strength: request.strength, expectedRevision: clip.revision }],
  }),
  'humanize-midi-notes': edit('humanize-midi-notes', {
    operationId: 'human-variant-midi-note-humanization', label: 'Humanize variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before humanizing recorded MIDI notes.',
    changed: 'Variant complete MIDI note humanization originals changed. Compare again before humanizing.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe integer seed, nonnegative safe timing ticks and velocity amount from zero to one with safe full note timing.',
    unchanged: 'These settings leave selected note starts and velocities unchanged. Choose humanization before saving.',
    build: buildHumanVariantMidiNoteHumanizationContext,
    expected: request => request.expectedMidiNoteHumanization,
    eligible: isHumanVariantMidiNoteHumanizationEligible,
    preview: (clip, request) => humanVariantMidiNoteHumanizationPreview(clip, request.noteIds, { seed: request.seed, timingTicks: request.timingTicks, velocityAmount: request.velocityAmount }),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'humanize', seed: request.seed, timingTicks: request.timingTicks, velocityAmount: request.velocityAmount, expectedRevision: clip.revision }],
  }),
  'arpeggiate-midi-notes': edit('arpeggiate-midi-notes', {
    operationId: 'human-variant-midi-note-arpeggiation', label: 'Arpeggiate variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before arpeggiating recorded MIDI notes.',
    changed: 'Variant complete MIDI note arpeggiation originals changed. Compare again before arpeggiating.',
    slot: 'Choose one complete compatible MIDI clip and one to 512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a positive safe whole step in ticks with valid source and proposed full note ends.',
    unchanged: 'This step leaves selected note timing unchanged. Choose a step that changes musical timing before saving.',
    build: buildHumanVariantMidiNoteArpeggiationContext,
    expected: request => request.expectedMidiNoteArpeggiation,
    eligible: isHumanVariantMidiNoteArpeggiationEligible,
    preview: (clip, request) => humanVariantMidiNoteArpeggiationPreview(clip, request.noteIds, request.stepTicks),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'arpeggiate', stepTicks: request.stepTicks, expectedRevision: clip.revision }],
  }),
  'legato-midi-notes': edit('legato-midi-notes', {
    operationId: 'human-variant-midi-note-legato', label: 'Legato variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before applying legato to recorded MIDI notes.',
    changed: 'Variant complete MIDI note legato originals changed. Compare again before applying legato to.',
    slot: 'Choose one complete compatible MIDI clip and two to512 unique recorded notes with safe canonical revisions.',
    invalid: 'Author a safe whole gap in ticks with safe proposed full note ends.',
    unchanged: 'This gap leaves selected note lengths unchanged. Choose legato before saving.',
    build: buildHumanVariantMidiNoteLegatoContext,
    expected: request => request.expectedMidiNoteLegato,
    eligible: isHumanVariantMidiNoteLegatoEligible,
    preview: (clip, request) => humanVariantMidiNoteLegatoPreview(clip, request.noteIds, request.gapTicks),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'legato', gapTicks: request.gapTicks, expectedRevision: clip.revision }],
  }),
  'move-midi-notes': edit('move-midi-notes', {
    operationId: 'human-variant-midi-note-move', label: 'Move variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI notes.',
    changed: 'Variant complete MIDI note group move originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a group move that changes selected MIDI notes before saving.',
    build: buildHumanVariantMidiNoteMoveContext,
    expected: request => request.expectedMidiNoteMove,
    eligible: isHumanVariantMidiNoteMoveEligible,
    preview: (clip, request) => humanVariantMidiNoteMovePreview(clip, request.noteIds, request.deltaTicks, request.deltaPitch),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiNoteMovePreview>) => preview.canonicalUpdates.map((row, index) => ({ kind: 'midi.note.update', clipId: clip.id, noteId: row.sourceNoteId, changes: row.changes, expectedRevision: clip.revision + index })),
  }),
  'resize-midi-notes': edit('resize-midi-notes', {
    operationId: 'human-variant-midi-note-resize', label: 'Resize variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI note lengths.',
    changed: 'Variant complete MIDI note group resize originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a group resize that changes selected MIDI notes before saving.',
    build: buildHumanVariantMidiNoteResizeContext,
    expected: request => request.expectedMidiNoteResize,
    eligible: isHumanVariantMidiNoteResizeEligible,
    preview: (clip, request) => humanVariantMidiNoteResizePreview(clip, request.noteIds, request.deltaTicks),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiNoteResizePreview>) => preview.canonicalUpdates.map((row, index) => ({ kind: 'midi.note.update', clipId: clip.id, noteId: row.sourceNoteId, changes: row.changes, expectedRevision: clip.revision + index })),
  }),
  'shift-midi-note-velocities': edit('shift-midi-note-velocities', {
    operationId: 'human-variant-midi-note-velocity-shift', label: 'Shift variant MIDI note velocities: ',
    stale: 'Variant comparison changed. Compare again before editing recorded MIDI note velocities.',
    changed: 'Variant complete MIDI note velocity shift originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    unchanged: 'Author a velocity shift that changes selected MIDI notes before saving.',
    build: buildHumanVariantMidiNoteVelocityShiftContext,
    expected: request => request.expectedMidiNoteVelocityShift,
    eligible: isHumanVariantMidiNoteVelocityShiftEligible,
    preview: (clip, request) => humanVariantMidiNoteVelocityShiftPreview(clip, request.noteIds, request.velocityDelta),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiNoteVelocityShiftPreview>) => preview.canonicalUpdates.map((row, index) => ({ kind: 'midi.note.update', clipId: clip.id, noteId: row.sourceNoteId, changes: row.changes, expectedRevision: clip.revision + index })),
  }),
  'delete-midi-notes': edit('delete-midi-notes', {
    operationId: 'human-variant-midi-note-phrase-removal', label: 'Remove variant MIDI notes: ',
    stale: 'Variant comparison changed. Compare again before removing recorded MIDI notes.',
    changed: 'Variant complete MIDI note phrase removal originals changed. Compare again before removing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe clip revision steps.',
    invalid: 'Choose complete recorded source notes with safe original timing, order and clip revision steps.',
    build: buildHumanVariantMidiNotePhraseRemovalContext,
    expected: request => request.expectedMidiNotePhraseRemoval,
    eligible: isHumanVariantMidiNotePhraseRemovalEligible,
    preview: (clip, request) => humanVariantMidiNotePhraseRemovalPreview(clip, request.noteIds),
    operations: (clip, request) => request.noteIds.map((noteId, index) => ({ kind: 'midi.note.delete', clipId: clip.id, noteId, expectedRevision: clip.revision + index })),
  }),
  'duplicate-midi-notes': edit('duplicate-midi-notes', {
    operationId: 'human-variant-midi-note-offset-duplication', label: 'Duplicate variant MIDI notes by offset: ',
    stale: 'Variant comparison changed. Compare again before duplicating recorded MIDI notes by offset.',
    changed: 'Variant complete MIDI note offset duplication originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded notes with safe originals and one exact clip revision step.',
    invalid: 'Author a signed safe whole tick offset with exact nonnegative copied starts and full ends.',
    build: buildHumanVariantMidiNoteOffsetDuplicationContext,
    expected: request => request.expectedMidiNoteOffsetDuplication,
    eligible: isHumanVariantMidiNoteOffsetDuplicationEligible,
    preview: (clip, request) => humanVariantMidiNoteOffsetDuplicationPreview(clip, request.noteIds, request.offsetTicks),
    operations: (clip, request) => [{ kind: 'midi.semantic', clipId: clip.id, noteIds: [...request.noteIds], action: 'duplicate', offsetTicks: request.offsetTicks, expectedRevision: clip.revision }],
    identities: {
      conflict: 'A generated copy identity conflicts with recorded content. Compare again before duplicating.',
      conflicts: (edit, clip, request) => { const newIds = request.noteIds.map(id => 'note_' + createHash('sha256').update(`${edit.id}:0:${id}`).digest('hex').slice(0, 24)); return new Set(newIds).size !== newIds.length || newIds.some(id => Object.hasOwn(clip.notes, id)); },
    },
  }),
};
const MIDI_NOTE_GROUP_EDIT_ACTION_SET: ReadonlySet<string> = new Set(MIDI_NOTE_GROUP_EDIT_ACTIONS);
export function isMidiNoteGroupEditAction(action: string): action is MidiNoteGroupEditAction {
  return MIDI_NOTE_GROUP_EDIT_ACTION_SET.has(action);
}
