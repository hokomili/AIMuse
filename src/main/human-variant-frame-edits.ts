// Table-driven variant property edits for tracks, clips, sections and markers.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants that differed only in
// these values. The shared steps live in ProjectService.editHumanVariantFrameProperty, so messages,
// transaction labels and operations stay exactly as they were.
import type { AIMuseProject, ProjectOperation } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';

type Collection = 'tracks' | 'clips' | 'sections' | 'markers';

export const FRAME_PROPERTY_ACTIONS = [
  'edit-track-name',
  'edit-clip-name',
  'edit-clip-color',
  'edit-clip-gain',
  'edit-clip-mute',
  'edit-clip-start',
  'edit-clip-duration',
  'edit-clip-loop',
  'edit-clip-reverse',
  'edit-clip-transpose',
  'edit-clip-stretch-mode',
  'edit-clip-source-start',
  'edit-clip-source-duration',
  'edit-clip-loop-length',
  'edit-clip-fade-in',
  'edit-clip-fade-out',
  'edit-clip-fade-out-curve',
  'edit-clip-fade-in-curve',
  'edit-track-color',
  'edit-track-gain',
  'edit-track-pan',
  'edit-track-mute',
  'edit-track-solo',
  'edit-section-name',
  'edit-section-color',
  'edit-section-range',
  'edit-section-prompt',
  'edit-section-energy',
  'edit-marker-name',
  'edit-marker-style',
  'edit-marker-range',
] as const;
export type FramePropertyAction = typeof FRAME_PROPERTY_ACTIONS[number];
export type FramePropertyRequest = Extract<HumanVariantRequest, { action: FramePropertyAction }>;

export interface FramePropertyEdit {
  /** Where the edited entity lives in the branch project. */
  collection: Collection;
  /** The request key holding the captured entity frame, and that frame's id key. */
  expectedKey: string;
  idKey: string;
  operationKind: ProjectOperation['kind'];
  operationIdKey: string;
  /** When set, the entity must also have this kind (the audio-only clip properties). */
  requiredKind?: string;
  /** Prefix of the transaction's client operation id. */
  operationId: string;
  /** The transaction label is this prefix followed by the variant name. */
  label: string;
  /** Thrown when the comparison frame no longer matches the project or variant. */
  stale: string;
  /** Thrown when the captured entity is missing or has changed in the branch. */
  changed: string;
  changes(entity: any, request: any): Record<string, unknown>;
}

const COLLECTION_DEFAULTS = {
  tracks: { expectedKey: 'expectedTrack', idKey: 'trackId', operationKind: 'track.update', operationIdKey: 'trackId' },
  clips: { expectedKey: 'expectedClip', idKey: 'clipId', operationKind: 'clip.update', operationIdKey: 'clipId' },
  sections: { expectedKey: 'expectedSection', idKey: 'sectionId', operationKind: 'section.update', operationIdKey: 'sectionId' },
  markers: { expectedKey: 'expectedMarker', idKey: 'markerId', operationKind: 'marker.update', operationIdKey: 'markerId' },
} as const;

type EntrySpec<C extends Collection, A extends FramePropertyAction> = Pick<FramePropertyEdit, 'requiredKind' | 'operationId' | 'label' | 'stale' | 'changed'> & {
  changes(entity: AIMuseProject[C][string], request: Extract<HumanVariantRequest, { action: A }>): Record<string, unknown>;
};
const editOf = <C extends Collection>(collection: C) => <A extends FramePropertyAction>(_action: A, spec: EntrySpec<C, A>): FramePropertyEdit => ({ collection, ...COLLECTION_DEFAULTS[collection], ...spec });
const trackEdit = editOf('tracks');
const clipEdit = editOf('clips');
const sectionEdit = editOf('sections');
const markerEdit = editOf('markers');

