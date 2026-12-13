// Table-driven variant MIDI event edits: move, remove, transform and duplicate one to 512 recorded controller or
// pitch-bend events of one kind in one captured MIDI clip.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants. The shared steps live in
// ProjectService.editHumanVariantMidiEventGroup, matched against all four copies, so the checks, their order, the
// messages, transaction labels and operations stay exactly as they were. Removal and duplication always change their
// clip, so they have no unchanged step. Duplication alone checks its destination with eligibility, runs its preview
// unguarded, and adds fresh HUMAN copies, refusing a copy identity that is already recorded.
import type { AIMuseProject, ProjectOperation } from '@aimuse/core';
import { buildHumanVariantMidiEventGroupMoveContext, buildHumanVariantMidiEventPhraseDuplicationContext, buildHumanVariantMidiEventPhraseRemovalContext, buildHumanVariantMidiEventPhraseTransformContext, humanVariantMidiEventGroupMovePreview, humanVariantMidiEventPhraseDuplicationPreview, humanVariantMidiEventPhraseRemovalPreview, humanVariantMidiEventPhraseTransformPreview, isHumanVariantMidiEventGroupMoveEligible, isHumanVariantMidiEventPhraseDuplicationDestinationValid, isHumanVariantMidiEventPhraseDuplicationEligible, isHumanVariantMidiEventPhraseRemovalEligible, isHumanVariantMidiEventPhraseTransformEligible } from '../common/human-variants';
import type { HumanVariantRequest } from '../common/human-variants';

export const MIDI_EVENT_GROUP_EDIT_ACTIONS = [
  'move-midi-events',
  'delete-midi-events',
  'transform-midi-event-phrase',
  'duplicate-midi-event-phrase',
] as const;
export type MidiEventGroupEditAction = (typeof MIDI_EVENT_GROUP_EDIT_ACTIONS)[number];
export type MidiEventGroupEditRequest = Extract<HumanVariantRequest, { action: MidiEventGroupEditAction }>;
/** A fresh HUMAN event record's identity and metadata, which the shared steps allocate for each copy. */
export interface MidiEventCopyBase { id: string; revision: number; createdAt: string; updatedAt: string; createdBy: string; updatedBy: string }

// Each edit has its own captured context, clip original and preview types; the shared steps read only what they have
// in common (the context's tracks and clips, the clip's kind, records and revision, and the preview's changed count).
interface Spec<R> {
  /** Prefix of the transaction's client operation id. */
  operationId: string;
  /** The transaction label is this prefix followed by the variant name. */
  label: string;
  /** Thrown when the comparison frame no longer matches the project or variant. */
  stale: string;
  /** Thrown when the complete captured originals changed in the branch. */
  changed: string;
  /** Thrown when the captured track, clip, event kind, selection or destination cannot be edited. */
  slot: string;
  /** Thrown when the preview refuses the authored settings; an edit without one runs its preview unguarded. */
  invalid?: string;
  /** Thrown when the authored settings change no selected event; edits that always change their clip have none. */
  unchanged?: string;
  /** Thrown when a fresh copy identity is already recorded; only an edit that adds copies has one. */
  copies?: string;
  /** Builds the edit's complete context from the branch. */
  build(project: AIMuseProject): any;
  /** The complete context the request captured. */
  expected(request: R): unknown;
  /** Whether the captured track, clip, event kind and selection may be edited. */
  eligible(context: any, track: any, clip: any, eventKind: any, eventIds: string[]): boolean;
  /** Whether the authored destination suits the selection, checked with eligibility. */
  destination?(clip: any, request: R): boolean;
  /** The edit's preview of the selected events under the authored settings. */
  preview(clip: any, request: R): any;
  /** The transaction's operations, from the clip, the request, its preview and, for copies, fresh record identities. */
  operations(clip: any, request: R, preview: any, base: (prefix: string) => MidiEventCopyBase): ProjectOperation[];
}
export type MidiEventGroupEdit = Spec<MidiEventGroupEditRequest>;
const edit = <A extends MidiEventGroupEditAction>(_action: A, spec: Spec<Extract<HumanVariantRequest, { action: A }>>) => spec as unknown as MidiEventGroupEdit;

