// Table-driven variant SFX deliverable edits.
//
// Each entry replaces a hand-written branch of ProjectService.manageHumanVariants that differed only in these values.
// The shared steps live in ProjectService.editHumanVariantSfxDeliverable, so the checks, their order, the messages,
// transaction labels and operations stay exactly as they were. The Custom loop range edit reads another context and
// stays hand-written.
import type { HumanVariantRequest, HumanVariantSfxDeliverableOriginal } from '../common/human-variants';

export const SFX_DELIVERABLE_EDIT_ACTIONS = [
  'edit-sfx-deliverable-target-lufs',
  'edit-sfx-deliverable-loop-end-sample',
  'edit-sfx-deliverable-loop-start-sample',
  'edit-sfx-deliverable-seamless-loop',
  'edit-sfx-deliverable-end-tick',
  'edit-sfx-deliverable-start-tick',
  'edit-sfx-deliverable-tags',
  'edit-sfx-deliverable-tail',
  'edit-sfx-deliverable-seed',
  'edit-sfx-deliverable-timing-range',
  'edit-sfx-deliverable-gain-range',
  'edit-sfx-deliverable-pitch-range',
  'edit-sfx-deliverable-naming-template',
  'edit-sfx-deliverable-export-format',
  'edit-sfx-deliverable-variant-count',
  'edit-sfx-deliverable-name',
] as const;
export type SfxDeliverableEditAction = (typeof SFX_DELIVERABLE_EDIT_ACTIONS)[number];
export type SfxDeliverableEditRequest = Extract<HumanVariantRequest, { action: SfxDeliverableEditAction }>;

type Deliverable = HumanVariantSfxDeliverableOriginal;
type RequestOf<A extends SfxDeliverableEditAction> = Extract<HumanVariantRequest, { action: A }>;
interface Spec<R> {
  /** Prefix of the transaction's client operation id. */
  operationId: string;
  /** The transaction label is this prefix followed by the variant name. */
  label: string;
  /** Thrown when the comparison frame no longer matches the project or variant. */
  stale: string;
  /** Thrown when the complete deliverable originals changed in the branch. */
  changed: string;
  /** Checked in order once the captured deliverable is found: the edit is refused with the message when a check holds. */
  guards: readonly (readonly [refuses: (deliverable: Deliverable, request: R) => boolean, message: string])[];
  changes(deliverable: Deliverable, request: R): Record<string, unknown>;
}
export type SfxDeliverableEdit = Spec<SfxDeliverableEditRequest>;
const edit = <A extends SfxDeliverableEditAction>(_action: A, spec: Spec<RequestOf<A>>) => spec as unknown as SfxDeliverableEdit;

