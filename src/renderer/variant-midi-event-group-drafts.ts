// Draft model for the MIDI event edits: move, remove, transform and duplicate one to 512 recorded controller or
// pitch-bend events of one kind in one captured MIDI clip.
//
// Each row of MIDI_EVENT_GROUP_DRAFTS was a copied context, capture and request trio in variant-dialog-model.ts. The
// shared functions below were matched against all four copies, so the checks, their order and their messages are
// unchanged. Transform and duplication order the selected events themselves, so their captures hold the events, and
// the IDs, in that order; move and removal keep the caller's. Move parses its authored values before checking the
// captured originals and transform after; duplication checks its destination with the originals and has no preview;
// removal has no authored values and runs its preview only to refuse what it cannot apply.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import { HumanVariantMidiEventGroupMoveContextSchema, HumanVariantMidiEventGroupMoveDeltaTicksSchema, HumanVariantMidiEventGroupMoveDeltaValueSchema, HumanVariantMidiEventGroupMoveEventIdsSchema, HumanVariantMidiEventGroupMoveKindSchema, HumanVariantMidiEventGroupMoveOriginalSchema, humanVariantMidiEventGroupMovePreview, HumanVariantMidiEventPhraseDuplicationContextSchema, HumanVariantMidiEventPhraseDuplicationEventIdsSchema, humanVariantMidiEventPhraseDuplicationEvents, HumanVariantMidiEventPhraseDuplicationKindSchema, HumanVariantMidiEventPhraseDuplicationOriginalSchema, HumanVariantMidiEventPhraseRemovalContextSchema, HumanVariantMidiEventPhraseRemovalEventIdsSchema, HumanVariantMidiEventPhraseRemovalKindSchema, HumanVariantMidiEventPhraseRemovalOriginalSchema, humanVariantMidiEventPhraseRemovalPreview, HumanVariantMidiEventPhraseTransformContextSchema, HumanVariantMidiEventPhraseTransformEventIdsSchema, humanVariantMidiEventPhraseTransformEvents, HumanVariantMidiEventPhraseTransformKindSchema, HumanVariantMidiEventPhraseTransformOriginalSchema, humanVariantMidiEventPhraseTransformPreview, HumanVariantMidiEventPhraseTransformSettingsSchema, HumanVariantRequestSchema, HumanVariantSendEndpointSchema, isHumanVariantMidiEventGroupMoveEligible, isHumanVariantMidiEventPhraseDuplicationDestinationValid, isHumanVariantMidiEventPhraseDuplicationEligible, isHumanVariantMidiEventPhraseRemovalEligible, isHumanVariantMidiEventPhraseTransformEligible } from '../common/human-variants';
import { VariantComparisonCaptureSchema } from '../common/variant-comparison';
import { currentVariantReview, validVariantName } from './variant-review';
import type { HumanVariantMidiEventGroupMoveContext, HumanVariantMidiEventGroupMoveKind, HumanVariantMidiEventGroupMoveOriginal, HumanVariantRequest, HumanVariantSendEndpoint } from '../common/human-variants';
import type { VariantReview } from './variant-review';

