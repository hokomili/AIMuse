// Draft model for single-property edits of one variant track, clip, section or marker, chosen from a comparison list.
//
// Every entry of LIST_PROPERTY_DRAFTS was a hand-written trio (options, capture, request) in
// variant-dialog-model.ts that differed only in these values. listPropertyDraft holds the shared steps,
// so the checks, their order and their messages are unchanged.
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { z } from 'zod';
import { HumanVariantRequestSchema, type HumanVariantComparison, type HumanVariantRequest } from '../common/human-variants';
import { HumanVariantClipColorSchema, HumanVariantClipDurationSchema, HumanVariantClipFadeInCurveSchema, HumanVariantClipFadeInSchema, HumanVariantClipFadeOutCurveSchema, HumanVariantClipFadeOutSchema, HumanVariantClipGainSchema, HumanVariantClipLoopLengthSchema, HumanVariantClipLoopSchema, HumanVariantClipMuteSchema, HumanVariantClipNameSchema, HumanVariantClipReverseSchema, HumanVariantClipSourceDurationSchema, HumanVariantClipSourceStartSchema, HumanVariantClipStartSchema, HumanVariantClipStretchModeSchema, HumanVariantClipTransposeSchema, HumanVariantTrackColorSchema, HumanVariantTrackGainSchema, HumanVariantTrackMuteSchema, HumanVariantTrackNameSchema, HumanVariantTrackPanSchema, HumanVariantTrackSoloSchema } from '../common/human-variants';
import { HumanVariantMarkerSchema, HumanVariantSectionSchema } from '../common/human-variants';
import { currentVariantReview, type VariantReview } from './variant-review';

type Entity = 'clip' | 'track' | 'section' | 'marker';
type ExpectedKey<E extends Entity> = `expected${Capitalize<E>}`;

interface Messages { choose: string; incomplete: string; missing: string; stale: string }
const MESSAGES = {
  track: { choose: 'Compare this active variant again before choosing a track.', incomplete: 'Compare again to obtain complete supported variant tracks.', missing: 'Compare this active variant again and choose an existing track.', stale: 'Compare again and reload this track before saving. Your draft is still here.' },
  clip: { choose: 'Compare this active variant again before choosing a clip.', incomplete: 'Compare again to obtain complete supported variant clips.', missing: 'Compare this active variant again and choose an existing clip.', stale: 'Compare again and reload this clip before saving. Your draft is still here.' },
  audioClip: { choose: 'Compare this active variant again before choosing an audio clip.', incomplete: 'Compare again to obtain complete supported variant audio clips.', missing: 'Compare this active variant again and choose an existing audio clip.', stale: 'Compare again and reload this clip before saving. Your draft is still here.' },
  section: { choose: 'Compare this active variant again before choosing a section.', incomplete: 'Compare again to obtain complete supported variant sections.', missing: 'Compare this active variant again and choose an existing section.', stale: 'Compare again and reload this section before saving. Your draft is still here.' },
  marker: { choose: 'Compare this active variant again before choosing a marker.', incomplete: 'Compare again to obtain complete supported variant markers.', missing: 'Compare this active variant again and choose an existing marker.', stale: 'Compare again and reload this marker before saving. Your draft is still here.' },
} as const satisfies Record<string, Messages>;

interface ListPropertySpec<A extends HumanVariantRequest['action'], E extends Entity, S extends z.ZodTypeAny, K extends string> {
  action: A;
  entity: E;
  /** The comparison list holding every editable row. */
  field: keyof HumanVariantComparison;
  schema: S;
  /** The request key carrying the new value. */
  valueKey: K;
  /** A neutral row that checks the review can frame a request before the list is read; sections and markers skip it. */
  probe?(review: VariantReview): z.infer<S>;
  /** A neutral value for framing requests while reading and capturing rows. */
  probeValue: Extract<HumanVariantRequest, { action: A }>[K & keyof Extract<HumanVariantRequest, { action: A }>];
  /** Row fields that must still match the captured row when the request is built. */
  staleFields: readonly (keyof z.infer<S> & string)[];
  messages: Messages;
}
const spec = <A extends HumanVariantRequest['action'], E extends Entity, S extends z.ZodTypeAny, K extends string>(value: ListPropertySpec<A, E, S, K>) => value;
/** A property of the same rows that reuses the base capture and the base request's checks, then sends its own action and value keys. */
const sibling = <B extends { action: HumanVariantRequest['action']; entity: Entity; field: keyof HumanVariantComparison; schema: z.ZodTypeAny; probeValue: unknown; staleFields: readonly string[]; messages: Messages }, A extends HumanVariantRequest['action'], K extends string | readonly string[]>(base: B, action: A, keys: K) =>
  ({ action, entity: base.entity, field: base.field, schema: base.schema, probeValue: base.probeValue, staleFields: base.staleFields, messages: base.messages, reuse: base.action, ...(typeof keys === 'string' ? { valueKey: keys } : { values: keys }) }) as unknown as
    { action: A; entity: B['entity']; field: B['field']; schema: B['schema']; probeValue: B['probeValue']; staleFields: B['staleFields']; messages: Messages; reuse: B['action'] } & (K extends string ? { valueKey: K } : { values: K });

