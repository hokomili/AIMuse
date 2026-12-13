// Draft model for the property edits of one recorded Sampler key-zone slot.
//
// Each row of SAMPLER_ZONE_PROPERTY_DRAFTS was a copied capture, context and request trio in variant-dialog-model.ts
// that differed only in these values. captureSamplerZoneDraft and samplerZoneEditRequest hold the shared steps, so the
// checks, their order and their messages are unchanged. Unlike the SFX drafts, the slot index and the value are parsed
// before the stale check, and a value that does not parse throws the schema's own error, as the copies did.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import {
  HumanVariantDeviceBypassEditContextSchema,
  HumanVariantDeviceOriginalSchema,
  HumanVariantRequestSchema,
  HumanVariantSamplerKeyZoneOriginalSchema,
  HumanVariantSamplerRootNoteSchema,
  HumanVariantSamplerZoneAttackSchema,
  HumanVariantSamplerZoneDecaySchema,
  HumanVariantSamplerZoneEnvelopeModeSchema,
  HumanVariantSamplerZoneGainSchema,
  HumanVariantSamplerZoneIndexSchema,
  HumanVariantSamplerZoneLoopSchema,
  HumanVariantSamplerZoneLowerKeySchema,
  HumanVariantSamplerZoneLowerVelocitySchema,
  HumanVariantSamplerZoneNameSchema,
  HumanVariantSamplerZoneReleaseSchema,
  HumanVariantSamplerZoneReverseSchema,
  HumanVariantSamplerZoneSustainSchema,
  HumanVariantSamplerZoneTuneSchema,
  HumanVariantSamplerZoneUpperKeySchema,
  HumanVariantSamplerZoneUpperVelocitySchema,
  isHumanVariantSamplerZoneAttackEditEligible,
  isHumanVariantSamplerZoneAttackValid,
  isHumanVariantSamplerZoneDecayEditEligible,
  isHumanVariantSamplerZoneDecayValid,
  isHumanVariantSamplerZoneEnvelopeModeEditEligible,
  isHumanVariantSamplerZoneEnvelopeModeValid,
  isHumanVariantSamplerZoneGainEditEligible,
  isHumanVariantSamplerZoneGainValid,
  isHumanVariantSamplerZoneLoopEditEligible,
  isHumanVariantSamplerZoneLoopValid,
  isHumanVariantSamplerZoneLowerKeyEditEligible,
  isHumanVariantSamplerZoneLowerKeyValid,
  isHumanVariantSamplerZoneLowerVelocityEditEligible,
  isHumanVariantSamplerZoneLowerVelocityValid,
  isHumanVariantSamplerZoneNameEditEligible,
  isHumanVariantSamplerZoneNameValid,
  isHumanVariantSamplerZoneReleaseEditEligible,
  isHumanVariantSamplerZoneReleaseValid,
  isHumanVariantSamplerZoneReverseEditEligible,
  isHumanVariantSamplerZoneReverseValid,
  isHumanVariantSamplerZoneRootNoteEditEligible,
  isHumanVariantSamplerZoneRootNoteValid,
  isHumanVariantSamplerZoneSustainEditEligible,
  isHumanVariantSamplerZoneSustainValid,
  isHumanVariantSamplerZoneTuneEditEligible,
  isHumanVariantSamplerZoneTuneValid,
  isHumanVariantSamplerZoneUpperKeyEditEligible,
  isHumanVariantSamplerZoneUpperKeyValid,
  isHumanVariantSamplerZoneUpperVelocityEditEligible,
  isHumanVariantSamplerZoneUpperVelocityValid,
  type HumanVariantDeviceBypassEditContext,
  type HumanVariantDeviceOriginal,
  type HumanVariantRequest,
  type HumanVariantSamplerKeyZoneOriginal,
} from '../common/human-variants';
import { variantDeviceBypassEditDraftContext, type VariantDeviceBypassEditDraftCapture } from './variant-dialog-model';
import { validVariantName, type VariantReview } from './variant-review';

