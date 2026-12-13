// Draft model for the MIDI note group edits: transpose, quantize, humanize, arpeggiate, legato, move, resize, shift
// velocities, remove and duplicate by offset one to 512 recorded notes in one captured MIDI clip.
//
// Each row of MIDI_NOTE_GROUP_DRAFTS was a copied context, capture and request trio in variant-dialog-model.ts that
// differed only in these values. The shared functions below were generated from the transposition copy, so the checks,
// their order and their messages are unchanged: the authored values are parsed before the stale check, and values that
// do not parse throw the schema's own error, as the copies did. Removal and offset duplication always change their notes:
// their previews only refuse what they cannot apply, so they have no unchanged message, and removal has no authored values.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import { HumanVariantMidiNoteOffsetDuplicationContextSchema, HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema, HumanVariantMidiNoteOffsetDuplicationOriginalSchema, humanVariantMidiNoteOffsetDuplicationPreview, isHumanVariantMidiNoteOffsetDuplicationEligible, HumanVariantMidiNoteOffsetDuplicationOffsetTicksSchema, HumanVariantMidiNotePhraseRemovalContextSchema, HumanVariantMidiNotePhraseRemovalNoteIdsSchema, HumanVariantMidiNotePhraseRemovalOriginalSchema, humanVariantMidiNotePhraseRemovalPreview, isHumanVariantMidiNotePhraseRemovalEligible, HumanVariantMidiNoteArpeggiationContextSchema, HumanVariantMidiNoteArpeggiationNoteIdsSchema, HumanVariantMidiNoteArpeggiationOriginalSchema, HumanVariantMidiNoteArpeggiationStepTicksSchema, HumanVariantMidiNoteHumanizationContextSchema, HumanVariantMidiNoteHumanizationNoteIdsSchema, HumanVariantMidiNoteHumanizationOriginalSchema, HumanVariantMidiNoteHumanizationSettingsSchema, HumanVariantMidiNoteLegatoContextSchema, HumanVariantMidiNoteLegatoGapTicksSchema, HumanVariantMidiNoteLegatoNoteIdsSchema, HumanVariantMidiNoteLegatoOriginalSchema, HumanVariantMidiNoteMoveContextSchema, HumanVariantMidiNoteMoveDeltasSchema, HumanVariantMidiNoteMoveNoteIdsSchema, HumanVariantMidiNoteMoveOriginalSchema, HumanVariantMidiNoteQuantizationContextSchema, HumanVariantMidiNoteQuantizationNoteIdsSchema, HumanVariantMidiNoteQuantizationOriginalSchema, HumanVariantMidiNoteQuantizationSettingsSchema, HumanVariantMidiNoteResizeContextSchema, HumanVariantMidiNoteResizeDeltaSchema, HumanVariantMidiNoteResizeNoteIdsSchema, HumanVariantMidiNoteResizeOriginalSchema, HumanVariantMidiNoteTranspositionContextSchema, HumanVariantMidiNoteTranspositionNoteIdsSchema, HumanVariantMidiNoteTranspositionOriginalSchema, HumanVariantMidiNoteTranspositionSemitonesSchema, HumanVariantMidiNoteVelocityShiftContextSchema, HumanVariantMidiNoteVelocityShiftDeltaSchema, HumanVariantMidiNoteVelocityShiftNoteIdsSchema, HumanVariantMidiNoteVelocityShiftOriginalSchema, HumanVariantRequestSchema, HumanVariantSendEndpointSchema, humanVariantMidiNoteArpeggiationPreview, humanVariantMidiNoteHumanizationPreview, humanVariantMidiNoteLegatoPreview, humanVariantMidiNoteMovePreview, humanVariantMidiNoteQuantizationPreview, humanVariantMidiNoteResizePreview, humanVariantMidiNoteTranspositionPreview, humanVariantMidiNoteVelocityShiftPreview, isHumanVariantMidiNoteArpeggiationEligible, isHumanVariantMidiNoteHumanizationEligible, isHumanVariantMidiNoteLegatoEligible, isHumanVariantMidiNoteMoveEligible, isHumanVariantMidiNoteQuantizationEligible, isHumanVariantMidiNoteResizeEligible, isHumanVariantMidiNoteTranspositionEligible, isHumanVariantMidiNoteVelocityShiftEligible } from '../common/human-variants';
import { VariantComparisonCaptureSchema } from '../common/variant-comparison';
import { currentVariantReview, validVariantName } from './variant-review';
import type { HumanVariantMidiNoteQuantizationContext, HumanVariantMidiNoteQuantizationOriginal, HumanVariantRequest, HumanVariantSendEndpoint } from '../common/human-variants';
import type { VariantReview } from './variant-review';

