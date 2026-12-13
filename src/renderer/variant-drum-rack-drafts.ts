// Draft model for the property edits of one recorded Drum Rack pad or velocity layer.
//
// Each row of DRUM_PAD_PROPERTY_DRAFTS and DRUM_LAYER_PROPERTY_DRAFTS was a copied capture, context and request trio in
// variant-dialog-model.ts that differed only in these values. The capture and request functions below were generated
// from one of those copies (pad tuning, layer tuning), so the checks, their order and their messages are unchanged: the
// pad note, layer position and value are parsed before the stale check, and a value that does not parse throws the
// schema's own error, as the copies did.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import {
  HumanVariantDeviceBypassEditContextSchema,
  HumanVariantDeviceOriginalSchema,
  HumanVariantDrumLayerIndexSchema,
  HumanVariantDrumLayerOriginalSchema,
  HumanVariantDrumPadNoteSchema,
  HumanVariantDrumPadOriginalSchema,
  HumanVariantRequestSchema,
  HumanVariantDrumLayerGainSchema,
  HumanVariantDrumLayerNameSchema,
  HumanVariantDrumLayerTuneSchema,
  HumanVariantDrumPadChokeSchema,
  HumanVariantDrumPadGainSchema,
  HumanVariantDrumPadTuneSchema,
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
  type HumanVariantDrumLayerOriginal,
  type HumanVariantDrumPadOriginal,
  type HumanVariantRequest,
} from '../common/human-variants';
import { variantDeviceBypassEditDraftContext, type VariantDeviceBypassEditDraftCapture } from './variant-dialog-model';
import { validVariantName, type VariantReview } from './variant-review';

type Device = HumanVariantDeviceOriginal;
type Pad = HumanVariantDrumPadOriginal;
type Layer = HumanVariantDrumLayerOriginal;
interface Spec<S extends z.ZodTypeAny, Target, Valid> {
  /** The request key carrying the captured device context. */
  expectedKey: string;
  /** The request key carrying the value. */
  valueKey: string;
  schema: S;
  /** The recorded value: what the capture probes and what the unchanged check compares. */
  original(target: Target): z.infer<S>;
  /** Whether the value keeps the pad and its layers within the canonical limits. */
  valid: Valid;
  /** Thrown when the captured originals no longer match the comparison. */
  stale: string;
  /** Thrown when the value equals the recorded one. */
  unchanged: string;
  /** Thrown when the value is outside the canonical limits. */
  invalid: string;
}
interface PadSpec<S extends z.ZodTypeAny> extends Spec<S, Pad, (device: Device, padNote: number, next: z.infer<S>) => boolean> {
  /** Whether the recorded pad on its owner may be edited. */
  eligible(context: HumanVariantDeviceBypassEditContext, device: Device, padNote: number): boolean;
}
interface LayerSpec<S extends z.ZodTypeAny> extends Spec<S, Layer, (device: Device, padNote: number, layerIndex: number, next: z.infer<S>) => boolean> {
  /** Whether the recorded velocity layer on its owner may be edited. */
  eligible(context: HumanVariantDeviceBypassEditContext, device: Device, padNote: number, layerIndex: number): boolean;
}
const padSpec = <S extends z.ZodTypeAny>(value: PadSpec<S>) => value;
const layerSpec = <S extends z.ZodTypeAny>(value: LayerSpec<S>) => value;