export type SamplerZoneDraftCapture = VariantDeviceBypassEditDraftCapture & { zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
type Context = HumanVariantDeviceBypassEditContext;
type Device = HumanVariantDeviceOriginal;
type Zone = HumanVariantSamplerKeyZoneOriginal;
interface Spec<S extends z.ZodTypeAny> {
  /** The request key carrying the captured device context. */
  expectedKey: string;
  /** The request key carrying the value. */
  valueKey: string;
  schema: S;
  /** Whether the captured key-zone slot on its owner may be edited. */
  eligible(context: Context, device: Device, zoneIndex: number): boolean;
  /** The slot's recorded value, which the unchanged check compares; an absent optional value is undefined, which no value equals. */
  original(zone: Zone): z.infer<S> | undefined;
  /** The value the capture probes to check that a complete request parses; the recorded value when absent. */
  probe?(zone: Zone): z.infer<S>;
  /** Whether the value keeps the slot within the canonical limits. */
  valid(device: Device, zoneIndex: number, zone: Zone, next: z.infer<S>): boolean;
  /** Thrown when the captured originals no longer match the comparison. */
  stale: string;
  /** Thrown when the value equals the recorded one. */
  unchanged: string;
  /** Thrown when the value is outside the canonical limits. */
  invalid: string;
}
const spec = <S extends z.ZodTypeAny>(value: Spec<S>) => value;

export const SAMPLER_ZONE_PROPERTY_DRAFTS = {
  'edit-sampler-zone-root-note': spec({ expectedKey: 'expectedSamplerZoneRootNoteEdit', valueKey: 'rootNote', schema: HumanVariantSamplerRootNoteSchema, eligible: isHumanVariantSamplerZoneRootNoteEditEligible,
    original: zone => zone.rootNote,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneRootNoteValid(zone, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its root MIDI note.',
    unchanged: 'Change the recorded Sampler key-zone root MIDI note before submitting this edit.',
    invalid: 'Keep the saved key range and tuning within the canonical limits for this root MIDI note.' }),
  'edit-sampler-zone-tune': spec({ expectedKey: 'expectedSamplerZoneTuneEdit', valueKey: 'tuneSemitones', schema: HumanVariantSamplerZoneTuneSchema, eligible: isHumanVariantSamplerZoneTuneEditEligible,
    original: zone => zone.tuneSemitones ?? 0,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneTuneValid(zone, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its tuning.',
    unchanged: 'Change the recorded Sampler key-zone tuning before submitting this edit.',
    invalid: 'Keep the tuning within the canonical limits for the saved root and keys.' }),
  'edit-sampler-zone-gain': spec({ expectedKey: 'expectedSamplerZoneGainEdit', valueKey: 'gainDb', schema: HumanVariantSamplerZoneGainSchema, eligible: isHumanVariantSamplerZoneGainEditEligible,
    original: zone => zone.gainDb ?? 0,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneGainValid(zone, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its gain.',
    unchanged: 'Change the recorded Sampler key-zone gain before submitting this edit.',
    invalid: 'Keep the zone gain within the canonical limits from -48 to 12 dB.' }),
  'edit-sampler-zone-lower-velocity': spec({ expectedKey: 'expectedSamplerZoneLowerVelocityEdit', valueKey: 'lowerVelocity', schema: HumanVariantSamplerZoneLowerVelocitySchema, eligible: isHumanVariantSamplerZoneLowerVelocityEditEligible,
    original: zone => zone.lowerVelocity ?? 0,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneLowerVelocityValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its lower velocity.',
    unchanged: 'Change the recorded Sampler key-zone lower velocity before submitting this edit.',
    invalid: 'Keep the lower velocity from 0 through 1, below the saved upper bound and disjoint from overlapping key-zone velocity bands.' }),
  'edit-sampler-zone-upper-velocity': spec({ expectedKey: 'expectedSamplerZoneUpperVelocityEdit', valueKey: 'upperVelocity', schema: HumanVariantSamplerZoneUpperVelocitySchema, eligible: isHumanVariantSamplerZoneUpperVelocityEditEligible,
    original: zone => zone.upperVelocity ?? 1,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneUpperVelocityValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its upper velocity.',
    unchanged: 'Change the recorded Sampler key-zone upper velocity before submitting this edit.',
    invalid: 'Keep the upper velocity from 0 through 1, above the saved lower bound and disjoint from overlapping key-zone velocity bands.' }),
  'edit-sampler-zone-lower-key': spec({ expectedKey: 'expectedSamplerZoneLowerKeyEdit', valueKey: 'lowerKey', schema: HumanVariantSamplerZoneLowerKeySchema, eligible: isHumanVariantSamplerZoneLowerKeyEditEligible,
    original: zone => zone.lowerKey,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneLowerKeyValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its lower MIDI key.',
    unchanged: 'Change the recorded Sampler key-zone lower MIDI key before submitting this edit.',
    invalid: 'Choose a changed integer lower MIDI key from 0 through 127 within the saved upper key and root/tuning limits, keeping Sampler key/velocity bands disjoint.' }),
  'edit-sampler-zone-upper-key': spec({ expectedKey: 'expectedSamplerZoneUpperKeyEdit', valueKey: 'upperKey', schema: HumanVariantSamplerZoneUpperKeySchema, eligible: isHumanVariantSamplerZoneUpperKeyEditEligible,
    original: zone => zone.upperKey,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneUpperKeyValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its upper MIDI key.',
    unchanged: 'Change the recorded Sampler key-zone upper MIDI key before submitting this edit.',
    invalid: 'Choose a changed integer upper MIDI key from 0 through 127 within the saved lower key and root/tuning limits, keeping Sampler key/velocity bands disjoint.' }),
  'edit-sampler-zone-name': spec({ expectedKey: 'expectedSamplerZoneNameEdit', valueKey: 'name', schema: HumanVariantSamplerZoneNameSchema, eligible: isHumanVariantSamplerZoneNameEditEligible,
    original: zone => zone.name ?? '',
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneNameValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its name.',
    unchanged: 'Change the recorded Sampler key-zone name before submitting this edit.',
    invalid: 'Choose a changed zone name of at most 80 characters containing non-whitespace text, or empty text to clear the name.' }),
  'edit-sampler-zone-envelope-mode': spec({ expectedKey: 'expectedSamplerZoneEnvelopeModeEdit', valueKey: 'mode', schema: HumanVariantSamplerZoneEnvelopeModeSchema, eligible: isHumanVariantSamplerZoneEnvelopeModeEditEligible,
    original: zone => zone.envelope ? 'zone' : 'shared',
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneEnvelopeModeValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its envelope mode.',
    unchanged: 'Change the recorded Sampler key-zone envelope mode before submitting this edit.',
    invalid: 'Choose Shared or Zone envelope mode with valid captured attack (0–5 seconds) and release (0–10 seconds).' }),
  'edit-sampler-zone-attack': spec({ expectedKey: 'expectedSamplerZoneAttackEdit', valueKey: 'attackSeconds', schema: HumanVariantSamplerZoneAttackSchema, eligible: isHumanVariantSamplerZoneAttackEditEligible,
    original: zone => zone.envelope!.attackSeconds,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneAttackValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its attack.',
    unchanged: 'Change the recorded Sampler key-zone attack before submitting this edit.',
    invalid: 'Keep the zone attack within the canonical limits from 0 to 5 seconds.' }),
  'edit-sampler-zone-release': spec({ expectedKey: 'expectedSamplerZoneReleaseEdit', valueKey: 'releaseSeconds', schema: HumanVariantSamplerZoneReleaseSchema, eligible: isHumanVariantSamplerZoneReleaseEditEligible,
    original: zone => zone.envelope!.releaseSeconds,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneReleaseValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its release.',
    unchanged: 'Change the recorded Sampler key-zone release before submitting this edit.',
    invalid: 'Keep the zone release within the canonical limits from 0 to 10 seconds.' }),
  'edit-sampler-zone-decay': spec({ expectedKey: 'expectedSamplerZoneDecayEdit', valueKey: 'decaySeconds', schema: HumanVariantSamplerZoneDecaySchema, eligible: isHumanVariantSamplerZoneDecayEditEligible,
    original: zone => zone.envelope!.decaySeconds,
    probe: zone => zone.envelope!.decaySeconds ?? 0,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneDecayValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its decay.',
    unchanged: 'Change the recorded Sampler key-zone decay before submitting this edit.',
    invalid: 'Keep the zone decay within the canonical limits from 0 to 10 seconds.' }),
  'edit-sampler-zone-sustain': spec({ expectedKey: 'expectedSamplerZoneSustainEdit', valueKey: 'sustainLevel', schema: HumanVariantSamplerZoneSustainSchema, eligible: isHumanVariantSamplerZoneSustainEditEligible,
    original: zone => zone.envelope!.sustainLevel,
    probe: zone => zone.envelope!.sustainLevel ?? 1,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneSustainValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its sustain.',
    unchanged: 'Change the recorded Sampler key-zone sustain before submitting this edit.',
    invalid: 'Keep the zone sustain within the canonical limits from 0 to 1.' }),
  'edit-sampler-zone-reverse': spec({ expectedKey: 'expectedSamplerZoneReverseEdit', valueKey: 'reverse', schema: HumanVariantSamplerZoneReverseSchema, eligible: isHumanVariantSamplerZoneReverseEditEligible,
    original: zone => zone.reverse ?? false,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneReverseValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its reverse flag.',
    unchanged: 'Change the recorded Sampler key-zone reverse flag before submitting this edit.',
    invalid: 'Keep the complete original Sampler valid when changing the recorded zone reverse flag.' }),
  'edit-sampler-zone-loop': spec({ expectedKey: 'expectedSamplerZoneLoopEdit', valueKey: 'loopEnabled', schema: HumanVariantSamplerZoneLoopSchema, eligible: isHumanVariantSamplerZoneLoopEditEligible,
    original: zone => zone.loopEnabled ?? false,
    valid: (device, zoneIndex, zone, next) => isHumanVariantSamplerZoneLoopValid(device, zoneIndex, next),
    stale: 'Compare again and reload this recorded Sampler key-zone slot before editing its loop flag.',
    unchanged: 'Change the recorded Sampler key-zone loop flag before submitting this edit.',
    invalid: 'Keep the complete original Sampler valid when changing the recorded zone loop flag.' }),
};
export type SamplerZoneDraftAction = keyof typeof SAMPLER_ZONE_PROPERTY_DRAFTS;

/** The table entry as the shared steps read it. */
interface LooseSpec {
  expectedKey: string; valueKey: string; stale: string; unchanged: string; invalid: string;
  schema: { parse(value: unknown): unknown };
  eligible(context: Context, device: Device, zoneIndex: number): boolean;
  original(zone: Zone): unknown;
  probe?(zone: Zone): unknown;
  valid(device: Device, zoneIndex: number, zone: Zone, next: unknown): boolean;
}
function parsedRequest(action: SamplerZoneDraftAction, spec: LooseSpec, review: VariantReview, context: Context, device: Device, zoneIndex: number, zone: Zone, value: unknown): Record<string, any> {
  return HumanVariantRequestSchema.parse({ action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, [spec.expectedKey]: context, expectedDevice: device, zoneIndex, expectedZone: zone, [spec.valueKey]: value }) as Record<string, any>;
}
export function captureSamplerZoneDraft(action: SamplerZoneDraftAction, review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): SamplerZoneDraftCapture {
  const spec = SAMPLER_ZONE_PROPERTY_DRAFTS[action] as unknown as LooseSpec;
  const context = variantDeviceBypassEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !spec.eligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot on its declared owner.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedRequest(action, spec, review, context, device, zoneIndex, zone, (spec.probe ?? spec.original)(zone));
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request[spec.expectedKey]) } },
    context: structuredClone(request[spec.expectedKey]), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex,
    zone: structuredClone(request.expectedZone), projectName: project.name, variantName: variant.name };
}
export function samplerZoneEditRequest<A extends SamplerZoneDraftAction>(action: A, captured: SamplerZoneDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: unknown): Extract<HumanVariantRequest, { action: A }> {
  const spec = SAMPLER_ZONE_PROPERTY_DRAFTS[action] as unknown as LooseSpec;
  const context = variantDeviceBypassEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex], next = spec.schema.parse(value);
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !spec.eligible(context, device, zoneIndex)) throw new Error(spec.stale);
  if (spec.original(zone) === next) throw new Error(spec.unchanged);
  if (!spec.valid(device, zoneIndex, zone, next)) throw new Error(spec.invalid);
  const request = parsedRequest(action, spec, captured.review, context, device, zoneIndex, zone, next);
  return { ...request, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, expectedComparison: { ...request.expectedComparison },
    [spec.expectedKey]: structuredClone(request[spec.expectedKey]), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) } as Extract<HumanVariantRequest, { action: A }>;
}