export const SFX_DELIVERABLE_EDITS: { readonly [A in SfxDeliverableEditAction]: SfxDeliverableEdit } = {
  'edit-sfx-deliverable-target-lufs': edit('edit-sfx-deliverable-target-lufs', {
    operationId: 'human-variant-sfx-deliverable-target-lufs', label: 'Set variant SFX deliverable target loudness: ',
    stale: 'Variant comparison changed. Compare again before changing the target loudness of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the target loudness of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.targetLufs === request.targetLufs, 'Change the recorded SFX deliverable target loudness before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ targetLufs: request.targetLufs }),
  }),
  'edit-sfx-deliverable-loop-end-sample': edit('edit-sfx-deliverable-loop-end-sample', {
    operationId: 'human-variant-sfx-deliverable-loop-end-sample', label: 'Set variant SFX deliverable Loop end frame: ',
    stale: 'Variant comparison changed. Compare again before changing the Loop end frame of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the Loop end frame of a deliverable.',
    guards: [
      [deliverable => deliverable.loopStartSample === undefined || deliverable.loopEndSample === undefined || !Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample >= deliverable.loopEndSample, 'The recorded SFX deliverable needs complete custom loop bounds before changing its Loop end frame.'],
      [(deliverable, request) => request.loopEndSample <= deliverable.loopStartSample!, 'Use a Loop end frame after the recorded Loop start frame.'],
      [(deliverable, request) => deliverable.loopEndSample === request.loopEndSample, 'Change the recorded SFX deliverable Loop end frame before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ loopStartSample: deliverable.loopStartSample, loopEndSample: request.loopEndSample }),
  }),
  'edit-sfx-deliverable-loop-start-sample': edit('edit-sfx-deliverable-loop-start-sample', {
    operationId: 'human-variant-sfx-deliverable-loop-start-sample', label: 'Set variant SFX deliverable Loop start frame: ',
    stale: 'Variant comparison changed. Compare again before changing the Loop start frame of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the Loop start frame of a deliverable.',
    guards: [
      [deliverable => deliverable.loopStartSample === undefined || deliverable.loopEndSample === undefined || !Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample >= deliverable.loopEndSample, 'The recorded SFX deliverable needs complete custom loop bounds before changing its Loop start frame.'],
      [(deliverable, request) => request.loopStartSample >= deliverable.loopEndSample!, 'Use a Loop start frame before the recorded Loop end frame.'],
      [(deliverable, request) => deliverable.loopStartSample === request.loopStartSample, 'Change the recorded SFX deliverable Loop start frame before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ loopStartSample: request.loopStartSample, loopEndSample: deliverable.loopEndSample }),
  }),
  'edit-sfx-deliverable-seamless-loop': edit('edit-sfx-deliverable-seamless-loop', {
    operationId: 'human-variant-sfx-deliverable-seamless-loop', label: 'Set variant SFX deliverable Seamless loop: ',
    stale: 'Variant comparison changed. Compare again before changing the Seamless loop of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the Seamless loop of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.seamlessLoop === request.seamlessLoop, 'Change the recorded SFX deliverable Seamless loop before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ seamlessLoop: request.seamlessLoop }),
  }),
  'edit-sfx-deliverable-end-tick': edit('edit-sfx-deliverable-end-tick', {
    operationId: 'human-variant-sfx-deliverable-end-tick', label: 'Set variant SFX deliverable End tick: ',
    stale: 'Variant comparison changed. Compare again before changing the End tick of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the End tick of a deliverable.',
    guards: [
      [(deliverable, request) => request.endTick <= deliverable.startTick, 'Use an SFX deliverable End tick after its captured Start tick.'],
      [(deliverable, request) => deliverable.endTick === request.endTick, 'Change the recorded SFX deliverable End tick before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ endTick: request.endTick }),
  }),
  'edit-sfx-deliverable-start-tick': edit('edit-sfx-deliverable-start-tick', {
    operationId: 'human-variant-sfx-deliverable-start-tick', label: 'Set variant SFX deliverable Start tick: ',
    stale: 'Variant comparison changed. Compare again before changing the Start tick of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the Start tick of a deliverable.',
    guards: [
      [(deliverable, request) => request.startTick >= deliverable.endTick, 'Use a Start tick before the recorded SFX deliverable End tick.'],
      [(deliverable, request) => deliverable.startTick === request.startTick, 'Change the recorded SFX deliverable Start tick before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ startTick: request.startTick }),
  }),
  'edit-sfx-deliverable-tags': edit('edit-sfx-deliverable-tags', {
    operationId: 'human-variant-sfx-deliverable-tags', label: 'Set variant SFX deliverable tags: ',
    stale: 'Variant comparison changed. Compare again before changing the tags of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the tags of a deliverable.',
    guards: [
      [(deliverable, request) => JSON.stringify(deliverable.tags) === JSON.stringify(request.tags), 'Change the recorded SFX deliverable tags before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ tags: [...request.tags] }),
  }),
  'edit-sfx-deliverable-tail': edit('edit-sfx-deliverable-tail', {
    operationId: 'human-variant-sfx-deliverable-tail', label: 'Set variant SFX deliverable tail: ',
    stale: 'Variant comparison changed. Compare again before changing the tail of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the tail of a deliverable.',
    guards: [
      [deliverable => deliverable.seamlessLoop, 'Tail editing is unavailable for a seamless-loop deliverable.'],
      [(deliverable, request) => deliverable.tailMilliseconds === request.tailMilliseconds, 'Change the recorded SFX deliverable tail before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ tailMilliseconds: request.tailMilliseconds }),
  }),
  'edit-sfx-deliverable-seed': edit('edit-sfx-deliverable-seed', {
    operationId: 'human-variant-sfx-deliverable-seed', label: 'Set variant SFX deliverable seed: ',
    stale: 'Variant comparison changed. Compare again before changing the seed of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the seed of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.variation.seed === request.seed, 'Change the recorded SFX deliverable seed before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ variation: { ...deliverable.variation, seed: request.seed } }),
  }),
  'edit-sfx-deliverable-timing-range': edit('edit-sfx-deliverable-timing-range', {
    operationId: 'human-variant-sfx-deliverable-timing-range', label: 'Set variant SFX deliverable timing range: ',
    stale: 'Variant comparison changed. Compare again before changing the timing range of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the timing range of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.variation.timingRangeMilliseconds === request.timingRangeMilliseconds, 'Change the recorded SFX deliverable timing range before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ variation: { ...deliverable.variation, timingRangeMilliseconds: request.timingRangeMilliseconds } }),
  }),
  'edit-sfx-deliverable-gain-range': edit('edit-sfx-deliverable-gain-range', {
    operationId: 'human-variant-sfx-deliverable-gain-range', label: 'Set variant SFX deliverable gain range: ',
    stale: 'Variant comparison changed. Compare again before changing the gain range of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the gain range of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.variation.gainRangeDb === request.gainRangeDb, 'Change the recorded SFX deliverable gain range before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ variation: { ...deliverable.variation, gainRangeDb: request.gainRangeDb } }),
  }),
  'edit-sfx-deliverable-pitch-range': edit('edit-sfx-deliverable-pitch-range', {
    operationId: 'human-variant-sfx-deliverable-pitch-range', label: 'Set variant SFX deliverable pitch range: ',
    stale: 'Variant comparison changed. Compare again before changing the pitch range of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the pitch range of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.variation.pitchRangeSemitones === request.pitchRangeSemitones, 'Change the recorded SFX deliverable pitch range before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ variation: { ...deliverable.variation, pitchRangeSemitones: request.pitchRangeSemitones } }),
  }),
  'edit-sfx-deliverable-naming-template': edit('edit-sfx-deliverable-naming-template', {
    operationId: 'human-variant-sfx-deliverable-naming-template', label: 'Set variant SFX deliverable naming template: ',
    stale: 'Variant comparison changed. Compare again before changing the naming template of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the naming template of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.namingTemplate === request.namingTemplate, 'Change the recorded SFX deliverable naming template before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ namingTemplate: request.namingTemplate }),
  }),
  'edit-sfx-deliverable-export-format': edit('edit-sfx-deliverable-export-format', {
    operationId: 'human-variant-sfx-deliverable-export-format', label: 'Set variant SFX deliverable export format: ',
    stale: 'Variant comparison changed. Compare again before changing the export format of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the export format of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.exportFormat === request.exportFormat, 'Change the recorded SFX deliverable export format before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ exportFormat: request.exportFormat }),
  }),
  'edit-sfx-deliverable-variant-count': edit('edit-sfx-deliverable-variant-count', {
    operationId: 'human-variant-sfx-deliverable-variant-count', label: 'Set variant SFX deliverable variation count: ',
    stale: 'Variant comparison changed. Compare again before changing the variation count of the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before changing the variation count of a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.variantCount === request.variantCount, 'Change the recorded SFX deliverable variation count before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ variantCount: request.variantCount }),
  }),
  'edit-sfx-deliverable-name': edit('edit-sfx-deliverable-name', {
    operationId: 'human-variant-sfx-deliverable-name', label: 'Rename variant SFX deliverable: ',
    stale: 'Variant comparison changed. Compare again before renaming the recorded SFX deliverable.',
    changed: 'Variant complete SFX deliverable originals changed. Compare again before renaming a deliverable.',
    guards: [
      [(deliverable, request) => deliverable.name === request.name, 'Change the recorded SFX deliverable name before submitting this edit.'],
    ],
    changes: (deliverable, request) => ({ name: request.name }),
  }),
};

const SFX_DELIVERABLE_EDIT_ACTION_SET: ReadonlySet<string> = new Set(SFX_DELIVERABLE_EDIT_ACTIONS);
export function isSfxDeliverableEditAction(action: string): action is SfxDeliverableEditAction {
  return SFX_DELIVERABLE_EDIT_ACTION_SET.has(action);
}
