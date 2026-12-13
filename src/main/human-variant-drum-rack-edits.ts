// Table-driven variant Drum Rack pad and velocity-layer property edits.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants that differed only in these values.
// The shared steps live in ProjectService.editHumanVariantDrumPadProperty and editHumanVariantDrumLayerProperty, each
// generated from one of the copies, so the checks, their order, the messages, transaction labels and operations stay
// exactly as they were. The velocity band edit (two values), and the source, creation, removal and reset edits,
// differ in more than data and stay hand-written.
import {
  isHumanVariantDrumLayerGainEditEligible,
  isHumanVariantDrumLayerGainValid,
  isHumanVariantDrumLayerNameEditEligible,
  isHumanVariantDrumLayerNameValid,
  isHumanVariantDrumLayerTuneEditEligible,
  isHumanVariantDrumLayerTuneValid,
  isHumanVariantDrumPadChokeEditEligible,
  isHumanVariantDrumPadChokeValid,
  isHumanVariantDrumPadGainEditEligible,
  isHumanVariantDrumPadGainValid,
  isHumanVariantDrumPadTuneEditEligible,
  isHumanVariantDrumPadTuneValid,
  type HumanVariantDeviceBypassEditContext,
  type HumanVariantDeviceOriginal,
  type HumanVariantRequest,
} from '../common/human-variants';

export const DRUM_PAD_PROPERTY_EDIT_ACTIONS = [
  'edit-drum-pad-tune',
  'edit-drum-pad-choke',
  'edit-drum-pad-gain',
] as const;
export type DrumPadPropertyEditAction = (typeof DRUM_PAD_PROPERTY_EDIT_ACTIONS)[number];
export type DrumPadPropertyEditRequest = Extract<HumanVariantRequest, { action: DrumPadPropertyEditAction }>;
export const DRUM_LAYER_PROPERTY_EDIT_ACTIONS = [
  'edit-drum-layer-name',
  'edit-drum-layer-tune',
  'edit-drum-layer-gain',
] as const;
export type DrumLayerPropertyEditAction = (typeof DRUM_LAYER_PROPERTY_EDIT_ACTIONS)[number];
export type DrumLayerPropertyEditRequest = Extract<HumanVariantRequest, { action: DrumLayerPropertyEditAction }>;

type Context = HumanVariantDeviceBypassEditContext;
type Device = HumanVariantDeviceOriginal;
type Pad = NonNullable<Device['drumRack']>['pads'][number];
type Layer = NonNullable<Pad['velocityLayers']>[number];
interface Spec<R, Target, Eligible> {
  /** Prefix of the transaction's client operation id. */
  operationId: string;
  /** The transaction label is this prefix followed by the variant name. */
  label: string;
  /** Thrown when the comparison frame no longer matches the project or variant. */
  stale: string;
  /** Thrown when the complete recorded device context changed in the branch. */
  changed: string;
  /** The complete device context the request captured. */
  expected(request: R): Context;
  /** Whether the captured pad (or velocity layer) on its owner may be edited. */
  eligible: Eligible;
  /** Checked in order once the captured pad (or layer) is found and eligible: the edit is refused with the message when a check holds. */
  guards: readonly (readonly [refuses: (target: Target, request: R, device: Device) => boolean, message: string])[];
}
type RequestOf<A extends DrumPadPropertyEditAction | DrumLayerPropertyEditAction> = Extract<HumanVariantRequest, { action: A }>;
interface PadSpec<R> extends Spec<R, Pad, (context: Context, device: Device, padNote: number) => boolean> {
  /** The edited pad that replaces the original. */
  pad(original: Pad, request: R, device: Device): Pad;
}
interface LayerSpec<R> extends Spec<R, Layer, (context: Context, device: Device, padNote: number, layerIndex: number) => boolean> {
  /** The edited velocity layer that replaces the original. */
  layer(layer: Layer, request: R, device: Device): Layer;
}
export type DrumPadPropertyEdit = PadSpec<DrumPadPropertyEditRequest>;
export type DrumLayerPropertyEdit = LayerSpec<DrumLayerPropertyEditRequest>;
const padEdit = <A extends DrumPadPropertyEditAction>(_action: A, spec: PadSpec<RequestOf<A>>) => spec as unknown as DrumPadPropertyEdit;
const layerEdit = <A extends DrumLayerPropertyEditAction>(_action: A, spec: LayerSpec<RequestOf<A>>) => spec as unknown as DrumLayerPropertyEdit;