export const MIDI_EVENT_GROUP_EDITS: { readonly [A in MidiEventGroupEditAction]: MidiEventGroupEdit } = {
  'move-midi-events': edit('move-midi-events', {
    operationId: 'human-variant-midi-event-group-move', label: 'Move variant MIDI events: ',
    stale: 'Variant comparison changed. Compare again before moving recorded MIDI events.',
    changed: 'Variant complete MIDI event group move originals changed. Compare again before editing.',
    slot: 'Choose one complete compatible MIDI clip, explicit event kind and one to512 unique recorded event IDs.',
    invalid: 'Choose complete recorded source events with safe original timing, values, order and complete changed revision budget.',
    unchanged: 'Author a group move that changes selected MIDI events before saving.',
    build: buildHumanVariantMidiEventGroupMoveContext,
    expected: request => request.expectedMidiEventGroupMove,
    eligible: isHumanVariantMidiEventGroupMoveEligible,
    preview: (clip, request) => humanVariantMidiEventGroupMovePreview(clip, request.eventKind, request.eventIds, request.deltaTicks, request.deltaValue),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiEventGroupMovePreview>) => preview.canonicalUpdates.map((row, index) => ({ kind: request.eventKind === 'control' ? 'midi.control.update' : 'midi.pitch-bend.update', clipId: clip.id, eventId: row.sourceEventId, changes: row.changes, expectedRevision: clip.revision + index })),
  }),
  'delete-midi-events': edit('delete-midi-events', {
    operationId: 'human-variant-midi-event-phrase-removal', label: 'Remove variant MIDI events: ',
    stale: 'Variant comparison changed. Compare again before removing recorded MIDI events.',
    changed: 'Variant complete MIDI event phrase removal originals changed. Compare again before removing.',
    slot: 'Choose one complete compatible MIDI clip and one to512 unique recorded events with safe clip revision steps.',
    invalid: 'Choose complete recorded source events with safe original timing, order and clip revision steps.',
    build: buildHumanVariantMidiEventPhraseRemovalContext,
    expected: request => request.expectedMidiEventPhraseRemoval,
    eligible: isHumanVariantMidiEventPhraseRemovalEligible,
    preview: (clip, request) => humanVariantMidiEventPhraseRemovalPreview(clip, request.eventKind, request.eventIds),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiEventPhraseRemovalPreview>) => preview.canonicalRemovedEventIds.map((eventId, index) => ({ kind: request.eventKind === 'control' ? 'midi.control.delete' : 'midi.pitch-bend.delete', clipId: clip.id, eventId, expectedRevision: clip.revision + index })),
  }),
  'transform-midi-event-phrase': edit('transform-midi-event-phrase', {
    operationId: 'human-variant-midi-event-phrase-transform', label: 'Transform variant MIDI event phrase: ',
    stale: 'Variant comparison changed. Compare again before transforming recorded MIDI events.',
    changed: 'Variant complete MIDI event transform source originals changed. Compare again before transforming.',
    slot: 'Choose one complete compatible MIDI clip, an explicit event kind and one to 512 unique recorded events.',
    invalid: 'Author valid exact timing and value settings within the recorded event kind and revision bounds.',
    unchanged: 'These settings leave the selected events unchanged. Choose a transformation before saving.',
    build: buildHumanVariantMidiEventPhraseTransformContext,
    expected: request => request.expectedMidiEventPhraseTransform,
    eligible: isHumanVariantMidiEventPhraseTransformEligible,
    preview: (clip, request) => humanVariantMidiEventPhraseTransformPreview(clip, request.eventKind, request.eventIds, { startTick: request.startTick, timeScale: request.timeScale, valueScale: request.valueScale, valueCenter: request.valueCenter }),
    operations: (clip, request, preview: ReturnType<typeof humanVariantMidiEventPhraseTransformPreview>) => {
      const changed = new Set(preview.changedEventIds);
      return preview.proposedEvents.filter(event => changed.has(event.sourceEventId)).map((event, index) => ({
        kind: request.eventKind === 'control' ? 'midi.control.update' : 'midi.pitch-bend.update', clipId: clip.id, eventId: event.sourceEventId, changes: { tick: event.tick, value: event.value }, expectedRevision: clip.revision + index,
      }));
    },
  }),
  'duplicate-midi-event-phrase': edit('duplicate-midi-event-phrase', {
    operationId: 'human-variant-midi-event-phrase-duplication', label: 'Duplicate variant MIDI event phrase: ',
    stale: 'Variant comparison changed. Compare again before duplicating recorded MIDI events.',
    changed: 'Variant complete MIDI event phrase source originals changed. Compare again before duplicating.',
    slot: 'Choose one complete compatible MIDI clip, an explicit controller or bend kind, one to 512 unique recorded events and a safe whole destination tick.',
    copies: 'Could not allocate a fresh MIDI event identity. Compare again before duplicating.',
    build: buildHumanVariantMidiEventPhraseDuplicationContext,
    expected: request => request.expectedMidiEventPhraseDuplication,
    eligible: isHumanVariantMidiEventPhraseDuplicationEligible,
    destination: (clip, request) => isHumanVariantMidiEventPhraseDuplicationDestinationValid(clip, request.eventKind, request.eventIds, request.destinationTick),
    preview: (clip, request) => humanVariantMidiEventPhraseDuplicationPreview(clip, request.eventKind, request.eventIds, request.destinationTick),
    operations: (clip, _request, preview: ReturnType<typeof humanVariantMidiEventPhraseDuplicationPreview>, base) => preview.eventKind === 'control'
      ? preview.proposedEvents.map((values, index) => ({ kind: 'midi.control.add', clipId: clip.id, event: { ...values, ...base('control') }, expectedRevision: clip.revision + index }))
      : preview.proposedEvents.map((values, index) => ({ kind: 'midi.pitch-bend.add', clipId: clip.id, event: { ...values, ...base('bend') }, expectedRevision: clip.revision + index })),
  }),
};
const MIDI_EVENT_GROUP_EDIT_ACTION_SET: ReadonlySet<string> = new Set(MIDI_EVENT_GROUP_EDIT_ACTIONS);
export function isMidiEventGroupEditAction(action: string): action is MidiEventGroupEditAction {
  return MIDI_EVENT_GROUP_EDIT_ACTION_SET.has(action);
}
