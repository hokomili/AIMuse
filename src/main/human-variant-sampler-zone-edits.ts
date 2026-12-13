// Table-driven variant Sampler key-zone property edits.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants that differed only in these values.
// The shared steps live in ProjectService.editHumanVariantSamplerZoneProperty, so the checks, their order, the
// messages, transaction labels and operations stay exactly as they were. The envelope edits (attack, release, decay,
// sustain) checked for a Zone envelope in their slot check; here their eligibility, which requires it, refuses the same
// slots with the same message. The reverse and loop edits also check the slot's WAV source after their guards
// (wavSource). The key-zone edits that need the source context, and the move, removal and reset edits, differ in more
// than data and stay hand-written.
import {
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
} from '../common/human-variants';

export const SAMPLER_ZONE_PROPERTY_EDIT_ACTIONS = [
  'edit-sampler-zone-root-note',
  'edit-sampler-zone-tune',
  'edit-sampler-zone-gain',
  'edit-sampler-zone-lower-velocity',
  'edit-sampler-zone-upper-velocity',
  'edit-sampler-zone-lower-key',
  'edit-sampler-zone-upper-key',
  'edit-sampler-zone-name',
  'edit-sampler-zone-envelope-mode',
  'edit-sampler-zone-attack',
  'edit-sampler-zone-release',
  'edit-sampler-zone-decay',
  'edit-sampler-zone-sustain',
  'edit-sampler-zone-reverse',
  'edit-sampler-zone-loop',
] as const;
export type SamplerZonePropertyEditAction = (typeof SAMPLER_ZONE_PROPERTY_EDIT_ACTIONS)[number];
export type SamplerZonePropertyEditRequest = Extract<HumanVariantRequest, { action: SamplerZonePropertyEditAction }>;

type Context = HumanVariantDeviceBypassEditContext;
type Device = HumanVariantDeviceOriginal;
type Zone = NonNullable<NonNullable<Device['sampler']>['keyZones']>[number];
type RequestOf<A extends SamplerZonePropertyEditAction> = Extract<HumanVariantRequest, { action: A }>;
interface Spec<R> {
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
  /** Whether the captured key-zone slot on its owner may be edited. */
  eligible(context: Context, device: Device, zoneIndex: number): boolean;
  /** Checked in order once the captured slot is found and eligible: the edit is refused with the message when a check holds. */
  guards: readonly (readonly [refuses: (zone: Zone, request: R, device: Device) => boolean, message: string])[];
  /** For an edit that needs the slot's WAV source: thrown when that asset is missing or is not a WAV file. The operation
   * then records the source it was checked against. */
  wavSource?: string;
  /** The edited key-zone slot that replaces the original. */
  zone(original: Zone, request: R, device: Device): Zone;
}
export type SamplerZonePropertyEdit = Spec<SamplerZonePropertyEditRequest>;
const edit = <A extends SamplerZonePropertyEditAction>(_action: A, spec: Spec<RequestOf<A>>) => spec as unknown as SamplerZonePropertyEdit;