export const FRAME_PROPERTY_EDITS: { readonly [A in FramePropertyAction]: FramePropertyEdit } = {
  'edit-track-name': trackEdit('edit-track-name', {
    operationId: 'human-variant-track-name', label: 'Edit variant track name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track name.',
    changed: 'Variant track changed. Compare the current variant before editing its name.',
    changes: (track, request) => ({ name: request.name }),
  }),
  'edit-clip-name': clipEdit('edit-clip-name', {
    operationId: 'human-variant-clip-name', label: 'Edit variant clip name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip name.',
    changed: 'Variant clip changed. Compare the current variant before editing its name.',
    changes: (clip, request) => ({ name: request.name }),
  }),
  'edit-clip-color': clipEdit('edit-clip-color', {
    operationId: 'human-variant-clip-color', label: 'Edit variant clip color: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip color.',
    changed: 'Variant clip changed. Compare the current variant before editing its color.',
    changes: (clip, request) => ({ color: request.color }),
  }),
  'edit-clip-gain': clipEdit('edit-clip-gain', {
    operationId: 'human-variant-clip-gain', label: 'Edit variant clip gain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip gain.',
    changed: 'Variant clip changed. Compare the current variant before editing its gain.',
    changes: (clip, request) => ({ gainDb: request.gainDb }),
  }),
  'edit-clip-mute': clipEdit('edit-clip-mute', {
    operationId: 'human-variant-clip-mute', label: 'Edit variant clip mute: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip mute.',
    changed: 'Variant clip changed. Compare the current variant before editing its mute.',
    changes: (clip, request) => ({ muted: request.muted }),
  }),
  'edit-clip-start': clipEdit('edit-clip-start', {
    operationId: 'human-variant-clip-start', label: 'Edit variant clip start: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip start.',
    changed: 'Variant clip changed. Compare the current variant before editing its start.',
    changes: (clip, request) => ({ startTick: request.startTick }),
  }),
  'edit-clip-duration': clipEdit('edit-clip-duration', {
    operationId: 'human-variant-clip-duration', label: 'Edit variant clip duration: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip duration.',
    changed: 'Variant clip changed. Compare the current variant before editing its duration.',
    changes: (clip, request) => ({ durationTicks: request.durationTicks }),
  }),
  'edit-clip-loop': clipEdit('edit-clip-loop', {
    operationId: 'human-variant-clip-loop', label: 'Edit variant clip loop: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip loop.',
    changed: 'Variant clip changed. Compare the current variant before editing its loop.',
    changes: (clip, request) => ({ loopEnabled: request.loopEnabled }),
  }),
  'edit-clip-reverse': clipEdit('edit-clip-reverse', {
    operationId: 'human-variant-clip-reverse', label: 'Edit variant audio clip reverse: ', requiredKind: 'audio',
    stale: 'Variant comparison changed. Compare the current variant before editing the audio clip reverse.',
    changed: 'Variant clip changed. Compare the current variant before editing its reverse state.',
    changes: (clip, request) => ({ reverse: request.reverse }),
  }),
  'edit-clip-transpose': clipEdit('edit-clip-transpose', {
    operationId: 'human-variant-clip-transpose', label: 'Edit variant audio clip transpose: ', requiredKind: 'audio',
    stale: 'Variant comparison changed. Compare the current variant before editing the audio clip transpose.',
    changed: 'Variant clip changed. Compare the current variant before editing its transpose.',
    changes: (clip, request) => ({ transposeSemitones: request.transposeSemitones }),
  }),
  'edit-clip-stretch-mode': clipEdit('edit-clip-stretch-mode', {
    operationId: 'human-variant-clip-stretch-mode', label: 'Edit variant audio clip stretch mode: ', requiredKind: 'audio',
    stale: 'Variant comparison changed. Compare the current variant before editing the audio clip stretch mode.',
    changed: 'Variant clip changed. Compare the current variant before editing its stretch mode.',
    changes: (clip, request) => ({ stretchMode: request.stretchMode }),
  }),
  'edit-clip-source-start': clipEdit('edit-clip-source-start', {
    operationId: 'human-variant-clip-source-start', label: 'Edit variant audio clip source start sample: ', requiredKind: 'audio',
    stale: 'Variant comparison changed. Compare the current variant before editing the audio clip source start sample.',
    changed: 'Variant clip changed. Compare the current variant before editing its source start sample.',
    changes: (clip, request) => ({ sourceStartSample: request.sourceStartSample }),
  }),
  'edit-clip-source-duration': clipEdit('edit-clip-source-duration', {
    operationId: 'human-variant-clip-source-duration', label: 'Edit variant audio clip source duration samples: ', requiredKind: 'audio',
    stale: 'Variant comparison changed. Compare the current variant before editing the audio clip source duration samples.',
    changed: 'Variant clip changed. Compare the current variant before editing its source duration samples.',
    changes: (clip, request) => ({ sourceDurationSamples: request.sourceDurationSamples }),
  }),
  'edit-clip-loop-length': clipEdit('edit-clip-loop-length', {
    operationId: 'human-variant-clip-loop-length', label: 'Edit variant clip loop length: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip loop length.',
    changed: 'Variant clip changed. Compare the current variant before editing its loop length.',
    changes: (clip, request) => ({ loopLengthTicks: request.loopLengthTicks }),
  }),
  'edit-clip-fade-in': clipEdit('edit-clip-fade-in', {
    operationId: 'human-variant-clip-fade-in', label: 'Edit variant clip fade-in duration: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip fade-in duration.',
    changed: 'Variant clip changed. Compare the current variant before editing its fade-in duration.',
    changes: (clip, request) => ({ fadeIn: { ...clip.fadeIn, durationTicks: request.fadeInDurationTicks } }),
  }),
  'edit-clip-fade-out': clipEdit('edit-clip-fade-out', {
    operationId: 'human-variant-clip-fade-out', label: 'Edit variant clip fade-out duration: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip fade-out duration.',
    changed: 'Variant clip changed. Compare the current variant before editing its fade-out duration.',
    changes: (clip, request) => ({ fadeOut: { ...clip.fadeOut, durationTicks: request.fadeOutDurationTicks } }),
  }),
  'edit-clip-fade-out-curve': clipEdit('edit-clip-fade-out-curve', {
    operationId: 'human-variant-clip-fade-out-curve', label: 'Edit variant clip fade-out curve: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip fade-out curve.',
    changed: 'Variant clip changed. Compare the current variant before editing its fade-out curve.',
    changes: (clip, request) => ({ fadeOut: { ...clip.fadeOut, curve: request.fadeOutCurve } }),
  }),
  'edit-clip-fade-in-curve': clipEdit('edit-clip-fade-in-curve', {
    operationId: 'human-variant-clip-fade-in-curve', label: 'Edit variant clip fade-in curve: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the clip fade-in curve.',
    changed: 'Variant clip changed. Compare the current variant before editing its fade-in curve.',
    changes: (clip, request) => ({ fadeIn: { ...clip.fadeIn, curve: request.fadeInCurve } }),
  }),
  'edit-track-color': trackEdit('edit-track-color', {
    operationId: 'human-variant-track-color', label: 'Edit variant track color: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track color.',
    changed: 'Variant track changed. Compare the current variant before editing its color.',
    changes: (track, request) => ({ color: request.color }),
  }),
  'edit-track-gain': trackEdit('edit-track-gain', {
    operationId: 'human-variant-track-gain', label: 'Edit variant track gain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track gain.',
    changed: 'Variant track changed. Compare the current variant before editing its gain.',
    changes: (track, request) => ({ gainDb: request.gainDb }),
  }),
  'edit-track-pan': trackEdit('edit-track-pan', {
    operationId: 'human-variant-track-pan', label: 'Edit variant track pan: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track pan.',
    changed: 'Variant track changed. Compare the current variant before editing its pan.',
    changes: (track, request) => ({ pan: request.pan }),
  }),
  'edit-track-mute': trackEdit('edit-track-mute', {
    operationId: 'human-variant-track-mute', label: 'Edit variant track mute: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track mute.',
    changed: 'Variant track changed. Compare the current variant before editing its mute.',
    changes: (track, request) => ({ mute: request.mute }),
  }),
  'edit-track-solo': trackEdit('edit-track-solo', {
    operationId: 'human-variant-track-solo', label: 'Edit variant track solo: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the track solo.',
    changed: 'Variant track changed. Compare the current variant before editing its solo.',
    changes: (track, request) => ({ solo: request.solo }),
  }),
  'edit-section-name': sectionEdit('edit-section-name', {
    operationId: 'human-variant-section-name', label: 'Edit variant section name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the section name.',
    changed: 'Variant section changed. Compare the current variant before editing its name.',
    changes: (section, request) => ({ name: request.name }),
  }),
  'edit-section-color': sectionEdit('edit-section-color', {
    operationId: 'human-variant-section-color', label: 'Edit variant section color: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the section color.',
    changed: 'Variant section changed. Compare the current variant before editing its color.',
    changes: (section, request) => ({ color: request.color }),
  }),
  'edit-section-range': sectionEdit('edit-section-range', {
    operationId: 'human-variant-section-range', label: 'Edit variant section start and end: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the section start and end.',
    changed: 'Variant section changed. Compare the current variant before editing its start and end.',
    changes: (section, request) => ({ startTick: request.startTick, endTick: request.endTick }),
  }),
  'edit-section-prompt': sectionEdit('edit-section-prompt', {
    operationId: 'human-variant-section-prompt', label: 'Edit variant section prompt: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the section prompt.',
    changed: 'Variant section changed. Compare the current variant before editing its prompt.',
    changes: (section, request) => ({ prompt: request.prompt }),
  }),
  'edit-section-energy': sectionEdit('edit-section-energy', {
    operationId: 'human-variant-section-energy', label: 'Edit variant section energy: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the section energy.',
    changed: 'Variant section changed. Compare the current variant before editing its energy.',
    changes: (section, request) => ({ energy: request.energy }),
  }),
  'edit-marker-name': markerEdit('edit-marker-name', {
    operationId: 'human-variant-marker-name', label: 'Edit variant marker name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the marker name.',
    changed: 'Variant marker changed. Compare the current variant before editing its name.',
    changes: (marker, request) => ({ name: request.name }),
  }),
  'edit-marker-style': markerEdit('edit-marker-style', {
    operationId: 'human-variant-marker-style', label: 'Edit variant marker type and color: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the marker type and color.',
    changed: 'Variant marker changed. Compare the current variant before editing its type and color.',
    changes: (marker, request) => ({ kind: request.kind, color: request.color }),
  }),
  'edit-marker-range': markerEdit('edit-marker-range', {
    operationId: 'human-variant-marker-range', label: 'Edit variant marker start and end: ',
    stale: 'Variant comparison changed. Compare the current variant before editing the marker start and end.',
    changed: 'Variant marker changed. Compare the current variant before editing its start and end.',
    changes: (marker, request) => ({ tick: request.tick, endTick: request.endTick === null ? undefined : request.endTick }),
  }),
};

const FRAME_PROPERTY_ACTION_SET: ReadonlySet<string> = new Set(FRAME_PROPERTY_ACTIONS);
export function isFramePropertyAction(action: string): action is FramePropertyAction {
  return FRAME_PROPERTY_ACTION_SET.has(action);
}