const SECTION_NAME = spec({ action: 'edit-section-name', entity: 'section', field: 'variantSections', schema: HumanVariantSectionSchema, valueKey: 'name',
  probeValue: 'Proposal', staleFields: ['sectionId', 'createdAt', 'revision', 'name', 'color', 'startTick', 'endTick', 'energy', 'prompt'], messages: MESSAGES.section });
const MARKER_NAME = spec({ action: 'edit-marker-name', entity: 'marker', field: 'variantMarkers', schema: HumanVariantMarkerSchema, valueKey: 'name',
  probeValue: 'Proposal', staleFields: ['markerId', 'createdAt', 'revision', 'name', 'color', 'kind', 'tick', 'endTick'], messages: MESSAGES.marker });

export const LIST_PROPERTY_DRAFTS = {
  'edit-track-name': spec({ action: 'edit-track-name', entity: 'track', field: 'variantTrackNames', schema: HumanVariantTrackNameSchema, valueKey: 'name',
    probe: (review): z.input<typeof HumanVariantTrackNameSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal' }), probeValue: 'Proposal',
    staleFields: ['trackId', 'createdAt', 'revision', 'name'], messages: MESSAGES.track }),
  'edit-clip-name': spec({ action: 'edit-clip-name', entity: 'clip', field: 'variantClipNames', schema: HumanVariantClipNameSchema, valueKey: 'name',
    probe: (review): z.input<typeof HumanVariantClipNameSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', kind: 'midi', trackId: 'Context' }), probeValue: 'Proposal',
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-track-color': spec({ action: 'edit-track-color', entity: 'track', field: 'variantTrackColors', schema: HumanVariantTrackColorSchema, valueKey: 'color',
    probe: (review): z.input<typeof HumanVariantTrackColorSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', color: '' }), probeValue: '',
    staleFields: ['trackId', 'createdAt', 'revision', 'name', 'color'], messages: MESSAGES.track }),
  'edit-clip-color': spec({ action: 'edit-clip-color', entity: 'clip', field: 'variantClipColors', schema: HumanVariantClipColorSchema, valueKey: 'color',
    probe: (review): z.input<typeof HumanVariantClipColorSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', color: '', kind: 'midi', trackId: 'Context' }), probeValue: '',
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'color', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-gain': spec({ action: 'edit-clip-gain', entity: 'clip', field: 'variantClipGains', schema: HumanVariantClipGainSchema, valueKey: 'gainDb',
    probe: (review): z.input<typeof HumanVariantClipGainSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', gainDb: 0, kind: 'midi', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'gainDb', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-mute': spec({ action: 'edit-clip-mute', entity: 'clip', field: 'variantClipMutes', schema: HumanVariantClipMuteSchema, valueKey: 'muted',
    probe: (review): z.input<typeof HumanVariantClipMuteSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', muted: false, kind: 'midi', trackId: 'Context' }), probeValue: false,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'muted', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-start': spec({ action: 'edit-clip-start', entity: 'clip', field: 'variantClipStarts', schema: HumanVariantClipStartSchema, valueKey: 'startTick',
    probe: (review): z.input<typeof HumanVariantClipStartSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', startTick: 0, kind: 'midi', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'startTick', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-duration': spec({ action: 'edit-clip-duration', entity: 'clip', field: 'variantClipDurations', schema: HumanVariantClipDurationSchema, valueKey: 'durationTicks',
    probe: (review): z.input<typeof HumanVariantClipDurationSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', durationTicks: 1, kind: 'midi', trackId: 'Context' }), probeValue: 1,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'durationTicks', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-loop': spec({ action: 'edit-clip-loop', entity: 'clip', field: 'variantClipLoops', schema: HumanVariantClipLoopSchema, valueKey: 'loopEnabled',
    probe: (review): z.input<typeof HumanVariantClipLoopSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', loopEnabled: false, kind: 'midi', trackId: 'Context' }), probeValue: false,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'loopEnabled', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-reverse': spec({ action: 'edit-clip-reverse', entity: 'clip', field: 'variantClipReverses', schema: HumanVariantClipReverseSchema, valueKey: 'reverse',
    probe: (review): z.input<typeof HumanVariantClipReverseSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', reverse: false, kind: 'audio', trackId: 'Context' }), probeValue: false,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'reverse', 'kind', 'trackId'], messages: MESSAGES.audioClip }),
  'edit-clip-transpose': spec({ action: 'edit-clip-transpose', entity: 'clip', field: 'variantClipTransposes', schema: HumanVariantClipTransposeSchema, valueKey: 'transposeSemitones',
    probe: (review): z.input<typeof HumanVariantClipTransposeSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', transposeSemitones: 0, kind: 'audio', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'transposeSemitones', 'kind', 'trackId'], messages: MESSAGES.audioClip }),
  'edit-clip-stretch-mode': spec({ action: 'edit-clip-stretch-mode', entity: 'clip', field: 'variantClipStretchModes', schema: HumanVariantClipStretchModeSchema, valueKey: 'stretchMode',
    probe: (review): z.input<typeof HumanVariantClipStretchModeSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', stretchMode: 'repitch', kind: 'audio', trackId: 'Context' }), probeValue: 'repitch',
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'stretchMode', 'kind', 'trackId'], messages: MESSAGES.audioClip }),
  'edit-clip-source-start': spec({ action: 'edit-clip-source-start', entity: 'clip', field: 'variantClipSourceStarts', schema: HumanVariantClipSourceStartSchema, valueKey: 'sourceStartSample',
    probe: (review): z.input<typeof HumanVariantClipSourceStartSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', sourceStartSample: 0, kind: 'audio', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'sourceStartSample', 'kind', 'trackId'], messages: MESSAGES.audioClip }),
  'edit-clip-source-duration': spec({ action: 'edit-clip-source-duration', entity: 'clip', field: 'variantClipSourceDurations', schema: HumanVariantClipSourceDurationSchema, valueKey: 'sourceDurationSamples',
    probe: (review): z.input<typeof HumanVariantClipSourceDurationSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', sourceDurationSamples: 1, kind: 'audio', trackId: 'Context' }), probeValue: 1,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'sourceDurationSamples', 'kind', 'trackId'], messages: MESSAGES.audioClip }),
  'edit-clip-loop-length': spec({ action: 'edit-clip-loop-length', entity: 'clip', field: 'variantClipLoopLengths', schema: HumanVariantClipLoopLengthSchema, valueKey: 'loopLengthTicks',
    probe: (review): z.input<typeof HumanVariantClipLoopLengthSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', loopLengthTicks: 1, kind: 'midi', trackId: 'Context' }), probeValue: 1,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'loopLengthTicks', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-fade-in': spec({ action: 'edit-clip-fade-in', entity: 'clip', field: 'variantClipFadeIns', schema: HumanVariantClipFadeInSchema, valueKey: 'fadeInDurationTicks',
    probe: (review): z.input<typeof HumanVariantClipFadeInSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', fadeInDurationTicks: 0, kind: 'midi', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'fadeInDurationTicks', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-fade-out': spec({ action: 'edit-clip-fade-out', entity: 'clip', field: 'variantClipFadeOuts', schema: HumanVariantClipFadeOutSchema, valueKey: 'fadeOutDurationTicks',
    probe: (review): z.input<typeof HumanVariantClipFadeOutSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', fadeOutDurationTicks: 0, kind: 'midi', trackId: 'Context' }), probeValue: 0,
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'fadeOutDurationTicks', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-fade-out-curve': spec({ action: 'edit-clip-fade-out-curve', entity: 'clip', field: 'variantClipFadeOutCurves', schema: HumanVariantClipFadeOutCurveSchema, valueKey: 'fadeOutCurve',
    probe: (review): z.input<typeof HumanVariantClipFadeOutCurveSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', fadeOutCurve: 'linear', kind: 'midi', trackId: 'Context' }), probeValue: 'linear',
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'fadeOutCurve', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-clip-fade-in-curve': spec({ action: 'edit-clip-fade-in-curve', entity: 'clip', field: 'variantClipFadeInCurves', schema: HumanVariantClipFadeInCurveSchema, valueKey: 'fadeInCurve',
    probe: (review): z.input<typeof HumanVariantClipFadeInCurveSchema> => ({ clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', fadeInCurve: 'linear', kind: 'midi', trackId: 'Context' }), probeValue: 'linear',
    staleFields: ['clipId', 'createdAt', 'revision', 'name', 'fadeInCurve', 'kind', 'trackId'], messages: MESSAGES.clip }),
  'edit-track-gain': spec({ action: 'edit-track-gain', entity: 'track', field: 'variantTrackGains', schema: HumanVariantTrackGainSchema, valueKey: 'gainDb',
    probe: (review): z.input<typeof HumanVariantTrackGainSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', gainDb: 0 }), probeValue: 0,
    staleFields: ['trackId', 'createdAt', 'revision', 'name', 'gainDb'], messages: MESSAGES.track }),
  'edit-track-pan': spec({ action: 'edit-track-pan', entity: 'track', field: 'variantTrackPans', schema: HumanVariantTrackPanSchema, valueKey: 'pan',
    probe: (review): z.input<typeof HumanVariantTrackPanSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', pan: 0 }), probeValue: 0,
    staleFields: ['trackId', 'createdAt', 'revision', 'name', 'pan'], messages: MESSAGES.track }),
  'edit-track-mute': spec({ action: 'edit-track-mute', entity: 'track', field: 'variantTrackMutes', schema: HumanVariantTrackMuteSchema, valueKey: 'mute',
    probe: (review): z.input<typeof HumanVariantTrackMuteSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', mute: false }), probeValue: false,
    staleFields: ['trackId', 'createdAt', 'revision', 'name', 'mute'], messages: MESSAGES.track }),
  'edit-track-solo': spec({ action: 'edit-track-solo', entity: 'track', field: 'variantTrackSolos', schema: HumanVariantTrackSoloSchema, valueKey: 'solo',
    probe: (review): z.input<typeof HumanVariantTrackSoloSchema> => ({ trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', solo: false }), probeValue: false,
    staleFields: ['trackId', 'createdAt', 'revision', 'name', 'solo'], messages: MESSAGES.track }),
  'edit-section-name': SECTION_NAME,
  'edit-marker-name': MARKER_NAME,
  'edit-section-color': sibling(SECTION_NAME, 'edit-section-color', 'color'),
  'edit-section-range': sibling(SECTION_NAME, 'edit-section-range', ['startTick', 'endTick'] as const),
  'edit-section-prompt': sibling(SECTION_NAME, 'edit-section-prompt', 'prompt'),
  'edit-section-energy': sibling(SECTION_NAME, 'edit-section-energy', 'energy'),
  'edit-marker-style': sibling(MARKER_NAME, 'edit-marker-style', ['kind', 'color'] as const),
  'edit-marker-range': sibling(MARKER_NAME, 'edit-marker-range', ['tick', 'endTick'] as const),
};
export type ListPropertyAction = keyof typeof LIST_PROPERTY_DRAFTS;
type Spec<A extends ListPropertyAction> = (typeof LIST_PROPERTY_DRAFTS)[A];
type Request<A extends ListPropertyAction> = Extract<HumanVariantRequest, { action: A }>;
type Row<A extends ListPropertyAction> = z.infer<Spec<A>['schema']>;
type Value<A extends ListPropertyAction> = Spec<A> extends { values: readonly (infer K)[] } ? { [P in K & keyof Request<A>]: Request<A>[P] } : Spec<A> extends { valueKey: infer K } ? Request<A>[K & keyof Request<A>] : never;
type EntityOf<A extends ListPropertyAction> = Spec<A>['entity'];

export type ListPropertyDraftCapture<A extends ListPropertyAction> = { review: VariantReview }
  & { [K in EntityOf<A>]: Row<A> }
  & { [K in ExpectedKey<EntityOf<A>>]: Request<A>[K & keyof Request<A>] }
  & { projectName: string; variantName: string };

export interface ListPropertyDraft<A extends ListPropertyAction> {
  options(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): Row<A>[];
  capture(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, id: string): ListPropertyDraftCapture<A>;
  request(captured: ListPropertyDraftCapture<A>, project: AIMuseProject, variant: Variant | undefined, value: Value<A>): Request<A>;
}

/** The table entry as the shared steps read it: rows are plain records once the schema has parsed them. */
interface LooseSpec {
  action: string; entity: Entity; field: keyof HumanVariantComparison; valueKey?: string; values?: readonly string[]; probeValue: unknown; staleFields: readonly string[]; messages: Messages;
  schema: { safeParse(value: unknown): { success: true; data: Record<string, any> } | { success: false } };
  probe?(review: VariantReview): Record<string, any>;
  reuse?: ListPropertyAction;
}

export function listPropertyDraft<A extends ListPropertyAction>(action: A): ListPropertyDraft<A> {
  const spec = LIST_PROPERTY_DRAFTS[action] as unknown as LooseSpec;
  const idKey = spec.entity + 'Id', expectedKey = 'expected' + spec.entity[0].toUpperCase() + spec.entity.slice(1), messages = spec.messages;
  if (spec.reuse) {
    const base = listPropertyDraft(spec.reuse), probe = (LIST_PROPERTY_DRAFTS[spec.reuse] as unknown as LooseSpec).probeValue;
    const request = (captured: never, project: AIMuseProject, variant: Variant | undefined, value: unknown) => {
      const frame = base.request(captured, project, variant, probe as never) as Record<string, any>;
      const values = spec.values ? Object.fromEntries(spec.values.map(key => [key, (value as Record<string, unknown>)[key]])) : { [spec.valueKey!]: value };
      return HumanVariantRequestSchema.parse({ action: spec.action, expectedProject: frame.expectedProject, expectedVariant: frame.expectedVariant, expectedComparison: frame.expectedComparison, [expectedKey]: frame[expectedKey], ...values });
    };
    return { options: base.options, capture: base.capture, request } as unknown as ListPropertyDraft<A>;
  }
  const frame = (review: VariantReview, row: Record<string, any>, value: unknown) => HumanVariantRequestSchema.parse({ action: spec.action, expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture,
    [expectedKey]: { [idKey]: row[idKey], createdAt: row.createdAt, revision: row.revision }, [spec.valueKey!]: value }) as Record<string, any>;
  const options = (review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): Record<string, any>[] => {
    if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error(messages.choose);
    if (spec.probe) frame(review, spec.probe(review), spec.probeValue);
    const rows: unknown = review.comparison[spec.field];
    if (!Array.isArray(rows)) throw new Error(messages.incomplete);
    const ids = new Set<string>();
    return rows.map(row => {
      const parsed = spec.schema.safeParse(row);
      if (!parsed.success || ids.has(parsed.data[idKey])) throw new Error(messages.incomplete);
      const request = frame(review, parsed.data, spec.probeValue); ids.add(parsed.data[idKey]);
      return { ...parsed.data, ...request[expectedKey] };
    });
  };
  const capture = (review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, id: string) => {
    const rows = options(review, project, variant), row = rows.find(candidate => candidate[idKey] === id);
    if (!row || !review || !variant) throw new Error(messages.missing);
    const request = frame(review, row, spec.probeValue);
    return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, [spec.field]: rows } },
      [spec.entity]: { ...row }, [expectedKey]: { ...request[expectedKey] }, projectName: project.name, variantName: variant.name };
  };
  const request = (captured: Record<string, any>, project: AIMuseProject, variant: Variant | undefined, value: unknown) => {
    const rows = options(captured.review, project, variant), expected = captured[expectedKey];
    const row = expected && rows.find(candidate => candidate[idKey] === expected[idKey]), original = spec.schema.safeParse(captured[spec.entity]);
    if (!row || !original.success || row.createdAt !== expected.createdAt || row.revision !== expected.revision
      || spec.staleFields.some(field => row[field] !== original.data[field])) throw new Error(messages.stale);
    return frame(captured.review, row, value);
  };
  return { options, capture, request } as unknown as ListPropertyDraft<A>;
}