export const SAMPLER_ZONE_PROPERTY_EDITS: { readonly [A in SamplerZonePropertyEditAction]: SamplerZonePropertyEdit } = {
  'edit-sampler-zone-root-note': edit('edit-sampler-zone-root-note', {
    operationId: 'human-variant-sampler-zone-root-note-edit', label: 'Edit variant Sampler key-zone root MIDI note: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone root MIDI note.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone root MIDI note.',
    expected: request => request.expectedSamplerZoneRootNoteEdit,
    eligible: isHumanVariantSamplerZoneRootNoteEditEligible,
    guards: [
      [(zone, request) => zone.rootNote === request.rootNote, 'Change the recorded Sampler key-zone root MIDI note before submitting this edit.'],
      [(zone, request) => !isHumanVariantSamplerZoneRootNoteValid(zone, request.rootNote), 'Keep the saved key range and tuning within the canonical limits for this root MIDI note.'],
    ],
    zone: (original, request) => ({ ...original, rootNote: request.rootNote }),
  }),
  'edit-sampler-zone-tune': edit('edit-sampler-zone-tune', {
    operationId: 'human-variant-sampler-zone-tune-edit', label: 'Edit variant Sampler key-zone tuning: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone tuning.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone tuning.',
    expected: request => request.expectedSamplerZoneTuneEdit,
    eligible: isHumanVariantSamplerZoneTuneEditEligible,
    guards: [
      [(zone, request) => (zone.tuneSemitones ?? 0) === request.tuneSemitones, 'Change the recorded Sampler key-zone tuning before submitting this edit.'],
      [(zone, request) => !isHumanVariantSamplerZoneTuneValid(zone, request.tuneSemitones), 'Keep the tuning within the canonical limits for the saved root and keys.'],
    ],
    zone: (original, request) => ({ ...original, tuneSemitones: request.tuneSemitones }),
  }),
  'edit-sampler-zone-gain': edit('edit-sampler-zone-gain', {
    operationId: 'human-variant-sampler-zone-gain-edit', label: 'Edit variant Sampler key-zone gain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone gain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone gain.',
    expected: request => request.expectedSamplerZoneGainEdit,
    eligible: isHumanVariantSamplerZoneGainEditEligible,
    guards: [
      [(zone, request) => (zone.gainDb ?? 0) === request.gainDb, 'Change the recorded Sampler key-zone gain before submitting this edit.'],
      [(zone, request) => !isHumanVariantSamplerZoneGainValid(zone, request.gainDb), 'Keep the zone gain within the canonical limits from -48 to 12 dB.'],
    ],
    zone: (original, request) => ({ ...original, gainDb: request.gainDb }),
  }),
  'edit-sampler-zone-lower-velocity': edit('edit-sampler-zone-lower-velocity', {
    operationId: 'human-variant-sampler-zone-lower-velocity-edit', label: 'Edit variant Sampler key-zone lower velocity: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone lower velocity.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone lower velocity.',
    expected: request => request.expectedSamplerZoneLowerVelocityEdit,
    eligible: isHumanVariantSamplerZoneLowerVelocityEditEligible,
    guards: [
      [(zone, request) => (zone.lowerVelocity ?? 0) === request.lowerVelocity, 'Change the recorded Sampler key-zone lower velocity before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneLowerVelocityValid(device, request.zoneIndex, request.lowerVelocity), 'Keep the lower velocity from 0 through 1, below the saved upper bound and disjoint from overlapping key-zone velocity bands.'],
    ],
    zone: (original, request) => ({ ...original, lowerVelocity: request.lowerVelocity }),
  }),
  'edit-sampler-zone-upper-velocity': edit('edit-sampler-zone-upper-velocity', {
    operationId: 'human-variant-sampler-zone-upper-velocity-edit', label: 'Edit variant Sampler key-zone upper velocity: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone upper velocity.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone upper velocity.',
    expected: request => request.expectedSamplerZoneUpperVelocityEdit,
    eligible: isHumanVariantSamplerZoneUpperVelocityEditEligible,
    guards: [
      [(zone, request) => (zone.upperVelocity ?? 1) === request.upperVelocity, 'Change the recorded Sampler key-zone upper velocity before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneUpperVelocityValid(device, request.zoneIndex, request.upperVelocity), 'Keep the upper velocity from 0 through 1, above the saved lower bound and disjoint from overlapping key-zone velocity bands.'],
    ],
    zone: (original, request) => ({ ...original, upperVelocity: request.upperVelocity }),
  }),
  'edit-sampler-zone-lower-key': edit('edit-sampler-zone-lower-key', {
    operationId: 'human-variant-sampler-zone-lower-key-edit', label: 'Edit variant Sampler key-zone lower MIDI key: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone lower MIDI key.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone lower MIDI key.',
    expected: request => request.expectedSamplerZoneLowerKeyEdit,
    eligible: isHumanVariantSamplerZoneLowerKeyEditEligible,
    guards: [
      [(zone, request) => zone.lowerKey === request.lowerKey, 'Change the recorded Sampler key-zone lower MIDI key before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneLowerKeyValid(device, request.zoneIndex, request.lowerKey), 'Choose a changed integer lower MIDI key from 0 through 127 within the saved upper key and root/tuning limits, keeping Sampler key/velocity bands disjoint.'],
    ],
    zone: (original, request) => ({ ...original, lowerKey: request.lowerKey }),
  }),
  'edit-sampler-zone-upper-key': edit('edit-sampler-zone-upper-key', {
    operationId: 'human-variant-sampler-zone-upper-key-edit', label: 'Edit variant Sampler key-zone upper MIDI key: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone upper MIDI key.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone upper MIDI key.',
    expected: request => request.expectedSamplerZoneUpperKeyEdit,
    eligible: isHumanVariantSamplerZoneUpperKeyEditEligible,
    guards: [
      [(zone, request) => zone.upperKey === request.upperKey, 'Change the recorded Sampler key-zone upper MIDI key before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneUpperKeyValid(device, request.zoneIndex, request.upperKey), 'Choose a changed integer upper MIDI key from 0 through 127 within the saved lower key and root/tuning limits, keeping Sampler key/velocity bands disjoint.'],
    ],
    zone: (original, request) => ({ ...original, upperKey: request.upperKey }),
  }),
  'edit-sampler-zone-name': edit('edit-sampler-zone-name', {
    operationId: 'human-variant-sampler-zone-name-edit', label: 'Edit variant Sampler key-zone name: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone name.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone name.',
    expected: request => request.expectedSamplerZoneNameEdit,
    eligible: isHumanVariantSamplerZoneNameEditEligible,
    guards: [
      [(zone, request) => (zone.name ?? '') === request.name, 'Change the recorded Sampler key-zone name before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneNameValid(device, request.zoneIndex, request.name), 'Choose a changed zone name of at most 80 characters containing non-whitespace text, or empty text to clear the name.'],
    ],
    zone: (original, request) => { const next = { ...original }; if (request.name === '') delete next.name; else next.name = request.name; return next; },
  }),
  'edit-sampler-zone-envelope-mode': edit('edit-sampler-zone-envelope-mode', {
    operationId: 'human-variant-sampler-zone-envelope-mode-edit', label: 'Edit variant Sampler key-zone envelope mode: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone envelope mode.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone envelope mode.',
    expected: request => request.expectedSamplerZoneEnvelopeModeEdit,
    eligible: isHumanVariantSamplerZoneEnvelopeModeEditEligible,
    guards: [
      [(zone, request) => (zone.envelope ? 'zone' : 'shared') === request.mode, 'Change the recorded Sampler key-zone envelope mode before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneEnvelopeModeValid(device, request.zoneIndex, request.mode), 'Choose Shared or Zone envelope mode with valid captured attack (0–5 seconds) and release (0–10 seconds).'],
    ],
    zone: (original, request, device) => { const next = { ...original }; if (request.mode === 'shared') delete next.envelope; else next.envelope = { attackSeconds: device.parameters.attack?.value ?? 0.005, releaseSeconds: device.parameters.release?.value ?? 0.2 }; return next; },
  }),
  'edit-sampler-zone-attack': edit('edit-sampler-zone-attack', {
    operationId: 'human-variant-sampler-zone-attack-edit', label: 'Edit variant Sampler key-zone attack: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone attack.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone attack.',
    expected: request => request.expectedSamplerZoneAttackEdit,
    eligible: isHumanVariantSamplerZoneAttackEditEligible,
    guards: [
      [(zone, request) => zone.envelope!.attackSeconds === request.attackSeconds, 'Change the recorded Sampler key-zone attack before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneAttackValid(device, request.zoneIndex, request.attackSeconds), 'Keep the zone attack within the canonical limits from 0 to 5 seconds.'],
    ],
    zone: (original, request) => ({ ...original, envelope: { ...original.envelope!, attackSeconds: request.attackSeconds } }),
  }),
  'edit-sampler-zone-release': edit('edit-sampler-zone-release', {
    operationId: 'human-variant-sampler-zone-release-edit', label: 'Edit variant Sampler key-zone release: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone release.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone release.',
    expected: request => request.expectedSamplerZoneReleaseEdit,
    eligible: isHumanVariantSamplerZoneReleaseEditEligible,
    guards: [
      [(zone, request) => zone.envelope!.releaseSeconds === request.releaseSeconds, 'Change the recorded Sampler key-zone release before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneReleaseValid(device, request.zoneIndex, request.releaseSeconds), 'Keep the zone release within the canonical limits from 0 to 10 seconds.'],
    ],
    zone: (original, request) => ({ ...original, envelope: { ...original.envelope!, releaseSeconds: request.releaseSeconds } }),
  }),
  'edit-sampler-zone-decay': edit('edit-sampler-zone-decay', {
    operationId: 'human-variant-sampler-zone-decay-edit', label: 'Edit variant Sampler key-zone decay: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone decay.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone decay.',
    expected: request => request.expectedSamplerZoneDecayEdit,
    eligible: isHumanVariantSamplerZoneDecayEditEligible,
    guards: [
      [(zone, request) => zone.envelope!.decaySeconds === request.decaySeconds, 'Change the recorded Sampler key-zone decay before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneDecayValid(device, request.zoneIndex, request.decaySeconds), 'Keep the zone decay within the canonical limits from 0 to 10 seconds.'],
    ],
    zone: (original, request) => ({ ...original, envelope: { ...original.envelope!, decaySeconds: request.decaySeconds } }),
  }),
  'edit-sampler-zone-sustain': edit('edit-sampler-zone-sustain', {
    operationId: 'human-variant-sampler-zone-sustain-edit', label: 'Edit variant Sampler key-zone sustain: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone sustain.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone sustain.',
    expected: request => request.expectedSamplerZoneSustainEdit,
    eligible: isHumanVariantSamplerZoneSustainEditEligible,
    guards: [
      [(zone, request) => zone.envelope!.sustainLevel === request.sustainLevel, 'Change the recorded Sampler key-zone sustain before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneSustainValid(device, request.zoneIndex, request.sustainLevel), 'Keep the zone sustain within the canonical limits from 0 to 1.'],
    ],
    zone: (original, request) => ({ ...original, envelope: { ...original.envelope!, sustainLevel: request.sustainLevel } }),
  }),
  'edit-sampler-zone-reverse': edit('edit-sampler-zone-reverse', {
    operationId: 'human-variant-sampler-zone-reverse-edit', label: 'Edit variant Sampler key-zone reverse: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone reverse flag.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone reverse flag.',
    expected: request => request.expectedSamplerZoneReverseEdit,
    eligible: isHumanVariantSamplerZoneReverseEditEligible,
    guards: [
      [(zone, request) => (zone.reverse ?? false) === request.reverse, 'Change the recorded Sampler key-zone reverse flag before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneReverseValid(device, request.zoneIndex, request.reverse), 'Keep the complete original Sampler valid when changing the recorded zone reverse flag.'],
    ],
    wavSource: 'The captured zone WAV source is unavailable. Compare again before changing its reverse flag.',
    zone: (original, request) => ({ ...original, reverse: request.reverse }),
  }),
  'edit-sampler-zone-loop': edit('edit-sampler-zone-loop', {
    operationId: 'human-variant-sampler-zone-loop-edit', label: 'Edit variant Sampler key-zone loop: ',
    stale: 'Variant comparison changed. Compare the current variant before editing a Sampler key-zone loop flag.',
    changed: 'Variant recorded device content or ownership changed. Compare again before editing a Sampler key-zone loop flag.',
    expected: request => request.expectedSamplerZoneLoopEdit,
    eligible: isHumanVariantSamplerZoneLoopEditEligible,
    guards: [
      [(zone, request) => (zone.loopEnabled ?? false) === request.loopEnabled, 'Change the recorded Sampler key-zone loop flag before submitting this edit.'],
      [(zone, request, device) => !isHumanVariantSamplerZoneLoopValid(device, request.zoneIndex, request.loopEnabled), 'Keep the complete original Sampler valid when changing the recorded zone loop flag.'],
    ],
    wavSource: 'The captured zone WAV source is unavailable. Compare again before changing its loop flag.',
    zone: (original, request) => ({ ...original, loopEnabled: request.loopEnabled }),
  }),
};

const SAMPLER_ZONE_PROPERTY_EDIT_ACTION_SET: ReadonlySet<string> = new Set(SAMPLER_ZONE_PROPERTY_EDIT_ACTIONS);
export function isSamplerZonePropertyEditAction(action: string): action is SamplerZonePropertyEditAction {
  return SAMPLER_ZONE_PROPERTY_EDIT_ACTION_SET.has(action);
}