export const DRUM_PAD_PROPERTY_DRAFTS = {
  'edit-drum-pad-tune': padSpec({ expectedKey: 'expectedDrumPadTuneEdit', valueKey: 'tuneSemitones', schema: HumanVariantDrumPadTuneSchema, eligible: isHumanVariantDrumPadTuneEditEligible,
    original: pad => pad.tuneSemitones ?? 0,
    valid: (device, padNote, next) => isHumanVariantDrumPadTuneValid(device, padNote, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note before editing its tuning.',
    unchanged: 'Change the recorded Drum Rack pad tuning before submitting this edit.',
    invalid: 'Keep pad tuning and every pad plus layer tuning within -48 to 48 semitones.' }),
  'edit-drum-pad-choke': padSpec({ expectedKey: 'expectedDrumPadChokeEdit', valueKey: 'chokeGroup', schema: HumanVariantDrumPadChokeSchema, eligible: isHumanVariantDrumPadChokeEditEligible,
    original: pad => pad.chokeGroup ?? 0,
    valid: (device, padNote, next) => isHumanVariantDrumPadChokeValid(device, padNote, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note before editing its choke group.',
    unchanged: 'Change the recorded Drum Rack pad choke group before submitting this edit.',
    invalid: 'Keep the pad choke group an integer from 0 through 16.' }),
  'edit-drum-pad-gain': padSpec({ expectedKey: 'expectedDrumPadGainEdit', valueKey: 'gainDb', schema: HumanVariantDrumPadGainSchema, eligible: isHumanVariantDrumPadGainEditEligible,
    original: pad => pad.gainDb ?? 0,
    valid: (device, padNote, next) => isHumanVariantDrumPadGainValid(device, padNote, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note before editing its gain.',
    unchanged: 'Change the recorded Drum Rack pad gain before submitting this edit.',
    invalid: 'Keep the pad gain within the canonical limits from -48 to 12 dB.' }),
};
export type DrumPadDraftAction = keyof typeof DRUM_PAD_PROPERTY_DRAFTS;
export const DRUM_LAYER_PROPERTY_DRAFTS = {
  'edit-drum-layer-name': layerSpec({ expectedKey: 'expectedDrumLayerNameEdit', valueKey: 'name', schema: HumanVariantDrumLayerNameSchema, eligible: isHumanVariantDrumLayerNameEditEligible,
    original: layer => layer.name ?? '',
    valid: (device, padNote, layerIndex, next) => isHumanVariantDrumLayerNameValid(device, padNote, layerIndex, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its name.',
    unchanged: 'Change the recorded Drum Rack velocity-layer name before submitting this edit.',
    invalid: 'Use a layer name of at most 80 characters with non-whitespace text, or exact empty text to clear the name.' }),
  'edit-drum-layer-tune': layerSpec({ expectedKey: 'expectedDrumLayerTuneEdit', valueKey: 'tuneSemitones', schema: HumanVariantDrumLayerTuneSchema, eligible: isHumanVariantDrumLayerTuneEditEligible,
    original: layer => layer.tuneSemitones ?? 0,
    valid: (device, padNote, layerIndex, next) => isHumanVariantDrumLayerTuneValid(device, padNote, layerIndex, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its tuning.',
    unchanged: 'Change the recorded Drum Rack velocity-layer tuning before submitting this edit.',
    invalid: 'Keep the velocity-layer tuning within the canonical limits from -48 to 48 semitones and every pad plus layer tuning sum within ±48.' }),
  'edit-drum-layer-gain': layerSpec({ expectedKey: 'expectedDrumLayerGainEdit', valueKey: 'gainDb', schema: HumanVariantDrumLayerGainSchema, eligible: isHumanVariantDrumLayerGainEditEligible,
    original: layer => layer.gainDb ?? 0,
    valid: (device, padNote, layerIndex, next) => isHumanVariantDrumLayerGainValid(device, padNote, layerIndex, next),
    stale: 'Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its gain.',
    unchanged: 'Change the recorded Drum Rack velocity-layer gain before submitting this edit.',
    invalid: 'Keep the velocity-layer gain within the canonical limits from -48 to 12 dB.' }),
};
export type DrumLayerDraftAction = keyof typeof DRUM_LAYER_PROPERTY_DRAFTS;

/** The table entries as the shared steps read them. */
interface LooseSpec {
  expectedKey: string; valueKey: string; stale: string; unchanged: string; invalid: string;
  schema: { parse(value: unknown): unknown };
}
interface LoosePadSpec extends LooseSpec {
  eligible(context: HumanVariantDeviceBypassEditContext, device: Device, padNote: number): boolean;
  original(pad: Pad): unknown;
  valid(device: Device, padNote: number, next: unknown): boolean;
}
interface LooseLayerSpec extends LooseSpec {
  eligible(context: HumanVariantDeviceBypassEditContext, device: Device, padNote: number, layerIndex: number): boolean;
  original(layer: Layer): unknown;
  valid(device: Device, padNote: number, layerIndex: number, next: unknown): boolean;
}
export type DrumPadDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal };
function parsedDrumPadRequest(action: DrumPadDraftAction, spec: LoosePadSpec, review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, value: unknown): Record<string, any> {
  return HumanVariantRequestSchema.parse({ action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, [spec.expectedKey]: context, expectedDevice: device, padNote, expectedPad: pad, [spec.valueKey]: value }) as Record<string, any>;
}
export function captureDrumPadDraft(action: DrumPadDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number): DrumPadDraftCapture {
  const spec = DRUM_PAD_PROPERTY_DRAFTS[action] as unknown as LoosePadSpec;
  const context = variantDeviceBypassEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !spec.eligible(context, device, padNote)) throw new Error('Choose one original configured Drum Rack and recorded pad note on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, request = parsedDrumPadRequest(action, spec, review, context, device, padNote, pad, spec.original(pad));
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request[spec.expectedKey]) } },
    context: structuredClone(request[spec.expectedKey]), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), projectName: project.name, variantName: variant.name };
}
export function drumPadEditRequest<A extends DrumPadDraftAction>(action: A, captured: DrumPadDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: unknown): Extract<HumanVariantRequest, { action: A }> {
  const spec = DRUM_PAD_PROPERTY_DRAFTS[action] as unknown as LoosePadSpec;
  const context = variantDeviceBypassEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device && device.drumRack?.pads.find(pad => pad.note === padNote), next = spec.schema.parse(value);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !device || !pad || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !spec.eligible(context, device, padNote)) throw new Error(spec.stale);
  if (spec.original(pad) === next) throw new Error(spec.unchanged);
  if (!spec.valid(device, padNote, next)) throw new Error(spec.invalid);
  const request = parsedDrumPadRequest(action, spec, captured.review, context, device, padNote, pad, next);
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    [spec.expectedKey]: structuredClone(request[spec.expectedKey]), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad) } as Extract<HumanVariantRequest, { action: A }>;
}
export type DrumLayerDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal; layerIndex: number; layer: HumanVariantDrumLayerOriginal };
function parsedDrumLayerRequest(action: DrumLayerDraftAction, spec: LooseLayerSpec, review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layerIndex: number, layer: HumanVariantDrumLayerOriginal, value: unknown): Record<string, any> {
  return HumanVariantRequestSchema.parse({ action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, [spec.expectedKey]: context, expectedDevice: device, padNote, expectedPad: pad, layerIndex, expectedLayer: layer, [spec.valueKey]: value }) as Record<string, any>;
}
export function captureDrumLayerDraft(action: DrumLayerDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number, layerIndex: number): DrumLayerDraftCapture {
  const spec = DRUM_LAYER_PROPERTY_DRAFTS[action] as unknown as LooseLayerSpec;
  const context = variantDeviceBypassEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !spec.eligible(context, device, padNote, layerIndex)) throw new Error('Choose one original configured Drum Rack and recorded pad note and velocity-layer position on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, layer = pad.velocityLayers![layerIndex], request = parsedDrumLayerRequest(action, spec, review, context, device, padNote, pad, layerIndex, layer, spec.original(layer));
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request[spec.expectedKey]) } },
    context: structuredClone(request[spec.expectedKey]), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), layerIndex: request.layerIndex, layer: structuredClone(request.expectedLayer), projectName: project.name, variantName: variant.name };
}
export function drumLayerEditRequest<A extends DrumLayerDraftAction>(action: A, captured: DrumLayerDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: unknown): Extract<HumanVariantRequest, { action: A }> {
  const spec = DRUM_LAYER_PROPERTY_DRAFTS[action] as unknown as LooseLayerSpec;
  const context = variantDeviceBypassEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), originalLayer = HumanVariantDrumLayerOriginalSchema.safeParse(captured.layer);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device ? device.drumRack?.pads.find(pad => pad.note === padNote) : undefined, layerIndex = HumanVariantDrumLayerIndexSchema.parse(captured.layerIndex), layer = pad?.velocityLayers?.[layerIndex], next = spec.schema.parse(value);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !originalLayer.success || !device || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(originalLayer.data) || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !spec.eligible(context, device, padNote, layerIndex)) throw new Error(spec.stale);
  if (spec.original(layer) === next) throw new Error(spec.unchanged);
  if (!spec.valid(device, padNote, layerIndex, next)) throw new Error(spec.invalid);
  const request = parsedDrumLayerRequest(action, spec, captured.review, context, device, padNote, pad, layerIndex, layer, next);
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    [spec.expectedKey]: structuredClone(request[spec.expectedKey]), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedLayer: structuredClone(request.expectedLayer) } as Extract<HumanVariantRequest, { action: A }>;
}