/** Every one of these edits captures the same complete context and clip original: their schemas are one. */
export type MidiNoteGroupContext = HumanVariantMidiNoteQuantizationContext;
export type MidiNoteGroupClip = HumanVariantMidiNoteQuantizationOriginal;
interface Spec {
  /** The comparison key holding the edit's complete context, and the request key carrying it. */
  contextKey: string; expectedKey: string;
  contextSchema: typeof HumanVariantMidiNoteQuantizationContextSchema; originalSchema: typeof HumanVariantMidiNoteQuantizationOriginalSchema; noteIdsSchema: z.ZodType<string[]>;
  /** Whether the captured track, clip and note selection may be edited. */
  eligible(context: MidiNoteGroupContext, track: HumanVariantSendEndpoint, clip: MidiNoteGroupClip, noteIds: string[]): boolean;
  /** Thrown when the review no longer observes this active variant, and when its comparison lacks the complete context. */
  contextStale: string; contextIncomplete: string;
  /** Thrown for track and clip IDs that are not strings, and for a selection that cannot be edited. */
  ids: string; captureSlot: string;
  /** Request values that validate only the strict capture shape. */
  placeholder: Record<string, unknown>;
  /** Parses the authored values, given as the old producer's trailing arguments; it throws the schema's own error. */
  parse(values: any[]): any;
  /** The edit's preview of the selected notes under the parsed values; it throws for what it cannot apply. */
  preview(clip: MidiNoteGroupClip, noteIds: string[], parsed: any): unknown;
  /** The request's value fields for the parsed values. */
  fields(parsed: any): Record<string, unknown>;
  /** Thrown when the captured originals no longer match the comparison, and when the values change no selected note;
   * an edit without the second always changes its notes, and its preview reports no changed count. */
  modelStale: string; modelUnchanged?: string;
}
const spec = (value: Spec) => value;
/** A parsed request of one of these edits, read by key. */
type Packet = { noteIds: string[]; [key: string]: any };