/** Every one of these edits captures the same complete context, clip original and event kind: their schemas are one. */
export type MidiEventGroupContext = HumanVariantMidiEventGroupMoveContext;
export type MidiEventGroupClip = HumanVariantMidiEventGroupMoveOriginal;
export type MidiEventGroupKind = HumanVariantMidiEventGroupMoveKind;
/** A recorded controller or pitch-bend event. */
export type MidiEventGroupRecord = MidiEventGroupClip['controls'][string] | MidiEventGroupClip['pitchBends'][string];
interface Spec {
  /** The comparison key holding the edit's complete context, and the request key carrying it. */
  contextKey: string; expectedKey: string;
  contextSchema: typeof HumanVariantMidiEventGroupMoveContextSchema; originalSchema: typeof HumanVariantMidiEventGroupMoveOriginalSchema; kindSchema: typeof HumanVariantMidiEventGroupMoveKindSchema; eventIdsSchema: z.ZodType<string[]>;
  /** Whether the captured track, clip, event kind and selection may be edited. */
  eligible(context: MidiEventGroupContext, track: HumanVariantSendEndpoint, clip: MidiEventGroupClip, kind: MidiEventGroupKind, eventIds: string[]): boolean;
  /** Thrown when the review no longer observes this active variant, and when its comparison lacks the complete context. */
  contextStale: string; contextIncomplete: string;
  /** Thrown for track and clip IDs that are not strings, and for a selection that cannot be edited. */
  ids: string; captureSlot: string;
  /** For an edit that orders the selected events itself: that order, which its capture and producer hold to. */
  events?(clip: MidiEventGroupClip, kind: MidiEventGroupKind, eventIds: string[]): MidiEventGroupRecord[];
  /** Request values that validate only the strict capture shape, given the ordered events where the edit has them. */
  placeholder(events: MidiEventGroupRecord[]): Record<string, unknown>;
  /** Parses the authored values, given as the old producer's trailing arguments; it throws the schema's own error. */
  parse(values: any[]): any;
  /** Set for an edit that parses its values after checking the captured originals rather than before. */
  parseLate?: true;
  /** Whether the authored destination suits the selection, checked with the captured originals. */
  destination?(clip: MidiEventGroupClip, kind: MidiEventGroupKind, eventIds: string[], parsed: any): boolean;
  /** The edit's preview under the parsed values; it throws for what it cannot apply. An edit without one has none. */
  preview?(clip: MidiEventGroupClip, kind: MidiEventGroupKind, eventIds: string[], parsed: any): unknown;
  /** The request's value fields for the parsed values. */
  fields(parsed: any): Record<string, unknown>;
  /** Thrown when the captured originals no longer match the comparison, and when the values change no selected event;
   * an edit without the second always changes its clip. */
  modelStale: string; modelUnchanged?: string;
}
const spec = (value: Spec) => value;
/** A parsed request of one of these edits, read by key. */
type Packet = { eventKind: MidiEventGroupKind; eventIds: string[]; [key: string]: any };