export const DRUM_PAD_PROPERTY_EDITS: { readonly [A in DrumPadPropertyEditAction]: DrumPadPropertyEdit } = {
  'edit-drum-pad-tune': padEdit('edit-drum-pad-tune', {
    operationId: 'human-variant-drum-pad-tune-edit', label: 'Edit variant Drum Rack pad tuning: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad tuning.',
    expected: request => request.expectedDrumPadTuneEdit,
    eligible: isHumanVariantDrumPadTuneEditEligible,
    guards: [
      [(pad, request) => (pad.tuneSemitones ?? 0) === request.tuneSemitones, 'Change the recorded Drum Rack pad tuning before submitting this edit.'],
      [(pad, request, device) => !isHumanVariantDrumPadTuneValid(device, request.padNote, request.tuneSemitones), 'Keep pad tuning and every pad plus layer tuning within -48 to 48 semitones.'],
    ],
    pad: (original, request) => ({ ...original, tuneSemitones: request.tuneSemitones }),
  }),
  'edit-drum-pad-choke': padEdit('edit-drum-pad-choke', {
    operationId: 'human-variant-drum-pad-choke-edit', label: 'Edit variant Drum Rack pad choke group: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad choke group.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad choke group.',
    expected: request => request.expectedDrumPadChokeEdit,
    eligible: isHumanVariantDrumPadChokeEditEligible,
    guards: [
      [(pad, request) => (pad.chokeGroup ?? 0) === request.chokeGroup, 'Change the recorded Drum Rack pad choke group before submitting this edit.'],
      [(pad, request, device) => !isHumanVariantDrumPadChokeValid(device, request.padNote, request.chokeGroup), 'Keep the pad choke group an integer from 0 through 16.'],
    ],
    pad: (original, request) => ({ ...original, chokeGroup: request.chokeGroup }),
  }),
  'edit-drum-pad-gain': padEdit('edit-drum-pad-gain', {
    operationId: 'human-variant-drum-pad-gain-edit', label: 'Edit variant Drum Rack pad gain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack pad gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack pad gain.',
    expected: request => request.expectedDrumPadGainEdit,
    eligible: isHumanVariantDrumPadGainEditEligible,
    guards: [
      [(pad, request) => (pad.gainDb ?? 0) === request.gainDb, 'Change the recorded Drum Rack pad gain before submitting this edit.'],
      [(pad, request, device) => !isHumanVariantDrumPadGainValid(device, request.padNote, request.gainDb), 'Keep the pad gain within the canonical limits from -48 to 12 dB.'],
    ],
    pad: (original, request) => ({ ...original, gainDb: request.gainDb }),
  }),
};
export const DRUM_LAYER_PROPERTY_EDITS: { readonly [A in DrumLayerPropertyEditAction]: DrumLayerPropertyEdit } = {
  'edit-drum-layer-name': layerEdit('edit-drum-layer-name', {
    operationId: 'human-variant-drum-layer-name-edit', label: 'Edit variant Drum Rack velocity-layer name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer name.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer name.',
    expected: request => request.expectedDrumLayerNameEdit,
    eligible: isHumanVariantDrumLayerNameEditEligible,
    guards: [
      [(layer, request) => (layer.name ?? '') === request.name, 'Change the recorded Drum Rack velocity-layer name before submitting this edit.'],
      [(layer, request, device) => !isHumanVariantDrumLayerNameValid(device, request.padNote, request.layerIndex, request.name), 'Use a layer name of at most 80 characters with non-whitespace text, or exact empty text to clear the name.'],
    ],
    layer: (layer, request) => { const next = { ...layer }; if (request.name === '') delete next.name; else next.name = request.name; return next; },
  }),
  'edit-drum-layer-tune': layerEdit('edit-drum-layer-tune', {
    operationId: 'human-variant-drum-layer-tune-edit', label: 'Edit variant Drum Rack velocity-layer tuning: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer tuning.',
    expected: request => request.expectedDrumLayerTuneEdit,
    eligible: isHumanVariantDrumLayerTuneEditEligible,
    guards: [
      [(layer, request) => (layer.tuneSemitones ?? 0) === request.tuneSemitones, 'Change the recorded Drum Rack velocity-layer tuning before submitting this edit.'],
      [(layer, request, device) => !isHumanVariantDrumLayerTuneValid(device, request.padNote, request.layerIndex, request.tuneSemitones), 'Keep the velocity-layer tuning within the canonical limits from -48 to 48 semitones and every pad plus layer tuning sum within ±48.'],
    ],
    layer: (layer, request) => ({ ...layer, tuneSemitones: request.tuneSemitones }),
  }),
  'edit-drum-layer-gain': layerEdit('edit-drum-layer-gain', {
    operationId: 'human-variant-drum-layer-gain-edit', label: 'Edit variant Drum Rack velocity-layer gain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Drum Rack velocity-layer gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Drum Rack velocity-layer gain.',
    expected: request => request.expectedDrumLayerGainEdit,
    eligible: isHumanVariantDrumLayerGainEditEligible,
    guards: [
      [(layer, request) => (layer.gainDb ?? 0) === request.gainDb, 'Change the recorded Drum Rack velocity-layer gain before submitting this edit.'],
      [(layer, request, device) => !isHumanVariantDrumLayerGainValid(device, request.padNote, request.layerIndex, request.gainDb), 'Keep the velocity-layer gain within the canonical limits from -48 to 12 dB.'],
    ],
    layer: (layer, request) => ({ ...layer, gainDb: request.gainDb }),
  }),
};
const DRUM_PAD_PROPERTY_EDIT_ACTION_SET: ReadonlySet<string> = new Set(DRUM_PAD_PROPERTY_EDIT_ACTIONS);
export function isDrumPadPropertyEditAction(action: string): action is DrumPadPropertyEditAction {
  return DRUM_PAD_PROPERTY_EDIT_ACTION_SET.has(action);
}
const DRUM_LAYER_PROPERTY_EDIT_ACTION_SET: ReadonlySet<string> = new Set(DRUM_LAYER_PROPERTY_EDIT_ACTIONS);
export function isDrumLayerPropertyEditAction(action: string): action is DrumLayerPropertyEditAction {
  return DRUM_LAYER_PROPERTY_EDIT_ACTION_SET.has(action);
}