export const MIDI_NOTE_GROUP_DRAFTS = {
  'transpose-midi-notes': spec({ contextKey: 'variantMidiNoteTranspositionContext', expectedKey: 'expectedMidiNoteTransposition',
    contextSchema: HumanVariantMidiNoteTranspositionContextSchema, originalSchema: HumanVariantMidiNoteTranspositionOriginalSchema, noteIdsSchema: HumanVariantMidiNoteTranspositionNoteIdsSchema, eligible: isHumanVariantMidiNoteTranspositionEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes to transpose.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    placeholder: { semitones: 0 },
    parse: ([semitones]) => HumanVariantMidiNoteTranspositionSemitonesSchema.parse(semitones),
    preview: (clip, noteIds, parsed) => humanVariantMidiNoteTranspositionPreview(clip, noteIds, parsed),
    fields: parsed => ({ semitones: parsed }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before transposing.',
    modelUnchanged: 'Choose semitones that change selected note pitches before saving.' }),
  'quantize-midi-notes': spec({ contextKey: 'variantMidiNoteQuantizationContext', expectedKey: 'expectedMidiNoteQuantization',
    contextSchema: HumanVariantMidiNoteQuantizationContextSchema, originalSchema: HumanVariantMidiNoteQuantizationOriginalSchema, noteIdsSchema: HumanVariantMidiNoteQuantizationNoteIdsSchema, eligible: isHumanVariantMidiNoteQuantizationEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes to quantize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    placeholder: { gridTicks: 1, strength: 0 },
    parse: ([settings]) => HumanVariantMidiNoteQuantizationSettingsSchema.parse(settings),
    preview: (clip, noteIds, parsed) => humanVariantMidiNoteQuantizationPreview(clip, noteIds, parsed),
    fields: parsed => ({ ...parsed }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before quantizing.',
    modelUnchanged: 'Choose settings that change selected note starts before saving.' }),
  'humanize-midi-notes': spec({ contextKey: 'variantMidiNoteHumanizationContext', expectedKey: 'expectedMidiNoteHumanization',
    contextSchema: HumanVariantMidiNoteHumanizationContextSchema, originalSchema: HumanVariantMidiNoteHumanizationOriginalSchema, noteIdsSchema: HumanVariantMidiNoteHumanizationNoteIdsSchema, eligible: isHumanVariantMidiNoteHumanizationEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes to humanize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    placeholder: { seed: 0, timingTicks: 0, velocityAmount: 0 },
    parse: ([settings]) => HumanVariantMidiNoteHumanizationSettingsSchema.parse(settings),
    preview: (clip, noteIds, parsed) => humanVariantMidiNoteHumanizationPreview(clip, noteIds, parsed),
    fields: parsed => ({ seed: parsed.seed, timingTicks: parsed.timingTicks, velocityAmount: parsed.velocityAmount }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before humanizing.',
    modelUnchanged: 'Choose settings that change selected note starts or velocities before saving.' }),
  'arpeggiate-midi-notes': spec({ contextKey: 'variantMidiNoteArpeggiationContext', expectedKey: 'expectedMidiNoteArpeggiation',
    contextSchema: HumanVariantMidiNoteArpeggiationContextSchema, originalSchema: HumanVariantMidiNoteArpeggiationOriginalSchema, noteIdsSchema: HumanVariantMidiNoteArpeggiationNoteIdsSchema, eligible: isHumanVariantMidiNoteArpeggiationEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes to arpeggiate.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe originals and canonical metadata revisions.',
    placeholder: { stepTicks: 1 },
    parse: ([stepTicks]) => HumanVariantMidiNoteArpeggiationStepTicksSchema.parse(stepTicks),
    preview: (clip, noteIds, parsed) => humanVariantMidiNoteArpeggiationPreview(clip, noteIds, parsed),
    fields: parsed => ({ stepTicks: parsed }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before arpeggiating.',
    modelUnchanged: 'Choose a positive step that changes selected note timing before saving.' }),
  'legato-midi-notes': spec({ contextKey: 'variantMidiNoteLegatoContext', expectedKey: 'expectedMidiNoteLegato',
    contextSchema: HumanVariantMidiNoteLegatoContextSchema, originalSchema: HumanVariantMidiNoteLegatoOriginalSchema, noteIdsSchema: HumanVariantMidiNoteLegatoNoteIdsSchema, eligible: isHumanVariantMidiNoteLegatoEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes for legato.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and two to512 unique recorded notes with safe originals and canonical metadata revisions.',
    placeholder: { gapTicks: 0 },
    parse: ([gapTicks]) => HumanVariantMidiNoteLegatoGapTicksSchema.parse(gapTicks),
    preview: (clip, noteIds, parsed) => humanVariantMidiNoteLegatoPreview(clip, noteIds, parsed),
    fields: parsed => ({ gapTicks: parsed }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before applying legato to.',
    modelUnchanged: 'Choose a gap that changes selected note lengths before saving.' }),
  'move-midi-notes': spec({ contextKey: 'variantMidiNoteMoveContext', expectedKey: 'expectedMidiNoteMove',
    contextSchema: HumanVariantMidiNoteMoveContextSchema, originalSchema: HumanVariantMidiNoteMoveOriginalSchema, noteIdsSchema: HumanVariantMidiNoteMoveNoteIdsSchema, eligible: isHumanVariantMidiNoteMoveEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes for a group move.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    placeholder: { deltaTicks: 0, deltaPitch: 0 },
    parse: ([deltaTicks, deltaPitch]) => HumanVariantMidiNoteMoveDeltasSchema.parse({ deltaTicks, deltaPitch }),
    preview: (clip, noteIds, deltas) => humanVariantMidiNoteMovePreview(clip, noteIds, deltas.deltaTicks, deltas.deltaPitch),
    fields: deltas => ({ deltaTicks: deltas.deltaTicks, deltaPitch: deltas.deltaPitch }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before moving notes.',
    modelUnchanged: 'Author a group move that changes at least one selected note before saving.' }),
  'resize-midi-notes': spec({ contextKey: 'variantMidiNoteResizeContext', expectedKey: 'expectedMidiNoteResize',
    contextSchema: HumanVariantMidiNoteResizeContextSchema, originalSchema: HumanVariantMidiNoteResizeOriginalSchema, noteIdsSchema: HumanVariantMidiNoteResizeNoteIdsSchema, eligible: isHumanVariantMidiNoteResizeEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes for a group resize.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    placeholder: { deltaTicks: 0 },
    parse: ([deltaTicks]) => HumanVariantMidiNoteResizeDeltaSchema.parse(deltaTicks),
    preview: (clip, noteIds, delta) => humanVariantMidiNoteResizePreview(clip, noteIds, delta),
    fields: delta => ({ deltaTicks: delta }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before resizing notes.',
    modelUnchanged: 'Author a group resize that changes at least one selected note before saving.' }),
  'shift-midi-note-velocities': spec({ contextKey: 'variantMidiNoteVelocityShiftContext', expectedKey: 'expectedMidiNoteVelocityShift',
    contextSchema: HumanVariantMidiNoteVelocityShiftContextSchema, originalSchema: HumanVariantMidiNoteVelocityShiftOriginalSchema, noteIdsSchema: HumanVariantMidiNoteVelocityShiftNoteIdsSchema, eligible: isHumanVariantMidiNoteVelocityShiftEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes for a velocity shift.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    placeholder: { velocityDelta: 0 },
    parse: ([velocityDelta]) => HumanVariantMidiNoteVelocityShiftDeltaSchema.parse(velocityDelta),
    preview: (clip, noteIds, delta) => humanVariantMidiNoteVelocityShiftPreview(clip, noteIds, delta),
    fields: delta => ({ velocityDelta: delta }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before shifting velocities.',
    modelUnchanged: 'Author a velocity shift that changes at least one selected note before saving.' }),
  'delete-midi-notes': spec({ contextKey: 'variantMidiNotePhraseRemovalContext', expectedKey: 'expectedMidiNotePhraseRemoval',
    contextSchema: HumanVariantMidiNotePhraseRemovalContextSchema, originalSchema: HumanVariantMidiNotePhraseRemovalOriginalSchema, noteIdsSchema: HumanVariantMidiNotePhraseRemovalNoteIdsSchema, eligible: isHumanVariantMidiNotePhraseRemovalEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes to remove.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    placeholder: {},
    parse: () => undefined,
    preview: (clip, noteIds) => humanVariantMidiNotePhraseRemovalPreview(clip, noteIds),
    fields: () => ({}),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before removing.' }),
  'duplicate-midi-notes': spec({ contextKey: 'variantMidiNoteOffsetDuplicationContext', expectedKey: 'expectedMidiNoteOffsetDuplication',
    contextSchema: HumanVariantMidiNoteOffsetDuplicationContextSchema, originalSchema: HumanVariantMidiNoteOffsetDuplicationOriginalSchema, noteIdsSchema: HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema, eligible: isHumanVariantMidiNoteOffsetDuplicationEligible,
    contextStale: 'Compare this active variant again before choosing MIDI notes for a offset duplication.',
    contextIncomplete: 'Compare again to capture complete track, clip, lane and comp originals.',
    ids: 'Choose explicit recorded track and MIDI clip IDs.',
    captureSlot: 'Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.',
    placeholder: { offsetTicks: 0 },
    parse: ([offsetTicks]) => HumanVariantMidiNoteOffsetDuplicationOffsetTicksSchema.parse(offsetTicks),
    preview: (clip, noteIds, delta) => humanVariantMidiNoteOffsetDuplicationPreview(clip, noteIds, delta),
    fields: delta => ({ offsetTicks: delta }),
    modelStale: 'Compare again and reload complete MIDI clip, track and selected note originals before duplicating notes by offset.' }),
};
export type MidiNoteGroupDraftAction = keyof typeof MIDI_NOTE_GROUP_DRAFTS;

/** A captured track, MIDI clip and note selection. */
export interface MidiNoteGroupDraftCapture {
  review: VariantReview; context: MidiNoteGroupContext; track: HumanVariantSendEndpoint; clip: MidiNoteGroupClip;
  noteIds: string[]; notes: MidiNoteGroupClip['notes'][string][]; projectName: string; variantName: string;
}
export function midiNoteGroupDraftContext(action: MidiNoteGroupDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): MidiNoteGroupContext {
  const spec: Spec = MIDI_NOTE_GROUP_DRAFTS[action];
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error(spec.contextStale);
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = spec.contextSchema.safeParse((review.comparison as unknown as Record<string, unknown>)[spec.contextKey]);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error(spec.contextIncomplete);
  return structuredClone(parsed.data);
}
export function captureMidiNoteGroupDraft(action: MidiNoteGroupDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, noteIds: string[]): MidiNoteGroupDraftCapture {
  const spec: Spec = MIDI_NOTE_GROUP_DRAFTS[action];
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error(spec.ids);
  const context = midiNoteGroupDraftContext(action, review, project, variant), track = context.tracks[trackId], original = spec.originalSchema.safeParse(context.clips[clipId]), selection = spec.noteIdsSchema.safeParse(noteIds);
  if (!track || !original.success || !selection.success || !review || !variant || !spec.eligible(context, track, original.data, selection.data)) throw new Error(spec.captureSlot);
  // The placeholder values validate only the strict capture shape; the authored values remain a separate producer input.
  const request = HumanVariantRequestSchema.parse({ action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture,
    [spec.expectedKey]: context, expectedTrack: track, expectedClip: original.data, noteIds: selection.data, ...spec.placeholder }) as Packet;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, [spec.contextKey]: structuredClone(context) } },
    context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), noteIds: [...request.noteIds], notes: request.noteIds.map(id => structuredClone(original.data.notes[id])), projectName: project.name, variantName: variant.name };
}
/** Builds a strict request from a capture and the authored values, given as the old producer's trailing arguments. */
export function midiNoteGroupEditRequest<A extends MidiNoteGroupDraftAction>(action: A, captured: MidiNoteGroupDraftCapture, project: AIMuseProject, variant: Variant | undefined, values: unknown[]): Extract<HumanVariantRequest, { action: A }> {
  const spec: Spec = MIDI_NOTE_GROUP_DRAFTS[action];
  const context = midiNoteGroupDraftContext(action, captured.review, project, variant), original = spec.contextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = spec.originalSchema.safeParse(captured.clip), selection = spec.noteIdsSchema.safeParse(captured.noteIds), parsed = spec.parse(values);
  if (!original.success || !track.success || !clip.success || !selection.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !spec.eligible(context, track.data, clip.data, selection.data) || !Array.isArray(captured.notes) || captured.notes.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.notes[index]) !== JSON.stringify(clip.data.notes[id]))) throw new Error(spec.modelStale);
  const preview = spec.preview(clip.data, selection.data, parsed);
  if (spec.modelUnchanged !== undefined && !(preview as { changedCount: number }).changedCount) throw new Error(spec.modelUnchanged);
  const request = HumanVariantRequestSchema.parse({ action, expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    [spec.expectedKey]: context, expectedTrack: track.data, expectedClip: clip.data, noteIds: selection.data, ...spec.fields(parsed) }) as Packet;
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    [spec.expectedKey]: structuredClone(request[spec.expectedKey]), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip), noteIds: [...request.noteIds] } as Extract<HumanVariantRequest, { action: A }>;
}