export const MIDI_EVENT_GROUP_DRAFTS = {
  'move-midi-events': spec({ contextKey: 'variantMidiEventGroupMoveContext', expectedKey: 'expectedMidiEventGroupMove',
    contextSchema: HumanVariantMidiEventGroupMoveContextSchema, originalSchema: HumanVariantMidiEventGroupMoveOriginalSchema, kindSchema: HumanVariantMidiEventGroupMoveKindSchema, eventIdsSchema: HumanVariantMidiEventGroupMoveEventIdsSchema, eligible: isHumanVariantMidiEventGroupMoveEligible,
    contextStale: 'Compare this active variant again before choosing MIDI events to move.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip, an explicit event kind and one to512 unique recorded event IDs with safe originals and clip revision steps.',
    placeholder: () => ({ deltaTicks: 0, deltaValue: 0 }),
    parse: ([deltaTicks, deltaValue]) => ({ ticks: HumanVariantMidiEventGroupMoveDeltaTicksSchema.parse(deltaTicks), value: HumanVariantMidiEventGroupMoveDeltaValueSchema.parse(deltaValue) }),
    preview: (clip, kind, eventIds, parsed) => humanVariantMidiEventGroupMovePreview(clip, kind, eventIds, parsed.ticks, parsed.value),
    fields: parsed => ({ deltaTicks: parsed.ticks, deltaValue: parsed.value }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals before moving.',
    modelUnchanged: 'Author a MIDI event group move that changes selected musical positions before saving.' }),
  'delete-midi-events': spec({ contextKey: 'variantMidiEventPhraseRemovalContext', expectedKey: 'expectedMidiEventPhraseRemoval',
    contextSchema: HumanVariantMidiEventPhraseRemovalContextSchema, originalSchema: HumanVariantMidiEventPhraseRemovalOriginalSchema, kindSchema: HumanVariantMidiEventPhraseRemovalKindSchema, eventIdsSchema: HumanVariantMidiEventPhraseRemovalEventIdsSchema, eligible: isHumanVariantMidiEventPhraseRemovalEligible,
    contextStale: 'Compare this active variant again before choosing MIDI events to remove.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip, an explicit event kind and one to512 unique recorded event IDs with safe originals and clip revision steps.',
    placeholder: () => ({}),
    parse: () => undefined,
    preview: (clip, kind, eventIds) => humanVariantMidiEventPhraseRemovalPreview(clip, kind, eventIds),
    fields: () => ({}),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals before removing.' }),
  'transform-midi-event-phrase': spec({ contextKey: 'variantMidiEventPhraseTransformContext', expectedKey: 'expectedMidiEventPhraseTransform',
    contextSchema: HumanVariantMidiEventPhraseTransformContextSchema, originalSchema: HumanVariantMidiEventPhraseTransformOriginalSchema, kindSchema: HumanVariantMidiEventPhraseTransformKindSchema, eventIdsSchema: HumanVariantMidiEventPhraseTransformEventIdsSchema, eligible: isHumanVariantMidiEventPhraseTransformEligible,
    contextStale: 'Compare this active variant again before choosing a MIDI event phrase.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip, controller or bend kind and one to 512 unique recorded events with safe ordered originals and memberships.',
    events: humanVariantMidiEventPhraseTransformEvents,
    placeholder: events => ({ startTick: Math.min(...events.map(event => event.tick)), timeScale: 1, valueScale: 1, valueCenter: 0 }),
    parse: ([settings]) => HumanVariantMidiEventPhraseTransformSettingsSchema.parse(settings),
    parseLate: true,
    preview: (clip, kind, eventIds, parsed) => humanVariantMidiEventPhraseTransformPreview(clip, kind, eventIds, parsed),
    fields: parsed => ({ ...parsed }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals, then author valid timing and value settings.',
    modelUnchanged: 'These settings leave the selected events unchanged.' }),
  'duplicate-midi-event-phrase': spec({ contextKey: 'variantMidiEventPhraseDuplicationContext', expectedKey: 'expectedMidiEventPhraseDuplication',
    contextSchema: HumanVariantMidiEventPhraseDuplicationContextSchema, originalSchema: HumanVariantMidiEventPhraseDuplicationOriginalSchema, kindSchema: HumanVariantMidiEventPhraseDuplicationKindSchema, eventIdsSchema: HumanVariantMidiEventPhraseDuplicationEventIdsSchema, eligible: isHumanVariantMidiEventPhraseDuplicationEligible,
    contextStale: 'Compare this active variant again before choosing a MIDI event phrase.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip, controller or bend kind and one to 512 unique recorded events with safe ordered originals and memberships.',
    events: humanVariantMidiEventPhraseDuplicationEvents,
    placeholder: () => ({ destinationTick: 0 }),
    parse: ([destinationTick]) => destinationTick,
    destination: (clip, kind, eventIds, destinationTick) => isHumanVariantMidiEventPhraseDuplicationDestinationValid(clip, kind, eventIds, destinationTick),
    fields: destinationTick => ({ destinationTick }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected event originals, then enter a safe whole destination.' }),
};
export type MidiEventGroupDraftAction = keyof typeof MIDI_EVENT_GROUP_DRAFTS;

/** A captured track, MIDI clip, event kind and event selection. */
export interface MidiEventGroupDraftCapture {
  review: VariantReview; context: MidiEventGroupContext; track: HumanVariantSendEndpoint; clip: MidiEventGroupClip;
  eventKind: MidiEventGroupKind; eventIds: string[]; events: MidiEventGroupRecord[]; projectName: string; variantName: string;
}
export function midiEventGroupDraftContext(action: MidiEventGroupDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): MidiEventGroupContext {
  const spec: Spec = MIDI_EVENT_GROUP_DRAFTS[action];
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error(spec.contextStale);
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = spec.contextSchema.safeParse((review.comparison as unknown as Record<string, unknown>)[spec.contextKey]);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error(spec.contextIncomplete);
  return structuredClone(parsed.data);
}
export function captureMidiEventGroupDraft(action: MidiEventGroupDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, eventKind: MidiEventGroupKind, eventIds: string[]): MidiEventGroupDraftCapture {
  const spec: Spec = MIDI_EVENT_GROUP_DRAFTS[action];
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error(spec.ids);
  const context = midiEventGroupDraftContext(action, review, project, variant), track = context.tracks[trackId], original = spec.originalSchema.safeParse(context.clips[clipId]), kind = spec.kindSchema.safeParse(eventKind), selection = spec.eventIdsSchema.safeParse(eventIds);
  if (!track || !original.success || !kind.success || !selection.success || !review || !variant || !spec.eligible(context, track, original.data, kind.data, selection.data)) throw new Error(spec.captureSlot);
  const ordered = spec.events?.(original.data, kind.data, selection.data);
  // The placeholder values validate only the strict capture shape; the authored values remain a separate producer input.
  const request = HumanVariantRequestSchema.parse({ action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture,
    [spec.expectedKey]: context, expectedTrack: track, expectedClip: original.data, eventKind: kind.data, eventIds: ordered ? ordered.map(event => event.id) : selection.data, ...spec.placeholder(ordered ?? []) }) as Packet;
  const events = request.eventKind === 'control' ? original.data.controls : original.data.pitchBends;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, [spec.contextKey]: structuredClone(context) } },
    context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), eventKind: request.eventKind, eventIds: [...request.eventIds], events: ordered ? structuredClone(ordered) : request.eventIds.map(id => structuredClone(events[id])), projectName: project.name, variantName: variant.name };
}
/** Builds a strict request from a capture and the authored values, given as the old producer's trailing arguments. */
export function midiEventGroupEditRequest<A extends MidiEventGroupDraftAction>(action: A, captured: MidiEventGroupDraftCapture, project: AIMuseProject, variant: Variant | undefined, values: unknown[]): Extract<HumanVariantRequest, { action: A }> {
  const spec: Spec = MIDI_EVENT_GROUP_DRAFTS[action];
  const context = midiEventGroupDraftContext(action, captured.review, project, variant), original = spec.contextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = spec.originalSchema.safeParse(captured.clip), kind = spec.kindSchema.safeParse(captured.eventKind), selection = spec.eventIdsSchema.safeParse(captured.eventIds), early = spec.parseLate ? undefined : spec.parse(values);
  if (!original.success || !track.success || !clip.success || !kind.success || !selection.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !spec.eligible(context, track.data, clip.data, kind.data, selection.data) || !Array.isArray(captured.events) || captured.events.length !== selection.data.length
    || (spec.events
      ? JSON.stringify(captured.events) !== JSON.stringify(spec.events(clip.data, kind.data, selection.data)) || JSON.stringify(selection.data) !== JSON.stringify(captured.events.map(event => event.id))
      : selection.data.some((id, index) => JSON.stringify(captured.events[index]) !== JSON.stringify((kind.data === 'control' ? clip.data.controls : clip.data.pitchBends)[id])))
    || (spec.destination !== undefined && !spec.destination(clip.data, kind.data, selection.data, early))) throw new Error(spec.modelStale);
  const parsed = spec.parseLate ? spec.parse(values) : early, preview = spec.preview?.(clip.data, kind.data, selection.data, parsed);
  if (spec.modelUnchanged !== undefined && !(preview as { changedCount: number }).changedCount) throw new Error(spec.modelUnchanged);
  const request = HumanVariantRequestSchema.parse({ action, expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    [spec.expectedKey]: context, expectedTrack: track.data, expectedClip: clip.data, eventKind: kind.data, eventIds: selection.data, ...spec.fields(parsed) }) as Packet;
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    [spec.expectedKey]: structuredClone(request[spec.expectedKey]), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip), eventIds: [...request.eventIds] } as Extract<HumanVariantRequest, { action: A }>;
}
