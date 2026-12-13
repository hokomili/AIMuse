import { HumanVariantMidiGrooveContextSchema, HumanVariantMidiGrooveOriginalSchema, HumanVariantMidiGrooveScopeSchema, HumanVariantMidiGrooveSettingsSchema, isHumanVariantMidiGrooveEligible, humanVariantMidiGroovePreview, type HumanVariantMidiGrooveContext, type HumanVariantMidiGrooveOriginal, type HumanVariantMidiGrooveScope, type HumanVariantMidiGrooveSettings } from '../common/human-variants';
import type { AIMuseProject, ProjectSettings, Variant } from '@aimuse/core';
import { VariantComparisonCaptureSchema } from '../common/variant-comparison';
import { HumanVariantAutomationPointLaneCopyContextSchema, HumanVariantAutomationPointLaneCopyPointIdsSchema, isHumanVariantAutomationPointLaneCopyEligible, humanVariantAutomationPointLaneCopyPreview, type HumanVariantAutomationPointLaneCopyContext } from '../common/human-variants';
import { HumanVariantAutomationPointGroupScaleContextSchema, HumanVariantAutomationPointGroupScalePointIdsSchema, isHumanVariantAutomationPointGroupScaleEligible, humanVariantAutomationPointGroupScaleRange, humanVariantAutomationPointGroupScalePreview, type HumanVariantAutomationPointGroupScaleContext, type HumanVariantAutomationPointGroupScaleSettings } from '../common/human-variants';
import { HumanVariantAutomationPointGroupDuplicationContextSchema, HumanVariantAutomationPointGroupDuplicationPointIdsSchema, isHumanVariantAutomationPointGroupDuplicationEligible, humanVariantAutomationPointGroupDuplicationPreview, type HumanVariantAutomationPointGroupDuplicationContext } from '../common/human-variants';
import { HumanVariantAutomationPointGroupPropertyContextSchema, HumanVariantAutomationPointGroupPropertyPointIdsSchema, isHumanVariantAutomationPointGroupPropertyEligible, humanVariantAutomationPointGroupPropertyPreview, type HumanVariantAutomationPointGroupPropertyContext, type HumanVariantAutomationPointGroupPropertyChange, HumanVariantAutomationPointGroupMoveContextSchema, HumanVariantAutomationPointGroupMovePointIdsSchema, isHumanVariantAutomationPointGroupMoveEligible, humanVariantAutomationPointGroupMovePreview, type HumanVariantAutomationPointGroupMoveContext, HumanVariantAutomationPointGroupRemovalContextSchema, HumanVariantAutomationPointGroupRemovalPointIdsSchema, isHumanVariantAutomationPointGroupRemovalEligible, humanVariantAutomationPointGroupRemovalPreview, type HumanVariantAutomationPointGroupRemovalContext, HumanVariantMidiNoteGroupPropertyContextSchema, HumanVariantMidiNoteGroupPropertyOriginalSchema, HumanVariantMidiNoteGroupPropertyNoteIdsSchema, HumanVariantMidiNoteGroupPropertyPrimaryIdSchema, HumanVariantMidiNoteGroupPropertyChangeSchema, isHumanVariantMidiNoteGroupPropertyEligible, humanVariantMidiNoteGroupPropertyPreview, type HumanVariantMidiNoteGroupPropertyContext, type HumanVariantMidiNoteGroupPropertyOriginal, type HumanVariantMidiNoteGroupPropertyChange, HumanVariantMidiNotePhraseDuplicationContextSchema, HumanVariantMidiNotePhraseDuplicationOriginalSchema, HumanVariantMidiNotePhraseDuplicationNoteIdsSchema, isHumanVariantMidiNotePhraseDuplicationEligible, isHumanVariantMidiNotePhraseDuplicationDestinationValid, type HumanVariantMidiNotePhraseDuplicationContext, type HumanVariantMidiNotePhraseDuplicationOriginal, HumanVariantAudioClipMidpointSplitContextSchema, HumanVariantAudioClipMidpointSplitOriginalSchema, isHumanVariantAudioClipMidpointSplitEligible, type HumanVariantAudioClipMidpointSplitContext, type HumanVariantAudioClipMidpointSplitOriginal, HumanVariantMidiClipMidpointSplitContextSchema, HumanVariantMidiClipMidpointSplitOriginalSchema, isHumanVariantMidiClipMidpointSplitEligible, type HumanVariantMidiClipMidpointSplitContext, type HumanVariantMidiClipMidpointSplitOriginal, HumanVariantClipTakeLaneAssignmentContextSchema, HumanVariantClipTakeLaneAssignmentOriginalSchema, HumanVariantClipTakeLaneAssignmentLaneSchema, isHumanVariantClipTakeLaneAssignmentEligible, type HumanVariantClipTakeLaneAssignmentContext, type HumanVariantClipTakeLaneAssignmentOriginal, type HumanVariantClipTakeLaneAssignmentLane, HumanVariantTakeLaneSelectionContextSchema, HumanVariantTakeLaneSelectionOriginalSchema, isHumanVariantTakeLaneSelectionEligible, type HumanVariantTakeLaneSelectionContext, type HumanVariantTakeLaneSelectionOriginal, HumanVariantTrackArmedSchema, isHumanVariantTrackArmedEditEligible, HumanVariantAudioCompPlaybackContextSchema, HumanVariantAudioCompPlaybackEnabledSchema, isHumanVariantAudioCompPlaybackEditEligible, type HumanVariantAudioCompPlaybackContext, HumanVariantTrackSiblingDirectionSchema, type HumanVariantTrackSiblingDirection, isHumanVariantTrackSiblingEditEligible, isHumanVariantTrackParentEditEligible, HumanVariantTrackCollapsedSchema, isHumanVariantTrackCollapsedEditEligible, isHumanVariantTrackOutputEditEligible, isHumanVariantSidechainCreationEligible, isHumanVariantSidechainSourceEditEligible, HumanVariantSidechainEnabledSchema, HumanVariantSidechainOriginalSchema, canEnableHumanVariantSidechain, isHumanVariantSidechainEnabledEditEligible, HumanVariantReturnSendCreationDefaultsSchema, buildHumanVariantReturnSendCreationDefaults, isHumanVariantReturnSendCreationEligible, type HumanVariantReturnSendCreationDefaults, isHumanVariantSendDestinationEditEligible, HumanVariantSendCreationContextSchema, HumanVariantSendEndpointSchema, isHumanVariantSendCreationEligible, type HumanVariantSendCreationContext, type HumanVariantSendEndpoint, HumanVariantSendEditContextSchema, HumanVariantSendOriginalSchema, HumanVariantSendEnabledSchema, HumanVariantSendPreFaderSchema, HumanVariantSendGainSchema, type HumanVariantSendEditContext, type HumanVariantSendOriginal, buildHumanVariantSfxDeliverableCreationDefaults, HumanVariantSfxDeliverableCreationValueSchema, type HumanVariantSfxDeliverableCreationDefaults, type HumanVariantSfxDeliverableCreationValue, HumanVariantSfxDeliverableLoopRangeEditContextSchema, HumanVariantSfxDeliverableCustomLoopRangeSchema, type HumanVariantSfxDeliverableLoopRangeEditContext, HumanVariantSfxDeliverableEditContextSchema, HumanVariantSfxDeliverableOriginalSchema, type HumanVariantSfxDeliverableEditContext, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { VariantComparisonCaptureSchema as SendComparisonCaptureSchema } from '../common/variant-comparison';
import { VariantComparisonCaptureSchema as SfxDeliverableComparisonCaptureSchema } from '../common/variant-comparison';
import { HumanVariantSoundFontLibraryEditContextSchema, HumanVariantSoundFontLibrarySelectionSchema, isHumanVariantSoundFontLibraryEditEligible, humanVariantSoundFontLibraryEditChanges, isHumanVariantSoundFontLibraryEditChanged, type HumanVariantSoundFontLibraryEditContext, type HumanVariantSoundFontLibrarySelection } from '../common/human-variants';
import { HumanVariantImportedSoundFontPresetEditContextSchema, HumanVariantImportedSoundFontLibraryOriginalSchema, isHumanVariantImportedSoundFontPresetEditEligible, isHumanVariantImportedSoundFontPresetValid, type HumanVariantImportedSoundFontPresetEditContext, type HumanVariantImportedSoundFontLibraryOriginal } from '../common/human-variants';
import { HumanVariantSoundFontPresetEditContextSchema, HumanVariantSoundFontBankSchema, HumanVariantSoundFontProgramSchema, buildHumanVariantSoundFontPresetEditContext, isHumanVariantSoundFontPresetEditEligible, isHumanVariantSoundFontPresetValid, type HumanVariantSoundFontPresetEditContext } from '../common/human-variants';
import { HumanVariantMidiPitchBendOriginalSchema, sameHumanVariantMidiPitchBendValue, type HumanVariantMidiPitchBendOriginal, HumanVariantMidiControlOriginalSchema, sameHumanVariantMidiControlValue, type HumanVariantMidiControlOriginal, HumanVariantMidiNoteOriginalSchema, sameHumanVariantMidiNoteValue, type HumanVariantMidiNoteOriginal, HumanVariantMidiNoteCreationContextSchema, HumanVariantMidiNoteCreationClipSchema, isHumanVariantMidiNoteCreationEligible, type HumanVariantMidiNoteCreationContext, type HumanVariantMidiNoteCreationClip, type HumanVariantMidiNoteCreationValue, type HumanVariantMidiControlCreationValue, type HumanVariantMidiPitchBendCreationValue } from '../common/human-variants';
import { HumanVariantTrackCreationContextSchema, type HumanVariantTrackCreationContext, HumanVariantTrackRemovalContextSchema, HumanVariantTrackRemovalOriginalSchema, type HumanVariantTrackRemovalContext, type HumanVariantTrackRemovalOriginal } from '../common/human-variants';
import type { HumanVariantComparison, HumanVariantProjectFrame } from '../common/human-variants';
import { HumanVariantMidiClipCreationContextSchema, HumanVariantMidiClipCreationTrackSchema, isHumanVariantMidiClipCreationEligible, type HumanVariantMidiClipCreationContext, type HumanVariantMidiClipCreationTrack } from '../common/human-variants';
import { HumanVariantClipRemovalContextSchema, HumanVariantClipRemovalOriginalSchema, HumanVariantClipRemovalTrackSchema, isHumanVariantClipRemovalEligible, type HumanVariantClipRemovalContext, type HumanVariantClipRemovalOriginal, type HumanVariantClipRemovalTrack } from '../common/human-variants';

import { currentVariantReview, validVariantName, variantProjectFrame, type VariantReview } from './variant-review';
import { captureSfxDeliverableDraft, sfxDeliverableDraftContext, sfxDeliverableEditRequest, type SfxDeliverableDraftCapture } from './variant-sfx-deliverable-drafts';
import { listPropertyDraft, type ListPropertyDraftCapture } from './variant-list-property-drafts';
export { activeVariantFrame, currentVariantReview, validVariantName, variantProjectFrame, type VariantReview } from './variant-review';

function reviewObservation(review: VariantReview) {
  return { expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture };
}

function detachedObservation(request: ReturnType<typeof reviewObservation>) {
  return {
    expectedProject: { ...request.expectedProject },
    expectedVariant: { ...request.expectedVariant },
    expectedComparison: { ...request.expectedComparison },
  };
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Project name', settings: 'Project settings', lyrics: 'Lyrics', tempoOrder: 'Tempo order', timeSignatureOrder: 'Meter order', markerOrder: 'Marker order', sectionOrder: 'Section order', trackOrder: 'Track order',
  tempoEvents: 'Tempo events', timeSignatureEvents: 'Meter events', markers: 'Markers', sections: 'Sections', tracks: 'Tracks', clips: 'Clips', takeLanes: 'Take lanes', compSegments: 'Comp segments', devices: 'Devices', sends: 'Sends', sidechains: 'Sidechains', automationLanes: 'Automation lanes', sfxDeliverables: 'SFX deliverables',
};

function comparisonFieldLabel(field: string, fallback: string): string { return Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] ?? fallback : fallback; }

export function variantComparisonLines(comparison: HumanVariantComparison): string[] {
  const roots = Object.entries(comparison.rootChanges).flatMap(([field, change]) => {
    if (!change.branchChanged && !change.mainChanged && !change.conflict) return [];
    const label = change.conflict ? 'conflict' : change.branchChanged ? (change.mainChanged ? 'variant and main changed' : 'variant changed') : 'main changed';
    return [`${comparisonFieldLabel(field, field)}: ${label}`];
  });
  const entities = Object.entries(comparison.changes).flatMap(([field, change]) => {
    const counts = [change.added && `${change.added} added`, change.removed && `${change.removed} removed`, change.changed && `${change.changed} changed`].filter(Boolean);
    return counts.length ? [`${comparisonFieldLabel(field, field)}: ${counts.join(', ')}`] : [];
  });
  return [...roots, ...entities];
}

export function variantConflictLabels(comparison: HumanVariantComparison): string[] {
  return [...new Set(comparison.conflicts.map(field => comparisonFieldLabel(field.split('.')[0], 'Project content')))];
}

import { isHumanVariantDrumLayerLevelTuneResetEligible, isHumanVariantDrumLayerLevelTuneResetValid } from '../common/human-variants';
import { isHumanVariantDrumLayerRemovalEligible, isHumanVariantDrumLayerRemovalValid } from '../common/human-variants';
import { isHumanVariantDrumLayerBandEditEligible, isHumanVariantDrumLayerBandValid, HumanVariantDrumLayerVelocitySchema } from '../common/human-variants';
import { HumanVariantDrumLayerIndexSchema, HumanVariantDrumLayerOriginalSchema, type HumanVariantDrumLayerOriginal } from '../common/human-variants';
import { isHumanVariantDrumPadCreationEligible, isHumanVariantDrumPadCreationValid } from '../common/human-variants';
import { isHumanVariantDrumLayerCreationEligible, isHumanVariantDrumLayerCreationValid } from '../common/human-variants';
import { isHumanVariantDrumLayerSourceEditEligible, isHumanVariantDrumLayerSourceValid } from '../common/human-variants';
import { HumanVariantDrumSourceContextSchema, HumanVariantDrumPadSourceAssetIdSchema, isHumanVariantDrumPadSourceEditEligible, isHumanVariantDrumPadSourceValid, type HumanVariantDrumSourceContext } from '../common/human-variants';
import { isHumanVariantDrumPadRemovalEligible, isHumanVariantDrumPadRemovalValid } from '../common/human-variants';
import { HumanVariantDrumPadNoteSchema, HumanVariantDrumPadOriginalSchema, type HumanVariantDrumPadOriginal } from '../common/human-variants';
import { isHumanVariantSamplerZoneEnvelopeShapeResetEligible, isHumanVariantSamplerZoneEnvelopeShapeResetValid, isHumanVariantSamplerZoneCrossfadeEditEligible, isHumanVariantSamplerZoneCrossfadeValid, isHumanVariantSamplerCrossfadeEditEligible, isHumanVariantSamplerCrossfadeValid, isHumanVariantSamplerRegionResetEligible, isHumanVariantSamplerRegionResetValid, isHumanVariantSamplerZoneRegionResetEligible, isHumanVariantSamplerZoneRegionResetValid, humanVariantSamplerRegion, isHumanVariantSamplerRegionEditEligible, isHumanVariantSamplerRegionValid, humanVariantSamplerZoneRegion, isHumanVariantSamplerZoneRegionEditEligible, isHumanVariantSamplerZoneRegionValid, isHumanVariantSamplerZoneRemovalEligible, isHumanVariantSamplerZoneRemovalValid, isHumanVariantSamplerZoneMoveEditEligible, isHumanVariantSamplerZoneMoveValid, HumanVariantSamplerSourceContextSchema, type HumanVariantSamplerSourceContext, HumanVariantSamplerZoneCrossfadeSchema, HumanVariantSamplerCrossfadeSchema, HumanVariantSamplerSourceStartSchema, HumanVariantSamplerSourceDurationSchema, HumanVariantSamplerZoneSourceStartSchema, HumanVariantSamplerZoneSourceDurationSchema, HumanVariantSamplerZoneMoveDirectionSchema, HumanVariantSamplerZoneIndexSchema, HumanVariantSamplerKeyZoneOriginalSchema, type HumanVariantSamplerKeyZoneOriginal, isHumanVariantSamplerRootNoteEditEligible, HumanVariantSamplerRootNoteSchema, isHumanVariantSamplerLoopEditEligible, HumanVariantSamplerLoopEnabledSchema, isHumanVariantSamplerReverseEditEligible, HumanVariantSamplerReverseSchema, isHumanVariantDeviceOwnerMoveEligible, isHumanVariantDeviceOwnerMoveIndexValid, HumanVariantBuiltinDeviceKindSchema, isHumanVariantBuiltinDeviceCreationEligible, isHumanVariantBuiltinDeviceCreationValueValid, HumanVariantDeviceRemovalContextSchema, type HumanVariantDeviceRemovalContext, HumanVariantDeviceChainIndexSchema, isHumanVariantDeviceChainMoveEligible, isHumanVariantDeviceChainMoveIndexValid, HumanVariantDeviceParameterOriginalSchema, HumanVariantDeviceParameterValueSchema, isHumanVariantDeviceParameterEditEligible, isHumanVariantDeviceParameterValueValid, type HumanVariantDeviceParameterOriginal, HumanVariantDeviceBypassSchema, HumanVariantDeviceBypassEditContextSchema, HumanVariantDeviceOriginalSchema, isHumanVariantDeviceBypassEditEligible, type HumanVariantDeviceBypassEditContext, type HumanVariantDeviceOriginal, HumanVariantAutomationLaneBypassSchema, sameHumanVariantAutomationLaneBypass, HumanVariantAutomationLaneFlagsSchema, sameHumanVariantAutomationLaneFlags, type HumanVariantAutomationLaneFlags, HumanVariantAutomationPointEditContextSchema, HumanVariantAutomationLaneOriginalSchema, HumanVariantAutomationPointOriginalSchema, isHumanVariantAutomationLaneCreationEligible, isHumanVariantAutomationPointEditEligible, isHumanVariantSamplerZonePointEditEligible, sameHumanVariantAutomationPointValue, type HumanVariantAutomationPointEditContext, type HumanVariantAutomationLaneOriginal, type HumanVariantAutomationPointOriginal, type HumanVariantAutomationPointValue, HumanVariantTakeLaneRemovalSchema, type HumanVariantTakeLaneRemoval, HumanVariantTakeLaneCreationTrackSchema, type HumanVariantTakeLaneCreationTrack, HumanVariantAudioCompTakeLaneSchema, type HumanVariantAudioCompTakeLane, HumanVariantCompSegmentSchema, type HumanVariantCompSegment, sameVariantTakeLaneClipMembers, HumanVariantTakeLaneNameSchema, HumanVariantClipWarpMarkersSchema, HumanVariantWarpMarkerSchema, HumanVariantMarkerSchema, HumanVariantSectionSchema, HumanVariantProjectSettingsSchema, HumanVariantRequestSchema, type HumanVariantTakeLaneName, type HumanVariantClipWarpMarkers, type HumanVariantWarpMarker, type HumanVariantMarker, type HumanVariantSection, type HumanVariantRequest } from '../common/human-variants';

import { isHumanVariantSamplerZoneLaneCreationEligible } from '../common/human-variants';

type VariantTakeLaneNameRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-name' }>;
export interface VariantTakeLaneNameDraftCapture {
  review: VariantReview;
  lane: HumanVariantTakeLaneName;
  expectedTakeLane: VariantTakeLaneNameRequest['expectedTakeLane'];
  projectName: string;
  variantName: string;
}
function parsedVariantTakeLaneNameRequest(review: VariantReview, lane: HumanVariantTakeLaneName, name: string): VariantTakeLaneNameRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-take-lane-name', ...reviewObservation(review),
    expectedTakeLane: { takeLaneId: lane.takeLaneId, createdAt: lane.createdAt, revision: lane.revision }, name }) as VariantTakeLaneNameRequest;
}

export function variantTakeLaneNameDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneName[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a take lane.');
  parsedVariantTakeLaneNameRequest(review, { takeLaneId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', trackId: 'Context', active: false, clipIds: [] }, 'Proposal');
  const lanes = review.comparison.variantTakeLaneNames;
  if (!Array.isArray(lanes)) throw new Error('Compare again to obtain complete supported variant take lanes.');
  const ids = new Set<string>();
  return lanes.map(lane => {
    const parsed = HumanVariantTakeLaneNameSchema.safeParse(lane);
    if (!parsed.success || ids.has(parsed.data.takeLaneId)) throw new Error('Compare again to obtain complete supported variant take lanes.');
    ids.add(parsed.data.takeLaneId);
    return { ...parsed.data, clipIds: [...parsed.data.clipIds] };
  });
}

export function captureVariantTakeLaneNameDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantTakeLaneNameDraftCapture {
  const lanes = variantTakeLaneNameDraftOptions(review, project, variant), lane = lanes.find(value => value.takeLaneId === takeLaneId);
  if (!lane || !review || !variant) throw new Error('Compare again and choose an existing take lane.');
  const request = parsedVariantTakeLaneNameRequest(review, lane, 'Proposal');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTakeLaneNames: lanes } },
    lane: { ...lane, clipIds: [...lane.clipIds] }, expectedTakeLane: { ...request.expectedTakeLane }, projectName: project.name, variantName: variant.name };
}

export function variantTakeLaneNameEditRequest(captured: VariantTakeLaneNameDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string): VariantTakeLaneNameRequest {
  const lanes = variantTakeLaneNameDraftOptions(captured.review, project, variant), expected = captured.expectedTakeLane;
  const lane = expected && lanes.find(value => value.takeLaneId === expected.takeLaneId), original = HumanVariantTakeLaneNameSchema.safeParse(captured.lane);
  if (!lane || !original.success || project.name !== captured.projectName || !variant || variant.name !== captured.variantName
    || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision
    || (['takeLaneId', 'createdAt', 'revision', 'name', 'trackId', 'active'] as const).some(field => lane[field] !== original.data[field])
    || lane.clipIds.length !== original.data.clipIds.length || lane.clipIds.some((id, index) => id !== original.data.clipIds[index])) throw new Error('Compare again and reload this take lane before saving. Your draft is still here.');
  return parsedVariantTakeLaneNameRequest(captured.review, lane, name);
}

type VariantTakeLaneActiveRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-active' }>;
export type VariantTakeLaneActiveDraftCapture = VariantTakeLaneNameDraftCapture;
export function variantTakeLaneActiveDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneName[] {
  return variantTakeLaneNameDraftOptions(review, project, variant);
}
export function captureVariantTakeLaneActiveDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantTakeLaneActiveDraftCapture {
  return captureVariantTakeLaneNameDraft(review, project, variant, takeLaneId);
}
export function variantTakeLaneActiveEditRequest(captured: VariantTakeLaneActiveDraftCapture, project: AIMuseProject, variant: Variant | undefined, active: boolean): VariantTakeLaneActiveRequest {
  const frame = variantTakeLaneNameEditRequest(captured, project, variant, 'Proposal');
  return HumanVariantRequestSchema.parse({ action: 'edit-take-lane-active', expectedProject: frame.expectedProject, expectedVariant: frame.expectedVariant,
    expectedComparison: frame.expectedComparison, expectedTakeLane: frame.expectedTakeLane, active }) as VariantTakeLaneActiveRequest;
}


type VariantTakeLaneClipOrderRequest = Extract<HumanVariantRequest, { action: 'edit-take-lane-clip-order' }>;
export type VariantTakeLaneClipOrderDraftCapture = VariantTakeLaneNameDraftCapture;
export function variantTakeLaneClipOrderDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneName[] {
  return variantTakeLaneNameDraftOptions(review, project, variant);
}
export function captureVariantTakeLaneClipOrderDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantTakeLaneClipOrderDraftCapture {
  return captureVariantTakeLaneNameDraft(review, project, variant, takeLaneId);
}
export function variantTakeLaneClipOrderEditRequest(captured: VariantTakeLaneClipOrderDraftCapture, project: AIMuseProject, variant: Variant | undefined, clipIds: string[]): VariantTakeLaneClipOrderRequest {
  const frame = variantTakeLaneNameEditRequest(captured, project, variant, 'Proposal');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-take-lane-clip-order', expectedProject: frame.expectedProject, expectedVariant: frame.expectedVariant,
    expectedComparison: frame.expectedComparison, expectedTakeLane: frame.expectedTakeLane, clipIds }) as VariantTakeLaneClipOrderRequest;
  if (!sameVariantTakeLaneClipMembers(captured.lane.clipIds, request.clipIds) || captured.lane.clipIds.every((id, index) => id === request.clipIds[index])) throw new Error('Choose a different order of the same existing take lane clips. Your draft is still here.');
  return request;
}


type VariantClipWarpMarkerRequest = Extract<HumanVariantRequest, { action: 'edit-clip-warp-marker' }>;
export interface VariantClipWarpMarkerDraftCapture {
  review: VariantReview;
  clip: HumanVariantClipWarpMarkers;
  marker: HumanVariantWarpMarker;
  expectedClip: VariantClipWarpMarkerRequest['expectedClip'];
  expectedWarpMarker: VariantClipWarpMarkerRequest['expectedWarpMarker'];
  projectName: string;
  variantName: string;
}
function parsedVariantClipWarpMarkerRequest(review: VariantReview, clip: HumanVariantClipWarpMarkers, marker: HumanVariantWarpMarker, sourceSample: number, projectTick: number): VariantClipWarpMarkerRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-clip-warp-marker', ...reviewObservation(review),
    expectedClip: { clipId: clip.clipId, createdAt: clip.createdAt, revision: clip.revision }, expectedWarpMarker: { warpMarkerId: marker.warpMarkerId, createdAt: marker.createdAt, revision: marker.revision }, sourceSample, projectTick }) as VariantClipWarpMarkerRequest;
}

export function variantClipWarpMarkerDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantClipWarpMarkers[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an audio clip.');
  parsedVariantClipWarpMarkerRequest(review, { clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', kind: 'audio', trackId: 'Context', warpMarkers: [] }, { warpMarkerId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, sourceSample: 0, projectTick: 0 }, 0, 0);
  const clips = review.comparison.variantClipWarpMarkers;
  if (!Array.isArray(clips)) throw new Error('Compare again to obtain complete supported audio warp markers.');
  const ids = new Set<string>();
  return clips.map(clip => {
    const parsed = HumanVariantClipWarpMarkersSchema.safeParse(clip);
    if (!parsed.success || ids.has(parsed.data.clipId)) throw new Error('Compare again to obtain complete supported audio warp markers.');
    ids.add(parsed.data.clipId);
    return { ...parsed.data, warpMarkers: parsed.data.warpMarkers.map(marker => ({ ...marker })) };
  });
}

export function captureVariantClipWarpMarkerDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, warpMarkerId: string): VariantClipWarpMarkerDraftCapture {
  const clips = variantClipWarpMarkerDraftOptions(review, project, variant), clip = clips.find(value => value.clipId === clipId), marker = clip?.warpMarkers.find(value => value.warpMarkerId === warpMarkerId);
  if (!clip || !marker || !review || !variant) throw new Error('Compare again and choose an existing audio warp marker.');
  const request = parsedVariantClipWarpMarkerRequest(review, clip, marker, 0, 0);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantClipWarpMarkers: clips } },
    clip: { ...clip, warpMarkers: clip.warpMarkers.map(value => ({ ...value })) }, marker: { ...marker }, expectedClip: { ...request.expectedClip }, expectedWarpMarker: { ...request.expectedWarpMarker }, projectName: project.name, variantName: variant.name };
}

export function variantClipWarpMarkerEditRequest(captured: VariantClipWarpMarkerDraftCapture, project: AIMuseProject, variant: Variant | undefined, sourceSample: number, projectTick: number): VariantClipWarpMarkerRequest {
  const clips = variantClipWarpMarkerDraftOptions(captured.review, project, variant), expected = captured.expectedClip, expectedMarker = captured.expectedWarpMarker;
  const clip = expected && clips.find(value => value.clipId === expected.clipId), original = HumanVariantClipWarpMarkersSchema.safeParse(captured.clip), originalMarker = HumanVariantWarpMarkerSchema.safeParse(captured.marker);
  const marker = clip && expectedMarker && clip.warpMarkers.find(value => value.warpMarkerId === expectedMarker.warpMarkerId);
  const sameMarker = (a: HumanVariantWarpMarker, b: HumanVariantWarpMarker): boolean => (['warpMarkerId', 'createdAt', 'revision', 'sourceSample', 'projectTick'] as const).every(field => a[field] === b[field]);
  if (!clip || !marker || !original.success || !originalMarker.success || clip.createdAt !== expected.createdAt || clip.revision !== expected.revision
    || marker.createdAt !== expectedMarker.createdAt || marker.revision !== expectedMarker.revision
    || (['clipId', 'createdAt', 'revision', 'name', 'kind', 'trackId'] as const).some(field => clip[field] !== original.data[field])
    || clip.warpMarkers.length !== original.data.warpMarkers.length || clip.warpMarkers.some((value, index) => !sameMarker(value, original.data.warpMarkers[index]))
    || !sameMarker(marker, originalMarker.data)) throw new Error('Compare again and reload this warp marker before saving. Your draft is still here.');
  return parsedVariantClipWarpMarkerRequest(captured.review, clip, marker, sourceSample, projectTick);
}

const sectionNameDraft = listPropertyDraft('edit-section-name');
export type VariantSectionNameDraftCapture = ListPropertyDraftCapture<'edit-section-name'>;
export const variantSectionDraftOptions = sectionNameDraft.options, captureVariantSectionNameDraft = sectionNameDraft.capture, variantSectionNameEditRequest = sectionNameDraft.request;

type VariantSectionDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-section' }>;
export type VariantSectionDeleteDraftCapture = VariantSectionNameDraftCapture;

export function captureVariantSectionDeleteDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sectionId: string): VariantSectionDeleteDraftCapture {
  return captureVariantSectionNameDraft(review, project, variant, sectionId);
}

export function variantSectionDeleteRequest(captured: VariantSectionDeleteDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSectionDeleteRequest {
  const frame = variantSectionNameEditRequest(captured, project, variant, 'Proposal');
  return HumanVariantRequestSchema.parse({ action: 'delete-section', expectedProject: frame.expectedProject, expectedVariant: frame.expectedVariant,
    expectedComparison: frame.expectedComparison, expectedSection: frame.expectedSection }) as VariantSectionDeleteRequest;
}

const markerNameDraft = listPropertyDraft('edit-marker-name');
export type VariantMarkerNameDraftCapture = ListPropertyDraftCapture<'edit-marker-name'>;
export const variantMarkerDraftOptions = markerNameDraft.options, captureVariantMarkerNameDraft = markerNameDraft.capture, variantMarkerNameEditRequest = markerNameDraft.request;

type VariantMarkerDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-marker' }>;
export type VariantMarkerDeleteDraftCapture = VariantMarkerNameDraftCapture;

export function captureVariantMarkerDeleteDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, markerId: string): VariantMarkerDeleteDraftCapture {
  return captureVariantMarkerNameDraft(review, project, variant, markerId);
}

export function variantMarkerDeleteRequest(captured: VariantMarkerDeleteDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMarkerDeleteRequest {
  const frame = variantMarkerNameEditRequest(captured, project, variant, 'Proposal');
  return HumanVariantRequestSchema.parse({ action: 'delete-marker', expectedProject: frame.expectedProject, expectedVariant: frame.expectedVariant,
    expectedComparison: frame.expectedComparison, expectedMarker: frame.expectedMarker }) as VariantMarkerDeleteRequest;
}

type VariantSectionAddRequest = Extract<HumanVariantRequest, { action: 'add-section' }>;
export interface VariantSectionNewDraftCapture {
  review: VariantReview;
  sections: HumanVariantSection[];
  projectName: string;
  variantName: string;
}
function parsedVariantSectionAddRequest(review: VariantReview, name: string, color: string, startTick: number, endTick: number): VariantSectionAddRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-section', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, name, color, startTick, endTick }) as VariantSectionAddRequest;
}

export function captureVariantSectionNewDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantSectionNewDraftCapture {
  const sections = variantSectionDraftOptions(review, project, variant);
  if (!review || !variant) throw new Error('Compare this active variant again before drafting a new section.');
  const request = parsedVariantSectionAddRequest(review, 'Proposal', '', 0, 1);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantSections: sections } },
    sections: sections.map(section => ({ ...section })), projectName: project.name, variantName: variant.name };
}

export function variantSectionAddRequest(captured: VariantSectionNewDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string, color: string, startTick: number, endTick: number): VariantSectionAddRequest {
  const sections = variantSectionDraftOptions(captured.review, project, variant);
  if (!Array.isArray(captured.sections) || sections.length !== captured.sections.length || sections.some((section, index) => {
    const original = HumanVariantSectionSchema.safeParse(captured.sections[index]);
    return !original.success || (['sectionId', 'createdAt', 'revision', 'name', 'color', 'startTick', 'endTick', 'energy', 'prompt'] as const).some(field => section[field] !== original.data[field]);
  })) throw new Error('Compare again and reload this new section scope before saving. Your draft is still here.');
  return parsedVariantSectionAddRequest(captured.review, name, color, startTick, endTick);
}

type VariantMarkerAddRequest = Extract<HumanVariantRequest, { action: 'add-marker' }>;
export interface VariantMarkerNewDraftCapture {
  review: VariantReview;
  markers: HumanVariantMarker[];
  projectName: string;
  variantName: string;
}
function parsedVariantMarkerAddRequest(review: VariantReview, name: string, kind: HumanVariantMarker['kind'], color: string, tick: number, endTick: number | null): VariantMarkerAddRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-marker', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, name, kind, color, tick, endTick }) as VariantMarkerAddRequest;
}

export function captureVariantMarkerNewDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantMarkerNewDraftCapture {
  const markers = variantMarkerDraftOptions(review, project, variant);
  if (!review || !variant) throw new Error('Compare this active variant again before drafting a new marker.');
  const request = parsedVariantMarkerAddRequest(review, 'Proposal', 'marker', '', 0, null);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantMarkers: markers } },
    markers: markers.map(marker => ({ ...marker })), projectName: project.name, variantName: variant.name };
}

export function variantMarkerAddRequest(captured: VariantMarkerNewDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string, kind: HumanVariantMarker['kind'], color: string, tick: number, endTick: number | null): VariantMarkerAddRequest {
  const markers = variantMarkerDraftOptions(captured.review, project, variant);
  if (!Array.isArray(captured.markers) || markers.length !== captured.markers.length || markers.some((marker, index) => {
    const original = HumanVariantMarkerSchema.safeParse(captured.markers[index]);
    return !original.success || (['markerId', 'createdAt', 'revision', 'name', 'color', 'kind', 'tick', 'endTick'] as const).some(field => marker[field] !== original.data[field]);
  })) throw new Error('Compare again and reload this new marker scope before saving. Your draft is still here.');
  return parsedVariantMarkerAddRequest(captured.review, name, kind, color, tick, endTick);
}

export interface VariantSettingsDraftFields {
  sampleRate: string;
  channelLayout: string;
  recordBitDepth: string;
  countInBars: string;
  metronomeEnabled: boolean;
  defaultCrossfadeTicks: string;
  masterLufsTarget: string;
}

export function variantSettingsDraftValues(fields: VariantSettingsDraftFields): ProjectSettings | undefined {
  if ([fields.sampleRate, fields.channelLayout, fields.recordBitDepth, fields.countInBars, fields.defaultCrossfadeTicks, fields.masterLufsTarget].some(value => typeof value !== 'string')) return undefined;
  if (!['44100', '48000', '96000'].includes(fields.sampleRate) || !['mono', 'stereo'].includes(fields.channelLayout) || !['24', '32'].includes(fields.recordBitDepth)) return undefined;
  const target = fields.masterLufsTarget.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(target)) return undefined;
  const parsed = HumanVariantProjectSettingsSchema.safeParse({ sampleRate: Number(fields.sampleRate), channelLayout: fields.channelLayout, ppq: 960, recordBitDepth: Number(fields.recordBitDepth),
    countInBars: variantTempoDraftTick(fields.countInBars), metronomeEnabled: fields.metronomeEnabled, defaultCrossfadeTicks: variantTempoDraftTick(fields.defaultCrossfadeTicks), masterLufsTarget: Number(target) });
  return parsed.success ? parsed.data : undefined;
}

export interface VariantSettingsDraftCapture {
  review: VariantReview;
  settings: ProjectSettings;
  projectName: string;
  variantName: string;
}

type VariantSettingsRequest = Extract<HumanVariantRequest, { action: 'edit-settings' }>;
function parsedVariantSettingsRequest(review: VariantReview, settings: ProjectSettings): VariantSettingsRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-settings', ...reviewObservation(review), settings }) as VariantSettingsRequest;
}

export function captureVariantSettingsDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantSettingsDraftCapture {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before starting a project settings draft.');
  const settings = review.comparison.variantSettings;
  if (!settings) throw new Error('Compare again to obtain complete supported variant project settings before drafting.');
  const request = parsedVariantSettingsRequest(review, settings);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantSettings: { ...request.settings } } }, settings: { ...request.settings }, projectName: project.name, variantName: variant.name };
}

export function variantSettingsEditRequest(captured: VariantSettingsDraftCapture, project: AIMuseProject, variant: Variant | undefined, settings: ProjectSettings): VariantSettingsRequest {
  const current = captureVariantSettingsDraft(captured.review, project, variant), original = parsedVariantSettingsRequest(captured.review, captured.settings).settings;
  if ((Object.keys(current.settings) as (keyof ProjectSettings)[]).some(field => original[field] !== current.settings[field])) throw new Error('Compare again and reload the project settings before saving. Your draft is still here.');
  return parsedVariantSettingsRequest(captured.review, settings);
}

export interface VariantProjectNameDraftCapture {
  review: VariantReview;
  name: string;
  projectName: string;
  variantName: string;
}

type VariantProjectNameRequest = Extract<HumanVariantRequest, { action: 'edit-project-name' }>;
function parsedVariantProjectNameRequest(review: VariantReview, name: string): VariantProjectNameRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-project-name', ...reviewObservation(review), name }) as VariantProjectNameRequest;
}

export function captureVariantProjectNameDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantProjectNameDraftCapture {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before starting a project name draft.');
  const name = review.comparison.variantProjectName;
  if (typeof name !== 'string' || name.length < 1 || name.length > 200) throw new Error('Compare again to obtain the complete supported variant project name before drafting.');
  const request = parsedVariantProjectNameRequest(review, 'Proposal');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison } }, name, projectName: project.name, variantName: variant.name };
}

export function variantProjectNameEditRequest(captured: VariantProjectNameDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string): VariantProjectNameRequest {
  const current = captureVariantProjectNameDraft(captured.review, project, variant);
  if (captured.name !== current.name) throw new Error('Compare again and reload the project name before saving. Your draft is still here.');
  return parsedVariantProjectNameRequest(captured.review, name);
}

export interface VariantLyricsDraftCapture {
  review: VariantReview;
  lyrics: string;
  projectName: string;
  variantName: string;
}

type VariantLyricsRequest = Extract<HumanVariantRequest, { action: 'edit-lyrics' }>;
function parsedVariantLyricsRequest(review: VariantReview, lyrics: string): VariantLyricsRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-lyrics', ...reviewObservation(review), lyrics }) as VariantLyricsRequest;
}

export function captureVariantLyricsDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantLyricsDraftCapture {
  if (!review || !variant || !currentVariantReview(review, project, variant)) throw new Error('Compare this active variant again before starting a lyric draft.');
  const lyrics = review.comparison.variantLyrics;
  if (typeof lyrics !== 'string' || lyrics.length > 200_000) throw new Error('Compare again to obtain supported variant lyrics before drafting.');
  const request = parsedVariantLyricsRequest(review, lyrics);
  return {
    review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison } },
    lyrics: request.lyrics, projectName: project.name, variantName: variant.name,
  };
}

export function variantLyricsEditRequest(captured: VariantLyricsDraftCapture, project: AIMuseProject, variant: Variant | undefined, lyrics: string): VariantLyricsRequest {
  if (!currentVariantReview(captured.review, project, variant)) throw new Error('Compare this active variant again and reload the compared lyrics before saving. Your draft is still here.');
  return parsedVariantLyricsRequest(captured.review, lyrics);
}

import type { HumanVariantTempoEvent } from '../common/human-variants';

export interface VariantTempoDraftCapture {
  review: VariantReview;
  tempo: HumanVariantTempoEvent;
  projectName: string;
  variantName: string;
}
type VariantTempoRequest = Extract<HumanVariantRequest, { action: 'edit-tempo' }>;
function parsedVariantTempoRequest(review: VariantReview, tempo: HumanVariantTempoEvent, bpm: number, curve?: HumanVariantTempoEvent['curve'], tick?: number): VariantTempoRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-tempo', ...reviewObservation(review), expectedTempoEvent: { eventId: tempo.eventId, createdAt: tempo.createdAt, revision: tempo.revision }, bpm, ...(curve !== undefined && curve !== tempo.curve ? { curve } : {}), ...(tick !== undefined && tick !== tempo.tick ? { tick } : {}) }) as VariantTempoRequest;
}

export function variantTempoDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTempoEvent[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a tempo point.');
  const points = review.comparison.variantTempoEvents;
  if (!Array.isArray(points) || !points.length) throw new Error('Compare again to obtain supported variant tempo points.');
  const ids = new Set<string>(); let previousTick = -1;
  const options = points.map(point => {
    if (!point || !Number.isSafeInteger(point.tick) || point.tick < 0 || point.tick < previousTick || !['step', 'linear'].includes(point.curve) || ids.has(point.eventId)) throw new Error('Compare again to obtain complete supported variant tempo points.');
    const request = parsedVariantTempoRequest(review, point, point.bpm); ids.add(point.eventId); previousTick = point.tick;
    return { ...request.expectedTempoEvent, tick: point.tick, bpm: request.bpm, curve: point.curve };
  });
  if (!options.some(point => point.tick === 0)) throw new Error('Compare again to obtain complete variant tempo points.');
  return options;
}

export function captureVariantTempoDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, eventId: string): VariantTempoDraftCapture {
  const points = variantTempoDraftOptions(review, project, variant), tempo = points.find(point => point.eventId === eventId);
  if (!tempo || !review || !variant) throw new Error('Compare this active variant again and choose an existing tempo point.');
  const request = parsedVariantTempoRequest(review, tempo, tempo.bpm);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTempoEvents: points } }, tempo: { ...tempo }, projectName: project.name, variantName: variant.name };
}

export function variantTempoEditRequest(captured: VariantTempoDraftCapture, project: AIMuseProject, variant: Variant | undefined, bpm: number, curve?: HumanVariantTempoEvent['curve'], tick?: number): VariantTempoRequest {
  const points = variantTempoDraftOptions(captured.review, project, variant), tempo = points.find(point => point.eventId === captured.tempo.eventId);
  if (!tempo || tempo.createdAt !== captured.tempo.createdAt || tempo.revision !== captured.tempo.revision || tempo.tick !== captured.tempo.tick || tempo.bpm !== captured.tempo.bpm || tempo.curve !== captured.tempo.curve) throw new Error('Compare again and reload this tempo point before saving. Your draft is still here.');
  const request = parsedVariantTempoRequest(captured.review, tempo, bpm, curve, tick);
  if (request.tick !== undefined && request.tick !== 0 && tempo.tick === 0 && !points.some(point => point.eventId !== tempo.eventId && point.tick === 0)) throw new Error('Keep a point at tick zero. Move another point to zero first.');
  return request;
}

export function variantTempoDraftBpm(text: string): number | undefined {
  const value = text.trim(); if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return undefined;
  const bpm = Number(value); return Number.isFinite(bpm) && bpm >= 20 && bpm <= 400 ? bpm : undefined;
}

export function variantTempoDraftTick(text: string): number | undefined {
  const value = text.trim(); if (!/^\d+$/.test(value)) return undefined;
  const tick = Number(value); return Number.isSafeInteger(tick) ? tick : undefined;
}


export interface VariantTempoNewDraftCapture {
  review: VariantReview;
  projectName: string;
  variantName: string;
}
type VariantTempoAddRequest = Extract<HumanVariantRequest, { action: 'add-tempo' }>;
function parsedVariantTempoAddRequest(review: VariantReview, tick: number, bpm: number, curve: HumanVariantTempoEvent['curve']): VariantTempoAddRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-tempo', ...reviewObservation(review), tick, bpm, curve }) as VariantTempoAddRequest;
}

export function captureVariantTempoNewDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantTempoNewDraftCapture {
  const points = variantTempoDraftOptions(review, project, variant);
  if (!review || !variant) throw new Error('Compare this active variant again before drafting a new tempo point.');
  const request = parsedVariantTempoAddRequest(review, 0, 120, 'step');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTempoEvents: points } }, projectName: project.name, variantName: variant.name };
}

export function variantTempoAddRequest(captured: VariantTempoNewDraftCapture, project: AIMuseProject, variant: Variant | undefined, tick: number, bpm: number, curve: HumanVariantTempoEvent['curve']): VariantTempoAddRequest {
  variantTempoDraftOptions(captured.review, project, variant);
  return parsedVariantTempoAddRequest(captured.review, tick, bpm, curve);
}


type VariantTempoDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-tempo' }>;
export function variantTempoDeleteRequest(captured: VariantTempoDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTempoDeleteRequest {
  const points = variantTempoDraftOptions(captured.review, project, variant), tempo = points.find(point => point.eventId === captured.tempo.eventId);
  if (!tempo || tempo.createdAt !== captured.tempo.createdAt || tempo.revision !== captured.tempo.revision || tempo.tick !== captured.tempo.tick || tempo.bpm !== captured.tempo.bpm || tempo.curve !== captured.tempo.curve) throw new Error('Compare again and reload this tempo point before removing it. Your review is still here.');
  if (tempo.tick === 0) throw new Error('A point at tick zero stays. Move it first while keeping another point at zero.');
  return HumanVariantRequestSchema.parse({ action: 'delete-tempo', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTempoEvent: { eventId: tempo.eventId, createdAt: tempo.createdAt, revision: tempo.revision } }) as VariantTempoDeleteRequest;
}


import type { HumanVariantMeterEvent } from '../common/human-variants';

export interface VariantMeterDraftCapture {
  review: VariantReview;
  meter: HumanVariantMeterEvent;
  projectName: string;
  variantName: string;
}
type VariantMeterRequest = Extract<HumanVariantRequest, { action: 'edit-meter' }>;
function parsedVariantMeterRequest(review: VariantReview, meter: HumanVariantMeterEvent, numerator: number, denominator: HumanVariantMeterEvent['denominator'], tick?: number): VariantMeterRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-meter', ...reviewObservation(review), expectedMeterEvent: { eventId: meter.eventId, createdAt: meter.createdAt, revision: meter.revision }, numerator, denominator, ...(tick !== undefined && tick !== meter.tick ? { tick } : {}) }) as VariantMeterRequest;
}

export function variantMeterDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMeterEvent[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a meter point.');
  const points = review.comparison.variantMeterEvents;
  if (!Array.isArray(points) || !points.length) throw new Error('Compare again to obtain supported variant meter points.');
  const ids = new Set<string>(); let previousTick = -1;
  const options = points.map(point => {
    if (!point || !Number.isSafeInteger(point.tick) || point.tick < 0 || point.tick < previousTick || ids.has(point.eventId)) throw new Error('Compare again to obtain complete supported variant meter points.');
    const request = parsedVariantMeterRequest(review, point, point.numerator, point.denominator); ids.add(point.eventId); previousTick = point.tick;
    return { ...request.expectedMeterEvent, tick: point.tick, numerator: request.numerator, denominator: request.denominator };
  });
  if (!options.some(point => point.tick === 0)) throw new Error('Compare again to obtain complete variant meter points.');
  return options;
}

export function captureVariantMeterDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, eventId: string): VariantMeterDraftCapture {
  const points = variantMeterDraftOptions(review, project, variant), meter = points.find(point => point.eventId === eventId);
  if (!meter || !review || !variant) throw new Error('Compare this active variant again and choose an existing meter point.');
  const request = parsedVariantMeterRequest(review, meter, meter.numerator, meter.denominator);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantMeterEvents: points } }, meter: { ...meter }, projectName: project.name, variantName: variant.name };
}

export function variantMeterEditRequest(captured: VariantMeterDraftCapture, project: AIMuseProject, variant: Variant | undefined, numerator: number, denominator: HumanVariantMeterEvent['denominator'], tick?: number): VariantMeterRequest {
  const points = variantMeterDraftOptions(captured.review, project, variant), meter = points.find(point => point.eventId === captured.meter.eventId);
  if (!meter || meter.createdAt !== captured.meter.createdAt || meter.revision !== captured.meter.revision || meter.tick !== captured.meter.tick || meter.numerator !== captured.meter.numerator || meter.denominator !== captured.meter.denominator) throw new Error('Compare again and reload this meter point before saving. Your draft is still here.');
  const request = parsedVariantMeterRequest(captured.review, meter, numerator, denominator, tick);
  if (request.tick !== undefined && request.tick !== 0 && meter.tick === 0 && !points.some(point => point.eventId !== meter.eventId && point.tick === 0)) throw new Error('Keep a point at tick zero. Move another point to zero first.');
  return request;
}


export function variantMeterDraftNumerator(text: string): number | undefined {
  const value = text.trim(); if (!/^\d+$/.test(value)) return undefined;
  const numerator = Number(value); return Number.isSafeInteger(numerator) && numerator >= 1 && numerator <= 32 ? numerator : undefined;
}

export function variantMeterDraftDenominator(text: string): HumanVariantMeterEvent['denominator'] | undefined {
  switch (text) {
    case '1': return 1;
    case '2': return 2;
    case '4': return 4;
    case '8': return 8;
    case '16': return 16;
    case '32': return 32;
    default: return undefined;
  }
}


export function variantMeterDraftTick(text: string): number | undefined { return variantTempoDraftTick(text); }


export interface VariantMeterNewDraftCapture {
  review: VariantReview;
  projectName: string;
  variantName: string;
}
type VariantMeterAddRequest = Extract<HumanVariantRequest, { action: 'add-meter' }>;
function parsedVariantMeterAddRequest(review: VariantReview, tick: number, numerator: number, denominator: HumanVariantMeterEvent['denominator']): VariantMeterAddRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-meter', ...reviewObservation(review), tick, numerator, denominator }) as VariantMeterAddRequest;
}

export function captureVariantMeterNewDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantMeterNewDraftCapture {
  const points = variantMeterDraftOptions(review, project, variant);
  if (!review || !variant) throw new Error('Compare this active variant again before drafting a new meter point.');
  const request = parsedVariantMeterAddRequest(review, 0, 4, 4);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantMeterEvents: points } }, projectName: project.name, variantName: variant.name };
}

export function variantMeterAddRequest(captured: VariantMeterNewDraftCapture, project: AIMuseProject, variant: Variant | undefined, tick: number, numerator: number, denominator: HumanVariantMeterEvent['denominator']): VariantMeterAddRequest {
  variantMeterDraftOptions(captured.review, project, variant);
  return parsedVariantMeterAddRequest(captured.review, tick, numerator, denominator);
}


type VariantMeterDeleteRequest = Extract<HumanVariantRequest, { action: 'delete-meter' }>;
export function variantMeterDeleteRequest(captured: VariantMeterDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMeterDeleteRequest {
  const points = variantMeterDraftOptions(captured.review, project, variant), meter = points.find(point => point.eventId === captured.meter.eventId);
  if (!meter || meter.createdAt !== captured.meter.createdAt || meter.revision !== captured.meter.revision || meter.tick !== captured.meter.tick || meter.numerator !== captured.meter.numerator || meter.denominator !== captured.meter.denominator) throw new Error('Compare again and reload this meter point before removing it. Your review is still here.');
  if (meter.tick === 0) throw new Error('A point at tick zero stays. Move it first while keeping another point at zero.');
  return HumanVariantRequestSchema.parse({ action: 'delete-meter', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedMeterEvent: { eventId: meter.eventId, createdAt: meter.createdAt, revision: meter.revision } }) as VariantMeterDeleteRequest;
}

type VariantCompSegmentRangeRequest = Extract<HumanVariantRequest, { action: 'edit-comp-segment-range' }>;
export interface VariantCompSegmentRangeDraftCapture {
  review: VariantReview;
  segment: HumanVariantCompSegment;
  expectedCompSegment: VariantCompSegmentRangeRequest['expectedCompSegment'];
  projectName: string;
  variantName: string;
}
function parsedVariantCompSegmentRangeRequest(review: VariantReview, segment: HumanVariantCompSegment, startTick: number, endTick: number): VariantCompSegmentRangeRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-comp-segment-range', ...reviewObservation(review),
    expectedCompSegment: { segmentId: segment.segmentId, createdAt: segment.createdAt, revision: segment.revision }, startTick, endTick }) as VariantCompSegmentRangeRequest;
}
export function variantCompSegmentRangeDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantCompSegment[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an audio comp segment.');
  parsedVariantCompSegmentRangeRequest(review, { segmentId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, trackId: 'Context', takeLaneId: 'Context', startTick: 0, endTick: 1 }, 0, 1);
  const segments = review.comparison.variantCompSegments;
  if (!Array.isArray(segments)) throw new Error('Compare again to obtain complete supported variant audio comp segments.');
  const ids = new Set<string>();
  return segments.map(segment => {
    const parsed = HumanVariantCompSegmentSchema.safeParse(segment);
    if (!parsed.success || ids.has(parsed.data.segmentId)) throw new Error('Compare again to obtain complete supported variant audio comp segments.');
    const frame = parsedVariantCompSegmentRangeRequest(review, parsed.data, parsed.data.startTick, parsed.data.endTick);
    ids.add(parsed.data.segmentId); return { ...parsed.data, ...frame.expectedCompSegment };
  });
}
export function captureVariantCompSegmentRangeDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, segmentId: string): VariantCompSegmentRangeDraftCapture {
  const segments = variantCompSegmentRangeDraftOptions(review, project, variant), segment = segments.find(value => value.segmentId === segmentId);
  if (!segment || !review || !variant) throw new Error('Compare again and choose an existing audio comp segment.');
  const request = parsedVariantCompSegmentRangeRequest(review, segment, segment.startTick, segment.endTick);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantCompSegments: segments } },
    segment: { ...segment }, expectedCompSegment: { ...request.expectedCompSegment }, projectName: project.name, variantName: variant.name };
}
export function variantCompSegmentRangeEditRequest(captured: VariantCompSegmentRangeDraftCapture, project: AIMuseProject, variant: Variant | undefined, startTick: number, endTick: number): VariantCompSegmentRangeRequest {
  const segments = variantCompSegmentRangeDraftOptions(captured.review, project, variant), expected = captured.expectedCompSegment;
  const segment = expected && segments.find(value => value.segmentId === expected.segmentId), original = HumanVariantCompSegmentSchema.safeParse(captured.segment);
  if (!segment || !original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision
    || (['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const).some(field => segment[field] !== original.data[field])) throw new Error('Compare again and reload this audio comp segment before saving. Your draft is still here.');
  const request = parsedVariantCompSegmentRangeRequest(captured.review, segment, startTick, endTick);
  if (request.startTick === original.data.startTick && request.endTick === original.data.endTick) throw new Error('Choose a different range for this existing audio comp segment. Your draft is still here.');
  return { ...request, ...detachedObservation(request), expectedCompSegment: { ...request.expectedCompSegment } };
}

type VariantCompSegmentTakeLaneRequest = Extract<HumanVariantRequest, { action: 'edit-comp-segment-take-lane' }>;
export interface VariantCompSegmentTakeLaneDraftCapture extends VariantCompSegmentRangeDraftCapture {
  lanes: HumanVariantTakeLaneName[];
}
function parsedVariantCompSegmentTakeLaneRequest(review: VariantReview, segment: HumanVariantCompSegment, lane: HumanVariantTakeLaneName): VariantCompSegmentTakeLaneRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-comp-segment-take-lane', ...reviewObservation(review),
    expectedCompSegment: { segmentId: segment.segmentId, createdAt: segment.createdAt, revision: segment.revision },
    expectedTakeLane: { takeLaneId: lane.takeLaneId, createdAt: lane.createdAt, revision: lane.revision } }) as VariantCompSegmentTakeLaneRequest;
}
function variantCompSegmentTakeLaneInputs(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, segmentId: string) {
  const scope = captureVariantCompSegmentRangeDraft(review, project, variant, segmentId), allLanes = variantTakeLaneNameDraftOptions(scope.review, project, variant);
  const lanes = allLanes.filter(lane => lane.trackId === scope.segment.trackId), original = lanes.find(lane => lane.takeLaneId === scope.segment.takeLaneId);
  if (!original) throw new Error('Compare again to obtain the existing audio comp segment take lane.');
  const request = parsedVariantCompSegmentTakeLaneRequest(scope.review, scope.segment, original);
  return { scope, allLanes, lanes, request };
}
export function variantCompSegmentTakeLaneDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, segmentId: string): HumanVariantTakeLaneName[] {
  return variantCompSegmentTakeLaneInputs(review, project, variant, segmentId).lanes.map(lane => ({ ...lane, clipIds: [...lane.clipIds] }));
}
export function captureVariantCompSegmentTakeLaneDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, segmentId: string): VariantCompSegmentTakeLaneDraftCapture {
  const { scope, allLanes, lanes, request } = variantCompSegmentTakeLaneInputs(review, project, variant, segmentId);
  return { ...scope, expectedCompSegment: { ...request.expectedCompSegment },
    review: { ...scope.review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...scope.review.comparison, comparisonCapture: request.expectedComparison, variantTakeLaneNames: allLanes } },
    lanes: lanes.map(lane => ({ ...lane, clipIds: [...lane.clipIds] })) };
}
export function variantCompSegmentTakeLaneEditRequest(captured: VariantCompSegmentTakeLaneDraftCapture, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantCompSegmentTakeLaneRequest {
  const segments = variantCompSegmentRangeDraftOptions(captured.review, project, variant), expected = captured.expectedCompSegment;
  const segment = expected && segments.find(value => value.segmentId === expected.segmentId), original = HumanVariantCompSegmentSchema.safeParse(captured.segment);
  if (!segment || !original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision
    || (['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const).some(field => segment[field] !== original.data[field])) throw new Error('Compare again and reload this audio comp segment before saving. Your draft is still here.');
  const allLanes = variantTakeLaneNameDraftOptions(captured.review, project, variant), lanes = allLanes.filter(lane => lane.trackId === segment.trackId);
  if (!lanes.some(lane => lane.takeLaneId === segment.takeLaneId) || !Array.isArray(captured.lanes) || lanes.length !== captured.lanes.length
    || lanes.some((lane, index) => {
      const originalLane = HumanVariantTakeLaneNameSchema.safeParse(captured.lanes[index]);
      return !originalLane.success || (['takeLaneId', 'createdAt', 'revision', 'name', 'trackId', 'active'] as const).some(field => lane[field] !== originalLane.data[field])
        || lane.clipIds.length !== originalLane.data.clipIds.length || lane.clipIds.some((id, position) => id !== originalLane.data.clipIds[position]);
    })) throw new Error('Compare again and reload the existing audio take lanes before saving. Your draft is still here.');
  const lane = lanes.find(value => value.takeLaneId === takeLaneId);
  if (!lane || lane.takeLaneId === segment.takeLaneId) throw new Error('Choose a different existing take lane on this audio track. Your draft is still here.');
  const request = parsedVariantCompSegmentTakeLaneRequest(captured.review, segment, lane);
  return { ...request, ...detachedObservation(request), expectedCompSegment: { ...request.expectedCompSegment }, expectedTakeLane: { ...request.expectedTakeLane } };
}

type VariantCompSegmentRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-comp-segment' }>;
export type VariantCompSegmentRemovalDraftCapture = VariantCompSegmentRangeDraftCapture;
function parsedVariantCompSegmentRemovalRequest(review: VariantReview, segment: HumanVariantCompSegment): VariantCompSegmentRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-comp-segment', ...reviewObservation(review),
    expectedCompSegment: { segmentId: segment.segmentId, createdAt: segment.createdAt, revision: segment.revision } }) as VariantCompSegmentRemovalRequest;
}
export function variantCompSegmentRemovalDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantCompSegment[] {
  return variantCompSegmentRangeDraftOptions(review, project, variant);
}
export function captureVariantCompSegmentRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, segmentId: string): VariantCompSegmentRemovalDraftCapture {
  const scope = captureVariantCompSegmentRangeDraft(review, project, variant, segmentId), request = parsedVariantCompSegmentRemovalRequest(scope.review, scope.segment);
  return { ...scope, expectedCompSegment: { ...request.expectedCompSegment },
    review: { ...scope.review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...scope.review.comparison, comparisonCapture: request.expectedComparison } } };
}
export function variantCompSegmentRemovalRequest(captured: VariantCompSegmentRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantCompSegmentRemovalRequest {
  const segments = variantCompSegmentRemovalDraftOptions(captured.review, project, variant), expected = captured.expectedCompSegment;
  const segment = expected && segments.find(value => value.segmentId === expected.segmentId), original = HumanVariantCompSegmentSchema.safeParse(captured.segment);
  if (!segment || !original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || segment.createdAt !== expected.createdAt || segment.revision !== expected.revision
    || (['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const).some(field => segment[field] !== original.data[field])) throw new Error('Compare again and reload this audio comp segment before removing it. Your draft is still here.');
  const request = parsedVariantCompSegmentRemovalRequest(captured.review, segment);
  return { ...request, ...detachedObservation(request), expectedCompSegment: { ...request.expectedCompSegment } };
}

type VariantCompSegmentCreationRequest = Extract<HumanVariantRequest, { action: 'add-comp-segment' }>;
export interface VariantCompSegmentCreationDraftCapture {
  review: VariantReview;
  lane: HumanVariantAudioCompTakeLane;
  expectedTrack: VariantCompSegmentCreationRequest['expectedTrack'];
  expectedTakeLane: VariantCompSegmentCreationRequest['expectedTakeLane'];
  projectName: string;
  variantName: string;
}
function parsedVariantCompSegmentCreationRequest(review: VariantReview, lane: HumanVariantAudioCompTakeLane, startTick: number, endTick: number): VariantCompSegmentCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-comp-segment', ...reviewObservation(review),
    expectedTrack: { trackId: lane.track.trackId, createdAt: lane.track.createdAt, revision: lane.track.revision },
    expectedTakeLane: { takeLaneId: lane.takeLaneId, createdAt: lane.createdAt, revision: lane.revision }, startTick, endTick }) as VariantCompSegmentCreationRequest;
}
export function variantCompSegmentCreationDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantAudioCompTakeLane[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an audio take lane.');
  parsedVariantCompSegmentCreationRequest(review, { takeLaneId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', trackId: 'Context', active: false, clipIds: [],
    track: { trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', kind: 'audio' } }, 0, 1);
  const lanes = review.comparison.variantAudioCompTakeLanes;
  if (!Array.isArray(lanes)) throw new Error('Compare again to obtain complete supported variant audio take lanes.');
  const ids = new Set<string>(), tracks = new Map<string, string>();
  return lanes.map(lane => {
    const parsed = HumanVariantAudioCompTakeLaneSchema.safeParse(lane);
    if (!parsed.success || ids.has(parsed.data.takeLaneId)) throw new Error('Compare again to obtain complete supported variant audio take lanes.');
    const track = JSON.stringify(parsed.data.track), prior = tracks.get(parsed.data.trackId);
    if (prior !== undefined && prior !== track) throw new Error('Compare again to obtain consistent audio track originals.');
    ids.add(parsed.data.takeLaneId); tracks.set(parsed.data.trackId, track);
    return parsed.data;
  });
}
export function captureVariantCompSegmentCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantCompSegmentCreationDraftCapture {
  const lanes = variantCompSegmentCreationDraftOptions(review, project, variant), lane = lanes.find(value => value.takeLaneId === takeLaneId);
  if (!lane || !review || !variant) throw new Error('Compare again and choose an existing audio take lane.');
  const request = parsedVariantCompSegmentCreationRequest(review, lane, 0, 1);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantAudioCompTakeLanes: lanes } },
    lane: structuredClone(lane), expectedTrack: { ...request.expectedTrack }, expectedTakeLane: { ...request.expectedTakeLane }, projectName: project.name, variantName: variant.name };
}
export function variantCompSegmentCreationRequest(captured: VariantCompSegmentCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, startTick: number, endTick: number): VariantCompSegmentCreationRequest {
  const lanes = variantCompSegmentCreationDraftOptions(captured.review, project, variant), expected = captured.expectedTakeLane, expectedTrack = captured.expectedTrack;
  const lane = expected && lanes.find(value => value.takeLaneId === expected.takeLaneId), original = HumanVariantAudioCompTakeLaneSchema.safeParse(captured.lane);
  if (!lane || !original.success || !expectedTrack || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision
    || lane.track.trackId !== expectedTrack.trackId || lane.track.createdAt !== expectedTrack.createdAt || lane.track.revision !== expectedTrack.revision
    || JSON.stringify(lane) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this audio take lane before adding the comp segment. Your draft is still here.');
  const request = parsedVariantCompSegmentCreationRequest(captured.review, lane, startTick, endTick);
  return { ...request, ...detachedObservation(request), expectedTrack: { ...request.expectedTrack }, expectedTakeLane: { ...request.expectedTakeLane } };
}

type VariantTakeLaneCreationRequest = Extract<HumanVariantRequest, { action: 'add-take-lane' }>;
export interface VariantTakeLaneCreationDraftCapture {
  review: VariantReview;
  track: HumanVariantTakeLaneCreationTrack;
  expectedTrack: VariantTakeLaneCreationRequest['expectedTrack'];
  projectName: string;
  variantName: string;
}
function parsedVariantTakeLaneCreationRequest(review: VariantReview, track: HumanVariantTakeLaneCreationTrack, name: string): VariantTakeLaneCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-take-lane', ...reviewObservation(review),
    expectedTrack: { trackId: track.trackId, createdAt: track.createdAt, revision: track.revision }, name }) as VariantTakeLaneCreationRequest;
}
export function variantTakeLaneCreationDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneCreationTrack[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a take-lane track.');
  parsedVariantTakeLaneCreationRequest(review, { trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0, name: 'Proposal', kind: 'audio' }, 'Proposal');
  const tracks = review.comparison.variantTakeLaneCreationTracks;
  if (!Array.isArray(tracks)) throw new Error('Compare again to obtain complete supported variant take-lane tracks.');
  const ids = new Set<string>();
  return tracks.map(track => {
    const parsed = HumanVariantTakeLaneCreationTrackSchema.safeParse(track);
    if (!parsed.success || ids.has(parsed.data.trackId)) throw new Error('Compare again to obtain complete supported variant take-lane tracks.');
    ids.add(parsed.data.trackId); return parsed.data;
  });
}
export function captureVariantTakeLaneCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantTakeLaneCreationDraftCapture {
  const tracks = variantTakeLaneCreationDraftOptions(review, project, variant), track = tracks.find(value => value.trackId === trackId);
  if (!track || !review || !variant) throw new Error('Compare again and choose an existing audio or instrument track.');
  const request = parsedVariantTakeLaneCreationRequest(review, track, 'Proposal');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTakeLaneCreationTracks: tracks } },
    track: { ...track }, expectedTrack: { ...request.expectedTrack }, projectName: project.name, variantName: variant.name };
}
export function variantTakeLaneCreationRequest(captured: VariantTakeLaneCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string): VariantTakeLaneCreationRequest {
  const tracks = variantTakeLaneCreationDraftOptions(captured.review, project, variant), expected = captured.expectedTrack;
  const track = expected && tracks.find(value => value.trackId === expected.trackId), original = HumanVariantTakeLaneCreationTrackSchema.safeParse(captured.track);
  if (!track || !original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || track.createdAt !== expected.createdAt || track.revision !== expected.revision || JSON.stringify(track) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this track before creating the take lane. Your draft is still here.');
  const request = parsedVariantTakeLaneCreationRequest(captured.review, track, name);
  return { ...request, ...detachedObservation(request), expectedTrack: { ...request.expectedTrack } };
}

type VariantTakeLaneRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-take-lane' }>;
export interface VariantTakeLaneRemovalDraftCapture {
  review: VariantReview;
  lane: HumanVariantTakeLaneRemoval;
  expectedTakeLane: VariantTakeLaneRemovalRequest['expectedTakeLane'];
  projectName: string;
  variantName: string;
}
function parsedVariantTakeLaneRemovalRequest(review: VariantReview, lane: Pick<HumanVariantTakeLaneRemoval, 'takeLaneId' | 'createdAt' | 'revision'>): VariantTakeLaneRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-take-lane', ...reviewObservation(review),
    expectedTakeLane: { takeLaneId: lane.takeLaneId, createdAt: lane.createdAt, revision: lane.revision } }) as VariantTakeLaneRemovalRequest;
}
export function variantTakeLaneRemovalDraftOptions(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneRemoval[] {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an empty take lane.');
  parsedVariantTakeLaneRemovalRequest(review, { takeLaneId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0 });
  const lanes = review.comparison.variantTakeLaneRemovalValues;
  if (!Array.isArray(lanes)) throw new Error('Compare again to obtain complete supported take lane removal originals.');
  const ids = new Set<string>();
  return lanes.map(lane => {
    const parsed = HumanVariantTakeLaneRemovalSchema.safeParse(lane);
    if (!parsed.success || ids.has(parsed.data.takeLaneId)) throw new Error('Compare again to obtain complete supported take lane removal originals.');
    ids.add(parsed.data.takeLaneId); return parsed.data;
  });
}
function removableVariantTakeLane(lane: HumanVariantTakeLaneRemoval): boolean {
  return !lane.active && lane.clipIds.length === 0 && lane.clipReferenceCount === 0 && lane.compReferenceCount === 0;
}
export function captureVariantTakeLaneRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, takeLaneId: string): VariantTakeLaneRemovalDraftCapture {
  const lanes = variantTakeLaneRemovalDraftOptions(review, project, variant), lane = lanes.find(value => value.takeLaneId === takeLaneId);
  if (!lane || !review || !variant || !removableVariantTakeLane(lane)) throw new Error('Choose an existing empty inactive take lane without clip or comp references.');
  const request = parsedVariantTakeLaneRemovalRequest(review, lane);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTakeLaneRemovalValues: lanes } },
    lane: structuredClone(lane), expectedTakeLane: { ...request.expectedTakeLane }, projectName: project.name, variantName: variant.name };
}
export function variantTakeLaneRemovalRequest(captured: VariantTakeLaneRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTakeLaneRemovalRequest {
  const lanes = variantTakeLaneRemovalDraftOptions(captured.review, project, variant), expected = captured.expectedTakeLane;
  const lane = expected && lanes.find(value => value.takeLaneId === expected.takeLaneId), original = HumanVariantTakeLaneRemovalSchema.safeParse(captured.lane);
  if (!lane || !original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || lane.createdAt !== expected.createdAt || lane.revision !== expected.revision || JSON.stringify(lane) !== JSON.stringify(original.data) || !removableVariantTakeLane(lane)) throw new Error('Compare again and reload this empty take lane before removing it.');
  const request = parsedVariantTakeLaneRemovalRequest(captured.review, lane);
  return { ...request, ...detachedObservation(request), expectedTakeLane: { ...request.expectedTakeLane } };
}

type VariantTrackCreationRequest = Extract<HumanVariantRequest, { action: 'add-track' }>;
export interface VariantTrackCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantTrackCreationContext;
  projectName: string;
  variantName: string;
}
function parsedVariantTrackCreationRequest(review: VariantReview, context: HumanVariantTrackCreationContext, kind: 'audio' | 'instrument', name: string, color: string): VariantTrackCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-track', ...reviewObservation(review),
    expectedTrackCreation: context, kind, name, color }) as VariantTrackCreationRequest;
}
export function variantTrackCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTrackCreationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before creating a track.');
  const parsed = HumanVariantTrackCreationContextSchema.safeParse(review.comparison.variantTrackCreationContext);
  if (!parsed.success) throw new Error('Compare again to obtain the complete variant track order and master before creating a track.');
  parsedVariantTrackCreationRequest(review, parsed.data, 'audio', 'Proposal', '');
  return parsed.data;
}
export function captureVariantTrackCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantTrackCreationDraftCapture {
  const context = variantTrackCreationDraftContext(review, project, variant);
  if (!review || !variant) throw new Error('Compare this active variant again before creating a track.');
  const request = parsedVariantTrackCreationRequest(review, context, 'audio', 'Proposal', '');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTrackCreationContext: request.expectedTrackCreation } },
    context: structuredClone(context), projectName: project.name, variantName: variant.name };
}
export function variantTrackCreationRequest(captured: VariantTrackCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, kind: 'audio' | 'instrument', name: string, color: string): VariantTrackCreationRequest {
  const context = variantTrackCreationDraftContext(captured.review, project, variant), original = HumanVariantTrackCreationContextSchema.safeParse(captured.context);
  if (!original.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(original.data)) throw new Error('Compare again and reload the track order and master before creating a track. Your draft is still here.');
  const request = parsedVariantTrackCreationRequest(captured.review, context, kind, name, color);
  return { ...request, ...detachedObservation(request), expectedTrackCreation: structuredClone(request.expectedTrackCreation) };
}

type VariantTrackRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-track' }>;
export interface VariantTrackRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantTrackRemovalContext;
  track: HumanVariantTrackRemovalOriginal;
  expectedTrack: VariantTrackRemovalRequest['expectedTrack'];
  projectName: string;
  variantName: string;
}
function parsedVariantTrackRemovalRequest(review: VariantReview, context: HumanVariantTrackRemovalContext, track: Pick<HumanVariantTrackRemovalOriginal, 'trackId' | 'createdAt' | 'revision'>): VariantTrackRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-track', ...reviewObservation(review),
    expectedTrackRemoval: context, expectedTrack: { trackId: track.trackId, createdAt: track.createdAt, revision: track.revision } }) as VariantTrackRemovalRequest;
}
export function variantTrackRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTrackRemovalContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an empty track.');
  const parsed = HumanVariantTrackRemovalContextSchema.safeParse(review.comparison.variantTrackRemovalContext);
  if (!parsed.success) throw new Error('Compare again to obtain every complete track removal original and master.');
  parsedVariantTrackRemovalRequest(review, parsed.data, { trackId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0 });
  return parsed.data;
}
function removableVariantTrack(track: HumanVariantTrackRemovalOriginal): boolean {
  return (track.kind === 'audio' || track.kind === 'instrument') && track.empty && track.unreferenced;
}
export function captureVariantTrackRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantTrackRemovalDraftCapture {
  const context = variantTrackRemovalDraftContext(review, project, variant), track = context.tracks.find(original => original.trackId === trackId);
  if (!track || !review || !variant || !removableVariantTrack(track)) throw new Error('Choose an empty top-level audio or instrument track without content or references.');
  const request = parsedVariantTrackRemovalRequest(review, context, track);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantTrackRemovalContext: structuredClone(request.expectedTrackRemoval) } },
    context: structuredClone(context), track: structuredClone(track), expectedTrack: { ...request.expectedTrack }, projectName: project.name, variantName: variant.name };
}
export function variantTrackRemovalRequest(captured: VariantTrackRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTrackRemovalRequest {
  const context = variantTrackRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantTrackRemovalContextSchema.safeParse(captured.context), originalTrack = HumanVariantTrackRemovalOriginalSchema.safeParse(captured.track), expected = captured.expectedTrack;
  const track = expected && context.tracks.find(original => original.trackId === expected.trackId);
  if (!originalContext.success || !originalTrack.success || !track || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || track.createdAt !== expected.createdAt || track.revision !== expected.revision || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(track) !== JSON.stringify(originalTrack.data) || !removableVariantTrack(track)) throw new Error('Compare again and reload this empty track before removing it.');
  const request = parsedVariantTrackRemovalRequest(captured.review, context, track);
  return { ...request, ...detachedObservation(request), expectedTrack: { ...request.expectedTrack }, expectedTrackRemoval: structuredClone(request.expectedTrackRemoval) };
}

type VariantClipRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-clip' }>;
export interface VariantClipRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantClipRemovalContext;
  clip: HumanVariantClipRemovalOriginal;
  track: HumanVariantClipRemovalTrack;
  expectedClip: VariantClipRemovalRequest['expectedClip'];
  projectName: string;
  variantName: string;
}
function parsedVariantClipRemovalRequest(review: VariantReview, context: HumanVariantClipRemovalContext, clip: Pick<HumanVariantClipRemovalOriginal, 'clipId' | 'createdAt' | 'revision'>): VariantClipRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-clip', ...reviewObservation(review),
    expectedClipRemoval: context, expectedClip: { clipId: clip.clipId, createdAt: clip.createdAt, revision: clip.revision } }) as VariantClipRemovalRequest;
}
export function variantClipRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantClipRemovalContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a clip.');
  const parsed = HumanVariantClipRemovalContextSchema.safeParse(review.comparison.variantClipRemovalContext);
  if (!parsed.success) throw new Error('Compare again to obtain every complete clip and track removal original.');
  parsedVariantClipRemovalRequest(review, parsed.data, { clipId: 'Context', createdAt: review.expectedVariant.createdAt, revision: 0 });
  return parsed.data;
}
export function captureVariantClipRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string): VariantClipRemovalDraftCapture {
  const context = variantClipRemovalDraftContext(review, project, variant), clip = context.clips.find(original => original.clipId === clipId), track = clip && context.tracks.find(original => original.trackId === clip.trackId);
  if (!clip || !track || !review || !variant || !isHumanVariantClipRemovalEligible(context, clip)) throw new Error('Choose one audio or MIDI clip on an ordinary track with exact membership and no take-lane links.');
  const request = parsedVariantClipRemovalRequest(review, context, clip);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantClipRemovalContext: structuredClone(request.expectedClipRemoval) } },
    context: structuredClone(context), clip: structuredClone(clip), track: structuredClone(track), expectedClip: { ...request.expectedClip }, projectName: project.name, variantName: variant.name };
}
export function variantClipRemovalRequest(captured: VariantClipRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantClipRemovalRequest {
  const context = variantClipRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantClipRemovalContextSchema.safeParse(captured.context), originalClip = HumanVariantClipRemovalOriginalSchema.safeParse(captured.clip), originalTrack = HumanVariantClipRemovalTrackSchema.safeParse(captured.track), expected = captured.expectedClip;
  const clip = expected && context.clips.find(original => original.clipId === expected.clipId), track = clip && context.tracks.find(original => original.trackId === clip.trackId);
  if (!originalContext.success || !originalClip.success || !originalTrack.success || !clip || !track || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || clip.createdAt !== expected.createdAt || clip.revision !== expected.revision || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data) || JSON.stringify(track) !== JSON.stringify(originalTrack.data) || !isHumanVariantClipRemovalEligible(context, clip)) throw new Error('Compare again and reload this clip before removing it.');
  const request = parsedVariantClipRemovalRequest(captured.review, context, clip);
  return { ...request, ...detachedObservation(request), expectedClip: { ...request.expectedClip }, expectedClipRemoval: structuredClone(request.expectedClipRemoval) };
}

type VariantMidiClipCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-clip' }>;
export interface VariantMidiClipCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiClipCreationContext;
  track: HumanVariantMidiClipCreationTrack;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiClipCreationRequest(review: VariantReview, context: HumanVariantMidiClipCreationContext, track: HumanVariantMidiClipCreationTrack, name: string, startTick: number, durationTicks: number): VariantMidiClipCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-midi-clip', ...reviewObservation(review),
    expectedMidiClipCreation: context, expectedTrack: track, name, range: { startTick, durationTicks } }) as VariantMidiClipCreationRequest;
}
export function variantMidiClipCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiClipCreationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a MIDI owner.');
  const parsed = HumanVariantMidiClipCreationContextSchema.safeParse(review.comparison.variantMidiClipCreationContext);
  if (!parsed.success) throw new Error('Compare again to obtain every complete MIDI owner and clip original.');
  parsedVariantMidiClipCreationRequest(review, parsed.data, parsed.data.tracks[0], 'MIDI clip', 0, 1);
  return parsed.data;
}
export function captureVariantMidiClipCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantMidiClipCreationDraftCapture {
  const context = variantMidiClipCreationDraftContext(review, project, variant), track = context.tracks.find(original => original.trackId === trackId);
  if (!track || !review || !variant || !isHumanVariantMidiClipCreationEligible(context, track)) throw new Error('Choose one original instrument or MIDI owner track.');
  const request = parsedVariantMidiClipCreationRequest(review, context, track, 'MIDI clip', 0, 1);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison, comparisonCapture: request.expectedComparison, variantMidiClipCreationContext: structuredClone(request.expectedMidiClipCreation) } },
    context: structuredClone(request.expectedMidiClipCreation), track: structuredClone(request.expectedTrack), projectName: project.name, variantName: variant.name };
}
export function variantMidiClipCreationRequest(captured: VariantMidiClipCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, name: string, startTick: number, durationTicks: number): VariantMidiClipCreationRequest {
  const context = variantMidiClipCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiClipCreationContextSchema.safeParse(captured.context), originalTrack = HumanVariantMidiClipCreationTrackSchema.safeParse(captured.track);
  const track = originalTrack.success && context.tracks.find(original => original.trackId === originalTrack.data.trackId);
  if (!originalContext.success || !originalTrack.success || !track || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(track) !== JSON.stringify(originalTrack.data) || !isHumanVariantMidiClipCreationEligible(context, track)) throw new Error('Compare again and reload this MIDI owner before creating a clip.');
  const request = parsedVariantMidiClipCreationRequest(captured.review, context, track, name, startTick, durationTicks);
  return { ...request, ...detachedObservation(request), expectedTrack: structuredClone(request.expectedTrack), expectedMidiClipCreation: structuredClone(request.expectedMidiClipCreation), range: { ...request.range } };
}
type VariantMidiNoteCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-note' }>;
export interface VariantMidiNoteCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  projectName: string;
  variantName: string;
}
const variantMidiNoteCaptureValue: HumanVariantMidiNoteCreationValue = { startTick: 0, durationTicks: 1, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
function parsedVariantMidiNoteCreationRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, note: HumanVariantMidiNoteCreationValue): VariantMidiNoteCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-midi-note', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiNoteCreation: context, expectedClip: clip, note }) as VariantMidiNoteCreationRequest;
}
export function variantMidiNoteCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a MIDI clip.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantMidiNoteCreationContextSchema.safeParse(review.comparison.variantMidiNoteCreationContext);
  if (!parsed.success) throw new Error('Compare again to obtain every complete MIDI clip and content original.');
  return parsed.data;
}
export function captureVariantMidiNoteCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string): VariantMidiNoteCreationDraftCapture {
  const context = variantMidiNoteCreationDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId);
  if (!clip || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI clip on an instrument or MIDI owner.');
  const request = parsedVariantMidiNoteCreationRequest(review, context, clip, variantMidiNoteCaptureValue);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiNoteCreation) } },
    context: structuredClone(request.expectedMidiNoteCreation), clip: structuredClone(request.expectedClip), projectName: project.name, variantName: variant.name };
}
export function variantMidiNoteCreationRequest(captured: VariantMidiNoteCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, note: HumanVariantMidiNoteCreationValue): VariantMidiNoteCreationRequest {
  const context = variantMidiNoteCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context), originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId);
  if (!originalContext.success || !originalClip.success || !clip || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this MIDI clip before creating a note.');
  const request = parsedVariantMidiNoteCreationRequest(captured.review, context, clip, note);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedMidiNoteCreation: structuredClone(request.expectedMidiNoteCreation), note: { ...request.note } };
}


type VariantMidiPitchBendCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-pitch-bend' }>;
export interface VariantMidiPitchBendCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  projectName: string;
  variantName: string;
}
const variantMidiPitchBendCaptureValue: HumanVariantMidiPitchBendCreationValue = { tick: 0, value: 0, channel: 0 };
function parsedVariantMidiPitchBendCreationRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, pitchBend: HumanVariantMidiPitchBendCreationValue): VariantMidiPitchBendCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-midi-pitch-bend', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiPitchBendCreation: context, expectedClip: clip, pitchBend }) as VariantMidiPitchBendCreationRequest;
}
export function variantMidiPitchBendCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiPitchBendCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string): VariantMidiPitchBendCreationDraftCapture {
  const context = variantMidiPitchBendCreationDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId);
  if (!clip || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI clip on an instrument or MIDI owner.');
  const request = parsedVariantMidiPitchBendCreationRequest(review, context, clip, variantMidiPitchBendCaptureValue);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiPitchBendCreation) } },
    context: structuredClone(request.expectedMidiPitchBendCreation), clip: structuredClone(request.expectedClip), projectName: project.name, variantName: variant.name };
}
export function variantMidiPitchBendCreationRequest(captured: VariantMidiPitchBendCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, pitchBend: HumanVariantMidiPitchBendCreationValue): VariantMidiPitchBendCreationRequest {
  const context = variantMidiPitchBendCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context), originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId);
  if (!originalContext.success || !originalClip.success || !clip || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this MIDI clip before creating a pitch bend.');
  const request = parsedVariantMidiPitchBendCreationRequest(captured.review, context, clip, pitchBend);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedMidiPitchBendCreation: structuredClone(request.expectedMidiPitchBendCreation), pitchBend: { ...request.pitchBend } };
}

type VariantMidiControlCreationRequest = Extract<HumanVariantRequest, { action: 'add-midi-control' }>;
export interface VariantMidiControlCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  projectName: string;
  variantName: string;
}
const variantMidiControlCaptureValue: HumanVariantMidiControlCreationValue = { tick: 0, controller: 7, value: 0.8, channel: 0 };
function parsedVariantMidiControlCreationRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, control: HumanVariantMidiControlCreationValue): VariantMidiControlCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-midi-control', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiControlCreation: context, expectedClip: clip, control }) as VariantMidiControlCreationRequest;
}
export function variantMidiControlCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiControlCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string): VariantMidiControlCreationDraftCapture {
  const context = variantMidiControlCreationDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId);
  if (!clip || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI clip on an instrument or MIDI owner.');
  const request = parsedVariantMidiControlCreationRequest(review, context, clip, variantMidiControlCaptureValue);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiControlCreation) } },
    context: structuredClone(request.expectedMidiControlCreation), clip: structuredClone(request.expectedClip), projectName: project.name, variantName: variant.name };
}
export function variantMidiControlCreationRequest(captured: VariantMidiControlCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, control: HumanVariantMidiControlCreationValue): VariantMidiControlCreationRequest {
  const context = variantMidiControlCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context), originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId);
  if (!originalContext.success || !originalClip.success || !clip || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this MIDI clip before creating a control.');
  const request = parsedVariantMidiControlCreationRequest(captured.review, context, clip, control);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedMidiControlCreation: structuredClone(request.expectedMidiControlCreation), control: { ...request.control } };
}

type VariantAutomationPointEditRequest = Extract<HumanVariantRequest, { action: 'edit-automation-point' }>;
export interface VariantAutomationPointEditDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointEditContext; lane: HumanVariantAutomationLaneOriginal;
  point: HumanVariantAutomationPointOriginal; pointId: string; projectName: string; variantName: string;
}
function parsedVariantAutomationPointEditRequest(review: VariantReview, context: HumanVariantAutomationPointEditContext, lane: HumanVariantAutomationLaneOriginal, original: HumanVariantAutomationPointOriginal, point: HumanVariantAutomationPointValue): VariantAutomationPointEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-automation-point', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedAutomationPointEdit: context, expectedLane: lane, expectedPoint: original, point }) as VariantAutomationPointEditRequest;
}
export function variantAutomationPointEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing an automation lane.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantAutomationPointEditContextSchema.safeParse(includeSamplerZoneGain ? review.comparison.variantSamplerZoneAutomationPointEditContext ?? review.comparison.variantAutomationPointEditContext : review.comparison.variantAutomationPointEditContext);
  if (!parsed.success) throw new Error('Compare again to obtain complete automation point and target-owner originals.');
  return parsed.data;
}
export function captureVariantAutomationPointEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointId: string, includeSamplerZoneGain = false): VariantAutomationPointEditDraftCapture {
  const context = variantAutomationPointEditDraftContext(review, project, variant, includeSamplerZoneGain), lane = context.lanes.find(original => original.id === laneId), point = lane?.points.find(original => original.id === pointId);
  if (!lane || !point || !review || !variant || !(isHumanVariantAutomationPointEditEligible(context, lane) || includeSamplerZoneGain && isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Choose one original automation point on its declared owner and target.');
  const value = { tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) };
  const request = parsedVariantAutomationPointEditRequest(review, context, lane, point, value);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, ...(request.expectedAutomationPointEdit.samplerZoneDevices === undefined ? { variantAutomationPointEditContext: structuredClone(request.expectedAutomationPointEdit) } : { variantSamplerZoneAutomationPointEditContext: structuredClone(request.expectedAutomationPointEdit) }) } },
    context: structuredClone(request.expectedAutomationPointEdit), lane: structuredClone(request.expectedLane), point: structuredClone(request.expectedPoint), pointId: request.expectedPoint.id, projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointEditRequest(captured: VariantAutomationPointEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, point: HumanVariantAutomationPointValue): VariantAutomationPointEditRequest {
  const context = variantAutomationPointEditDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context),
    originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), originalPoint = HumanVariantAutomationPointOriginalSchema.safeParse(captured.point);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id), target = lane && originalPoint.success && lane.points.find(original => original.id === originalPoint.data.id);
  if (!originalContext.success || !originalLane.success || !originalPoint.success || !lane || !target || !variant || captured.pointId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data)
    || JSON.stringify(target) !== JSON.stringify(originalPoint.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original automation point before editing.');
  const request = parsedVariantAutomationPointEditRequest(captured.review, context, lane, target, point);
  if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined && (request.point.value < 0 || request.point.value > 1)) throw new Error('Sampler zone point values must be normalized from 0 to 1.');
  if (sameHumanVariantAutomationPointValue(request.expectedPoint, request.point)) throw new Error('Change at least one automation point value before submitting this edit.');
  return { ...request, ...detachedObservation(request),
    expectedAutomationPointEdit: structuredClone(request.expectedAutomationPointEdit), expectedLane: structuredClone(request.expectedLane), expectedPoint: structuredClone(request.expectedPoint), point: { ...request.point } };
}



type VariantAutomationPointRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-point' }>;
export type VariantAutomationPointRemovalDraftCapture = VariantAutomationPointEditDraftCapture;
export function variantAutomationPointRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationPointEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationPointRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointId: string, includeSamplerZoneGain = false): VariantAutomationPointRemovalDraftCapture {
  return captureVariantAutomationPointEditDraft(review, project, variant, laneId, pointId, includeSamplerZoneGain);
}
export function variantAutomationPointRemovalRequest(captured: VariantAutomationPointRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantAutomationPointRemovalRequest {
  const context = variantAutomationPointRemovalDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context),
    originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), originalPoint = HumanVariantAutomationPointOriginalSchema.safeParse(captured.point);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id), target = lane && originalPoint.success && lane.points.find(original => original.id === originalPoint.data.id);
  if (!originalContext.success || !originalLane.success || !originalPoint.success || !lane || !target || !variant || captured.pointId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data)
    || JSON.stringify(target) !== JSON.stringify(originalPoint.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original automation point before removing it.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-automation-point', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointRemoval: context, expectedLane: lane, expectedPoint: target }) as VariantAutomationPointRemovalRequest;
  return { ...request, ...detachedObservation(request),
    expectedAutomationPointRemoval: structuredClone(request.expectedAutomationPointRemoval), expectedLane: structuredClone(request.expectedLane), expectedPoint: structuredClone(request.expectedPoint) };
}




type VariantAutomationLaneEditRequest = Extract<HumanVariantRequest, { action: 'edit-automation-lane' }>;
export interface VariantAutomationLaneEditDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointEditContext; lane: HumanVariantAutomationLaneOriginal; projectName: string; variantName: string;
}
function parsedVariantAutomationLaneEditRequest(review: VariantReview, context: HumanVariantAutomationPointEditContext, lane: HumanVariantAutomationLaneOriginal, flags: HumanVariantAutomationLaneFlags): VariantAutomationLaneEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-automation-lane', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedAutomationLaneEdit: context, expectedLane: lane, flags }) as VariantAutomationLaneEditRequest;
}
export function variantAutomationLaneEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationPointEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationLaneEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, includeSamplerZoneGain = false): VariantAutomationLaneEditDraftCapture {
  const context = variantAutomationLaneEditDraftContext(review, project, variant, includeSamplerZoneGain), lane = context.lanes.find(original => original.id === laneId);
  if (!lane || !review || !variant || !(isHumanVariantAutomationPointEditEligible(context, lane) || includeSamplerZoneGain && isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Choose one original automation lane on its declared owner and target.');
  const request = parsedVariantAutomationLaneEditRequest(review, context, lane, { armed: lane.armed, visible: lane.visible });
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, ...(request.expectedAutomationLaneEdit.samplerZoneDevices === undefined ? { variantAutomationPointEditContext: structuredClone(request.expectedAutomationLaneEdit) } : { variantSamplerZoneAutomationPointEditContext: structuredClone(request.expectedAutomationLaneEdit) }) } },
    context: structuredClone(request.expectedAutomationLaneEdit), lane: structuredClone(request.expectedLane), projectName: project.name, variantName: variant.name };
}
export function variantAutomationLaneEditRequest(captured: VariantAutomationLaneEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, flags: HumanVariantAutomationLaneFlags): VariantAutomationLaneEditRequest {
  const context = variantAutomationLaneEditDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context), originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id), next = HumanVariantAutomationLaneFlagsSchema.parse(flags);
  if (!originalContext.success || !originalLane.success || !lane || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original lane before editing its flags.');
  if (sameHumanVariantAutomationLaneFlags(lane, next)) throw new Error('Change at least one lane flag before submitting this edit.');
  const request = parsedVariantAutomationLaneEditRequest(captured.review, context, lane, next);
  return { ...request, ...detachedObservation(request),
    expectedAutomationLaneEdit: structuredClone(request.expectedAutomationLaneEdit), expectedLane: structuredClone(request.expectedLane), flags: { ...request.flags } };
}


type VariantAutomationLaneRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-lane' }>;
export type VariantAutomationLaneRemovalDraftCapture = VariantAutomationLaneEditDraftCapture;
export function variantAutomationLaneRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationLaneEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationLaneRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, includeSamplerZoneGain = false): VariantAutomationLaneRemovalDraftCapture {
  return captureVariantAutomationLaneEditDraft(review, project, variant, laneId, includeSamplerZoneGain);
}
export function variantAutomationLaneRemovalRequest(captured: VariantAutomationLaneRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantAutomationLaneRemovalRequest {
  const context = variantAutomationLaneRemovalDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context), originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id);
  if (!originalContext.success || !originalLane.success || !lane || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original automation lane before removing it.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-automation-lane', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationLaneRemoval: context, expectedLane: lane }) as VariantAutomationLaneRemovalRequest;
  return { ...request, ...detachedObservation(request),
    expectedAutomationLaneRemoval: structuredClone(request.expectedAutomationLaneRemoval), expectedLane: structuredClone(request.expectedLane) };
}


type VariantAutomationLaneBypassEditRequest = Extract<HumanVariantRequest, { action: 'edit-automation-lane-bypass' }>;
export type VariantAutomationLaneBypassEditDraftCapture = VariantAutomationLaneEditDraftCapture;
export function variantAutomationLaneBypassEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationLaneEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationLaneBypassEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, includeSamplerZoneGain = false): VariantAutomationLaneBypassEditDraftCapture {
  return captureVariantAutomationLaneEditDraft(review, project, variant, laneId, includeSamplerZoneGain);
}
export function variantAutomationLaneBypassEditRequest(captured: VariantAutomationLaneBypassEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, bypassed: boolean): VariantAutomationLaneBypassEditRequest {
  const context = variantAutomationLaneBypassEditDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context), originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id), next = HumanVariantAutomationLaneBypassSchema.parse(bypassed);
  if (!originalContext.success || !originalLane.success || !lane || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original lane before editing bypass.');
  if (sameHumanVariantAutomationLaneBypass(lane, next)) throw new Error('Change lane bypass before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-automation-lane-bypass', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationLaneBypassEdit: context, expectedLane: lane, bypassed: next }) as VariantAutomationLaneBypassEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedAutomationLaneBypassEdit: structuredClone(request.expectedAutomationLaneBypassEdit), expectedLane: structuredClone(request.expectedLane) };
}

type VariantAutomationLaneCreationRequest = Extract<HumanVariantRequest, { action: 'add-automation-lane' }>;
type VariantAutomationLaneCreationTrack = HumanVariantAutomationPointEditContext['tracks'][number];
type VariantAutomationLaneCreationTarget = HumanVariantAutomationLaneOriginal['target'];
export interface VariantAutomationLaneCreationDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointEditContext; track: VariantAutomationLaneCreationTrack; target: VariantAutomationLaneCreationTarget; projectName: string; variantName: string;
}
function parsedVariantAutomationLaneCreationRequest(review: VariantReview, context: HumanVariantAutomationPointEditContext, track: VariantAutomationLaneCreationTrack, target: VariantAutomationLaneCreationTarget): VariantAutomationLaneCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-automation-lane', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedAutomationLaneCreation: context, expectedTrack: track, target }) as VariantAutomationLaneCreationRequest;
}
export function variantAutomationLaneCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationPointEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationLaneCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, target: VariantAutomationLaneCreationTarget, includeSamplerZoneGain = false): VariantAutomationLaneCreationDraftCapture {
  const context = variantAutomationLaneCreationDraftContext(review, project, variant, includeSamplerZoneGain), track = context.tracks.find(original => original.id === trackId);
  if (!track || !review || !variant || !(isHumanVariantAutomationLaneCreationEligible(context, track.id, target) || includeSamplerZoneGain && isHumanVariantSamplerZoneLaneCreationEligible(context, track.id, target))) throw new Error('Choose one original non-folder owner and an eligible target without an existing lane.');
  const request = parsedVariantAutomationLaneCreationRequest(review, context, track, target);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, ...(request.expectedAutomationLaneCreation.samplerZoneDevices === undefined ? { variantAutomationPointEditContext: structuredClone(request.expectedAutomationLaneCreation) } : { variantSamplerZoneAutomationPointEditContext: structuredClone(request.expectedAutomationLaneCreation) }) } },
    context: structuredClone(request.expectedAutomationLaneCreation), track: structuredClone(request.expectedTrack), target: structuredClone(request.target), projectName: project.name, variantName: variant.name };
}
export function variantAutomationLaneCreationRequest(captured: VariantAutomationLaneCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantAutomationLaneCreationRequest {
  const context = variantAutomationLaneCreationDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context);
  const track = context.tracks.find(original => original.id === captured.track?.id);
  if (!originalContext.success || !track || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(track) !== JSON.stringify(captured.track) || !(isHumanVariantAutomationLaneCreationEligible(context, track.id, captured.target) || isHumanVariantSamplerZoneLaneCreationEligible(context, track.id, captured.target))) throw new Error('Compare again and reload this original owner and target before creating a lane.');
  const request = parsedVariantAutomationLaneCreationRequest(captured.review, context, track, captured.target);
  return { ...request, ...detachedObservation(request),
    expectedAutomationLaneCreation: structuredClone(request.expectedAutomationLaneCreation), expectedTrack: structuredClone(request.expectedTrack), target: structuredClone(request.target) };
}

type VariantAutomationPointCreationRequest = Extract<HumanVariantRequest, { action: 'add-automation-point' }>;
export interface VariantAutomationPointCreationDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointEditContext; lane: HumanVariantAutomationLaneOriginal; projectName: string; variantName: string;
}
const variantAutomationPointCaptureValue: HumanVariantAutomationPointValue = { tick: 0, value: 0, curve: 'linear' };
function parsedVariantAutomationPointCreationRequest(review: VariantReview, context: HumanVariantAutomationPointEditContext, lane: HumanVariantAutomationLaneOriginal, point: HumanVariantAutomationPointValue): VariantAutomationPointCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-automation-point', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedAutomationPointCreation: context, expectedLane: lane, point }) as VariantAutomationPointCreationRequest;
}
export function variantAutomationPointCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext {
  return variantAutomationPointEditDraftContext(review, project, variant, includeSamplerZoneGain);
}
export function captureVariantAutomationPointCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, includeSamplerZoneGain = false): VariantAutomationPointCreationDraftCapture {
  const context = variantAutomationPointCreationDraftContext(review, project, variant, includeSamplerZoneGain), lane = context.lanes.find(original => original.id === laneId);
  if (!lane || !review || !variant || !(isHumanVariantAutomationPointEditEligible(context, lane) || includeSamplerZoneGain && isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Choose one original automation lane on its declared owner and target.');
  const request = parsedVariantAutomationPointCreationRequest(review, context, lane, variantAutomationPointCaptureValue);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, ...(request.expectedAutomationPointCreation.samplerZoneDevices === undefined ? { variantAutomationPointEditContext: structuredClone(request.expectedAutomationPointCreation) } : { variantSamplerZoneAutomationPointEditContext: structuredClone(request.expectedAutomationPointCreation) }) } },
    context: structuredClone(request.expectedAutomationPointCreation), lane: structuredClone(request.expectedLane), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointCreationRequest(captured: VariantAutomationPointCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, point: HumanVariantAutomationPointValue): VariantAutomationPointCreationRequest {
  const context = variantAutomationPointCreationDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), originalContext = HumanVariantAutomationPointEditContextSchema.safeParse(captured.context), originalLane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane);
  const lane = originalLane.success && context.lanes.find(original => original.id === originalLane.data.id);
  if (!originalContext.success || !originalLane.success || !lane || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(lane) !== JSON.stringify(originalLane.data) || !(isHumanVariantAutomationPointEditEligible(context, lane) || isHumanVariantSamplerZonePointEditEligible(context, lane))) throw new Error('Compare again and reload this original automation lane before creating a point.');
  const request = parsedVariantAutomationPointCreationRequest(captured.review, context, lane, point);
  if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined && (request.point.value < 0 || request.point.value > 1)) throw new Error('Sampler zone point values must be normalized from 0 to 1.');
  return { ...request, ...detachedObservation(request),
    expectedAutomationPointCreation: structuredClone(request.expectedAutomationPointCreation), expectedLane: structuredClone(request.expectedLane), point: { ...request.point } };
}

type VariantMidiPitchBendEditRequest = Extract<HumanVariantRequest, { action: 'edit-midi-pitch-bend' }>;
export interface VariantMidiPitchBendEditDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  pitchBend: HumanVariantMidiPitchBendOriginal;
  pitchBendId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiPitchBendEditRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiPitchBendOriginal, pitchBend: HumanVariantMidiPitchBendCreationValue): VariantMidiPitchBendEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-midi-pitch-bend', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiPitchBendEdit: context, expectedClip: clip, expectedPitchBend: original, pitchBend }) as VariantMidiPitchBendEditRequest;
}
export function variantMidiPitchBendEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiPitchBendEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, pitchBendId: string): VariantMidiPitchBendEditDraftCapture {
  const context = variantMidiPitchBendEditDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), pitchBend = clip?.pitchBends.find(original => original.id === pitchBendId);
  if (!clip || !pitchBend || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI pitch bend on an instrument or MIDI owner.');
  const value = { tick: pitchBend.tick, value: pitchBend.value, channel: pitchBend.channel };
  const request = parsedVariantMidiPitchBendEditRequest(review, context, clip, pitchBend, value);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiPitchBendEdit) } },
    context: structuredClone(request.expectedMidiPitchBendEdit), clip: structuredClone(request.expectedClip), pitchBend: structuredClone(request.expectedPitchBend), pitchBendId: request.expectedPitchBend.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiPitchBendEditRequest(captured: VariantMidiPitchBendEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, pitchBend: HumanVariantMidiPitchBendCreationValue): VariantMidiPitchBendEditRequest {
  const context = variantMidiPitchBendEditDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalPitchBend = HumanVariantMidiPitchBendOriginalSchema.safeParse(captured.pitchBend);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalPitchBend.success && clip.pitchBends.find(original => original.id === originalPitchBend.data.id);
  if (!originalContext.success || !originalClip.success || !originalPitchBend.success || !clip || !target || !variant || captured.pitchBendId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalPitchBend.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI pitch bend before editing.');
  const request = parsedVariantMidiPitchBendEditRequest(captured.review, context, clip, target, pitchBend);
  if (sameHumanVariantMidiPitchBendValue(request.expectedPitchBend, request.pitchBend)) throw new Error('Change at least one musical pitch-bend value before submitting this edit.');
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedPitchBend: structuredClone(request.expectedPitchBend), expectedMidiPitchBendEdit: structuredClone(request.expectedMidiPitchBendEdit), pitchBend: { ...request.pitchBend } };
}


type VariantMidiControlEditRequest = Extract<HumanVariantRequest, { action: 'edit-midi-control' }>;
export interface VariantMidiControlEditDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  control: HumanVariantMidiControlOriginal;
  controlId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiControlEditRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiControlOriginal, control: HumanVariantMidiControlCreationValue): VariantMidiControlEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-midi-control', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiControlEdit: context, expectedClip: clip, expectedControl: original, control }) as VariantMidiControlEditRequest;
}
export function variantMidiControlEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiControlEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, controlId: string): VariantMidiControlEditDraftCapture {
  const context = variantMidiControlEditDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), control = clip?.controls.find(original => original.id === controlId);
  if (!clip || !control || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI controller on an instrument or MIDI owner.');
  const value = { tick: control.tick, controller: control.controller, value: control.value, channel: control.channel };
  const request = parsedVariantMidiControlEditRequest(review, context, clip, control, value);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiControlEdit) } },
    context: structuredClone(request.expectedMidiControlEdit), clip: structuredClone(request.expectedClip), control: structuredClone(request.expectedControl), controlId: request.expectedControl.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiControlEditRequest(captured: VariantMidiControlEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, control: HumanVariantMidiControlCreationValue): VariantMidiControlEditRequest {
  const context = variantMidiControlEditDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalControl = HumanVariantMidiControlOriginalSchema.safeParse(captured.control);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalControl.success && clip.controls.find(original => original.id === originalControl.data.id);
  if (!originalContext.success || !originalClip.success || !originalControl.success || !clip || !target || !variant || captured.controlId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalControl.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI controller before editing.');
  const request = parsedVariantMidiControlEditRequest(captured.review, context, clip, target, control);
  if (sameHumanVariantMidiControlValue(request.expectedControl, request.control)) throw new Error('Change at least one musical controller value before submitting this edit.');
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedControl: structuredClone(request.expectedControl), expectedMidiControlEdit: structuredClone(request.expectedMidiControlEdit), control: { ...request.control } };
}


type VariantMidiNoteEditRequest = Extract<HumanVariantRequest, { action: 'edit-midi-note' }>;
export interface VariantMidiNoteEditDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  note: HumanVariantMidiNoteOriginal;
  noteId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiNoteEditRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiNoteOriginal, note: HumanVariantMidiNoteCreationValue): VariantMidiNoteEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-midi-note', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiNoteEdit: context, expectedClip: clip, expectedNote: original, note }) as VariantMidiNoteEditRequest;
}
export function variantMidiNoteEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiNoteEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, noteId: string): VariantMidiNoteEditDraftCapture {
  const context = variantMidiNoteEditDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), note = clip?.notes.find(original => original.id === noteId);
  if (!clip || !note || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI note on an instrument or MIDI owner.');
  const value = { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability };
  const request = parsedVariantMidiNoteEditRequest(review, context, clip, note, value);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiNoteEdit) } },
    context: structuredClone(request.expectedMidiNoteEdit), clip: structuredClone(request.expectedClip), note: structuredClone(request.expectedNote), noteId: request.expectedNote.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiNoteEditRequest(captured: VariantMidiNoteEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, note: HumanVariantMidiNoteCreationValue): VariantMidiNoteEditRequest {
  const context = variantMidiNoteEditDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalNote = HumanVariantMidiNoteOriginalSchema.safeParse(captured.note);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalNote.success && clip.notes.find(original => original.id === originalNote.data.id);
  if (!originalContext.success || !originalClip.success || !originalNote.success || !clip || !target || !variant || captured.noteId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalNote.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI note before editing.');
  const request = parsedVariantMidiNoteEditRequest(captured.review, context, clip, target, note);
  if (sameHumanVariantMidiNoteValue(request.expectedNote, request.note)) throw new Error('Change at least one musical note value before submitting this edit.');
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedNote: structuredClone(request.expectedNote), expectedMidiNoteEdit: structuredClone(request.expectedMidiNoteEdit), note: { ...request.note } };
}

type VariantMidiNoteRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-note' }>;
export interface VariantMidiNoteRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  note: HumanVariantMidiNoteOriginal;
  noteId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiNoteRemovalRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiNoteOriginal): VariantMidiNoteRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-midi-note', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiNoteRemoval: context, expectedClip: clip, expectedNote: original }) as VariantMidiNoteRemovalRequest;
}
export function variantMidiNoteRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiNoteRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, noteId: string): VariantMidiNoteRemovalDraftCapture {
  const context = variantMidiNoteRemovalDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), note = clip?.notes.find(original => original.id === noteId);
  if (!clip || !note || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI note on an instrument or MIDI owner.');
  const request = parsedVariantMidiNoteRemovalRequest(review, context, clip, note);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiNoteRemoval) } },
    context: structuredClone(request.expectedMidiNoteRemoval), clip: structuredClone(request.expectedClip), note: structuredClone(request.expectedNote), noteId: request.expectedNote.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiNoteRemovalRequest(captured: VariantMidiNoteRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMidiNoteRemovalRequest {
  const context = variantMidiNoteRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalNote = HumanVariantMidiNoteOriginalSchema.safeParse(captured.note);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalNote.success && clip.notes.find(original => original.id === originalNote.data.id);
  if (!originalContext.success || !originalClip.success || !originalNote.success || !clip || !target || !variant || captured.noteId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalNote.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI note before removing it.');
  const request = parsedVariantMidiNoteRemovalRequest(captured.review, context, clip, target);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedNote: structuredClone(request.expectedNote), expectedMidiNoteRemoval: structuredClone(request.expectedMidiNoteRemoval) };
}


type VariantMidiPitchBendRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-pitch-bend' }>;
export interface VariantMidiPitchBendRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  pitchBend: HumanVariantMidiPitchBendOriginal;
  pitchBendId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiPitchBendRemovalRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiPitchBendOriginal): VariantMidiPitchBendRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-midi-pitch-bend', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiPitchBendRemoval: context, expectedClip: clip, expectedPitchBend: original }) as VariantMidiPitchBendRemovalRequest;
}
export function variantMidiPitchBendRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiPitchBendRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, pitchBendId: string): VariantMidiPitchBendRemovalDraftCapture {
  const context = variantMidiPitchBendRemovalDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), pitchBend = clip?.pitchBends.find(original => original.id === pitchBendId);
  if (!clip || !pitchBend || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI pitch bend on an instrument or MIDI owner.');
  const request = parsedVariantMidiPitchBendRemovalRequest(review, context, clip, pitchBend);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiPitchBendRemoval) } },
    context: structuredClone(request.expectedMidiPitchBendRemoval), clip: structuredClone(request.expectedClip), pitchBend: structuredClone(request.expectedPitchBend), pitchBendId: request.expectedPitchBend.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiPitchBendRemovalRequest(captured: VariantMidiPitchBendRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMidiPitchBendRemovalRequest {
  const context = variantMidiPitchBendRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalPitchBend = HumanVariantMidiPitchBendOriginalSchema.safeParse(captured.pitchBend);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalPitchBend.success && clip.pitchBends.find(original => original.id === originalPitchBend.data.id);
  if (!originalContext.success || !originalClip.success || !originalPitchBend.success || !clip || !target || !variant || captured.pitchBendId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalPitchBend.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI pitch bend before removing it.');
  const request = parsedVariantMidiPitchBendRemovalRequest(captured.review, context, clip, target);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedPitchBend: structuredClone(request.expectedPitchBend), expectedMidiPitchBendRemoval: structuredClone(request.expectedMidiPitchBendRemoval) };
}

type VariantMidiControlRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-control' }>;
export interface VariantMidiControlRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantMidiNoteCreationContext;
  clip: HumanVariantMidiNoteCreationClip;
  control: HumanVariantMidiControlOriginal;
  controlId: string;
  projectName: string;
  variantName: string;
}
function parsedVariantMidiControlRemovalRequest(review: VariantReview, context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip, original: HumanVariantMidiControlOriginal): VariantMidiControlRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-midi-control', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedMidiControlRemoval: context, expectedClip: clip, expectedControl: original }) as VariantMidiControlRemovalRequest;
}
export function variantMidiControlRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteCreationContext {
  return variantMidiNoteCreationDraftContext(review, project, variant);
}
export function captureVariantMidiControlRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, clipId: string, controlId: string): VariantMidiControlRemovalDraftCapture {
  const context = variantMidiControlRemovalDraftContext(review, project, variant), clip = context.clips.find(original => original.original.clipId === clipId), control = clip?.controls.find(original => original.id === controlId);
  if (!clip || !control || !review || !variant || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Choose one original MIDI controller on an instrument or MIDI owner.');
  const request = parsedVariantMidiControlRemovalRequest(review, context, clip, control);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantMidiNoteCreationContext: structuredClone(request.expectedMidiControlRemoval) } },
    context: structuredClone(request.expectedMidiControlRemoval), clip: structuredClone(request.expectedClip), control: structuredClone(request.expectedControl), controlId: request.expectedControl.id, projectName: project.name, variantName: variant.name };
}
export function variantMidiControlRemovalRequest(captured: VariantMidiControlRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMidiControlRemovalRequest {
  const context = variantMidiControlRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantMidiNoteCreationContextSchema.safeParse(captured.context),
    originalClip = HumanVariantMidiNoteCreationClipSchema.safeParse(captured.clip), originalControl = HumanVariantMidiControlOriginalSchema.safeParse(captured.control);
  const clip = originalClip.success && context.clips.find(original => original.original.clipId === originalClip.data.original.clipId), target = clip && originalControl.success && clip.controls.find(original => original.id === originalControl.data.id);
  if (!originalContext.success || !originalClip.success || !originalControl.success || !clip || !target || !variant || captured.controlId !== target.id
    || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(clip) !== JSON.stringify(originalClip.data)
    || JSON.stringify(target) !== JSON.stringify(originalControl.data) || !isHumanVariantMidiNoteCreationEligible(context, clip)) throw new Error('Compare again and reload this original MIDI controller before removing it.');
  const request = parsedVariantMidiControlRemovalRequest(captured.review, context, clip, target);
  return { ...request, ...detachedObservation(request),
    expectedClip: structuredClone(request.expectedClip), expectedControl: structuredClone(request.expectedControl), expectedMidiControlRemoval: structuredClone(request.expectedMidiControlRemoval) };
}

type VariantDeviceBypassEditRequest = Extract<HumanVariantRequest, { action: 'edit-device-bypass' }>;
export interface VariantDeviceBypassEditDraftCapture {
  review: VariantReview; context: HumanVariantDeviceBypassEditContext; device: HumanVariantDeviceOriginal; projectName: string; variantName: string;
}
function parsedVariantDeviceBypassEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, bypassed: boolean): VariantDeviceBypassEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-device-bypass', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceBypassEdit: context, expectedDevice: device, bypassed }) as VariantDeviceBypassEditRequest;
}
export function variantDeviceBypassEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantDeviceBypassEditContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a recorded device.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantDeviceBypassEditContextSchema.safeParse(review.comparison.variantDeviceBypassEditContext);
  if (!parsed.success) throw new Error('Compare again to obtain complete recorded devices and owner originals.');
  return parsed.data;
}
export function captureVariantDeviceBypassEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantDeviceBypassEditDraftCapture {
  const context = variantDeviceBypassEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new Error('Choose one original recorded device on its declared owner.');
  const request = parsedVariantDeviceBypassEditRequest(review, context, device, device.bypassed);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDeviceBypassEdit) } },
    context: structuredClone(request.expectedDeviceBypassEdit), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantDeviceBypassEditRequest(captured: VariantDeviceBypassEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, bypassed: boolean): VariantDeviceBypassEditRequest {
  const context = variantDeviceBypassEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), next = HumanVariantDeviceBypassSchema.parse(bypassed);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new Error('Compare again and reload this original device before editing bypass.');
  if (device.bypassed === next) throw new Error('Change device bypass before submitting this edit.');
  const request = parsedVariantDeviceBypassEditRequest(captured.review, context, device, next);
  return { ...request, ...detachedObservation(request),
    expectedDeviceBypassEdit: structuredClone(request.expectedDeviceBypassEdit), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantDeviceParameterEditRequest = Extract<HumanVariantRequest, { action: 'edit-device-parameter' }>;
export interface VariantDeviceParameterEditDraftCapture extends VariantDeviceBypassEditDraftCapture { parameter: HumanVariantDeviceParameterOriginal }
export const variantDeviceParameterEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDeviceParameterEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, parameter: HumanVariantDeviceParameterOriginal, value: number): VariantDeviceParameterEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-device-parameter', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceParameterEdit: context, expectedDevice: device, expectedParameter: parameter, value }) as VariantDeviceParameterEditRequest;
}
export function captureVariantDeviceParameterEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, parameterId: string): VariantDeviceParameterEditDraftCapture {
  const captured = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId), parameter = Object.hasOwn(captured.device.parameters, parameterId) ? captured.device.parameters[parameterId] : undefined;
  if (!parameter || !isHumanVariantDeviceParameterEditEligible(captured.context, captured.device, parameter)) throw new Error('Choose one original own editable parameter on this recorded device.');
  const request = parsedVariantDeviceParameterEditRequest(captured.review, captured.context, captured.device, parameter, parameter.value);
  return { ...captured, review: { ...captured.review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...captured.review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDeviceParameterEdit) } },
    context: structuredClone(request.expectedDeviceParameterEdit), device: structuredClone(request.expectedDevice), parameter: structuredClone(request.expectedParameter) };
}
export function variantDeviceParameterEditRequest(captured: VariantDeviceParameterEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: number): VariantDeviceParameterEditRequest {
  const context = variantDeviceParameterEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalParameter = HumanVariantDeviceParameterOriginalSchema.safeParse(captured.parameter);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), parameter = device && originalParameter.success && Object.hasOwn(device.parameters, originalParameter.data.id) ? device.parameters[originalParameter.data.id] : undefined, next = HumanVariantDeviceParameterValueSchema.parse(value);
  if (!originalContext.success || !originalDevice.success || !originalParameter.success || !device || !parameter || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(parameter) !== JSON.stringify(originalParameter.data) || !isHumanVariantDeviceParameterEditEligible(context, device, parameter)) throw new Error('Compare again and reload this original own parameter before editing its value.');
  if (!isHumanVariantDeviceParameterValueValid(device, parameter, next)) throw new Error('Choose a finite value within the captured parameter and canonical builtin bounds.');
  if (parameter.value === next) throw new Error('Change the recorded parameter value before submitting this edit.');
  const request = parsedVariantDeviceParameterEditRequest(captured.review, context, device, parameter, next);
  return { ...request, ...detachedObservation(request),
    expectedDeviceParameterEdit: structuredClone(request.expectedDeviceParameterEdit), expectedDevice: structuredClone(request.expectedDevice), expectedParameter: structuredClone(request.expectedParameter) };
}

type VariantDeviceChainMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-chain' }>;
export interface VariantDeviceChainMoveDraftCapture extends VariantDeviceBypassEditDraftCapture { index: number }
export const variantDeviceChainMoveDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDeviceChainMoveRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, index: number): VariantDeviceChainMoveRequest {
  return HumanVariantRequestSchema.parse({ action: 'move-device-chain', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceChainMove: context, expectedDevice: device, index }) as VariantDeviceChainMoveRequest;
}
export function captureVariantDeviceChainMoveDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantDeviceChainMoveDraftCapture {
  const captured = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId), owner = captured.context.tracks.find(track => track.id === captured.device.trackId);
  if (!owner || !isHumanVariantDeviceChainMoveEligible(captured.context, captured.device)) throw new Error('Choose one original recorded device with another member in its declared owner chain.');
  const index = owner.deviceIds.indexOf(captured.device.id), request = parsedVariantDeviceChainMoveRequest(captured.review, captured.context, captured.device, index);
  return { ...captured, index, review: { ...captured.review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...captured.review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDeviceChainMove) } },
    context: structuredClone(request.expectedDeviceChainMove), device: structuredClone(request.expectedDevice) };
}
export function variantDeviceChainMoveRequest(captured: VariantDeviceChainMoveDraftCapture, project: AIMuseProject, variant: Variant | undefined, index: number): VariantDeviceChainMoveRequest {
  const context = variantDeviceChainMoveDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), owner = device && context.tracks.find(track => track.id === device.trackId), next = HumanVariantDeviceChainIndexSchema.parse(index);
  if (!originalContext.success || !originalDevice.success || !device || !owner || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || captured.index !== owner.deviceIds.indexOf(device.id) || !isHumanVariantDeviceChainMoveEligible(context, device)) throw new Error('Compare again and reload this original device and owner chain before reordering.');
  if (!isHumanVariantDeviceChainMoveIndexValid(context, device, next)) throw new Error('Choose a final position within this captured owner device chain.');
  if (captured.index === next) throw new Error('Change the recorded device chain position before submitting this move.');
  const request = parsedVariantDeviceChainMoveRequest(captured.review, context, device, next);
  return { ...request, ...detachedObservation(request),
    expectedDeviceChainMove: structuredClone(request.expectedDeviceChainMove), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantDeviceRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-device' }>;
export interface VariantDeviceRemovalDraftCapture {
  review: VariantReview; context: HumanVariantDeviceRemovalContext; device: HumanVariantDeviceOriginal; projectName: string; variantName: string;
}
function parsedVariantDeviceRemovalRequest(review: VariantReview, context: HumanVariantDeviceRemovalContext, device: HumanVariantDeviceOriginal): VariantDeviceRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'delete-device', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceRemoval: context, expectedDevice: device }) as VariantDeviceRemovalRequest;
}
export function variantDeviceRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantDeviceRemovalContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before choosing a recorded device for removal.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantDeviceRemovalContextSchema.safeParse(review.comparison.variantDeviceRemovalContext);
  if (!parsed.success) throw new Error('Compare again to obtain complete saved devices, owners, automation and sidechain originals.');
  return parsed.data;
}
export function captureVariantDeviceRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantDeviceRemovalDraftCapture {
  const context = variantDeviceRemovalDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new Error('Choose one original recorded device on its declared owner for removal.');
  const request = parsedVariantDeviceRemovalRequest(review, context, device);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceRemovalContext: structuredClone(request.expectedDeviceRemoval) } },
    context: structuredClone(request.expectedDeviceRemoval), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantDeviceRemovalRequest(captured: VariantDeviceRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantDeviceRemovalRequest {
  const context = variantDeviceRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceRemovalContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantDeviceBypassEditEligible(context, device)) throw new Error('Compare again and reload this original device and removal dependencies.');
  const request = parsedVariantDeviceRemovalRequest(captured.review, context, device);
  return { ...request, ...detachedObservation(request),
    expectedDeviceRemoval: structuredClone(request.expectedDeviceRemoval), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantBuiltinDeviceCreationRequest = Extract<HumanVariantRequest, { action: 'add-builtin-device' }>;
export interface VariantBuiltinDeviceCreationDraftCapture {
  review: VariantReview; context: HumanVariantDeviceBypassEditContext; owner: HumanVariantDeviceBypassEditContext['tracks'][number]; projectName: string; variantName: string;
}
export const variantBuiltinDeviceCreationDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantBuiltinDeviceCreationRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, owner: HumanVariantDeviceBypassEditContext['tracks'][number], builtinKind: VariantBuiltinDeviceCreationRequest['builtinKind']): VariantBuiltinDeviceCreationRequest {
  return HumanVariantRequestSchema.parse({ action: 'add-builtin-device', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceCreation: context, expectedOwner: owner, builtinKind }) as VariantBuiltinDeviceCreationRequest;
}
export function captureVariantBuiltinDeviceCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, ownerId: string): VariantBuiltinDeviceCreationDraftCapture {
  const context = variantBuiltinDeviceCreationDraftContext(review, project, variant), owner = context.tracks.find(original => original.id === ownerId);
  if (!owner || !review || !variant || !isHumanVariantBuiltinDeviceCreationEligible(context, owner)) throw new Error('Choose one captured audio, instrument, aux or master owner.');
  const request = parsedVariantBuiltinDeviceCreationRequest(review, context, owner, 'utility');
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDeviceCreation) } },
    context: structuredClone(request.expectedDeviceCreation), owner: structuredClone(request.expectedOwner), projectName: project.name, variantName: variant.name };
}
export function variantBuiltinDeviceCreationRequest(captured: VariantBuiltinDeviceCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, builtinKind: VariantBuiltinDeviceCreationRequest['builtinKind']): VariantBuiltinDeviceCreationRequest {
  const context = variantBuiltinDeviceCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalOwner = HumanVariantDeviceBypassEditContextSchema.shape.tracks.element.safeParse(captured.owner);
  const owner = originalOwner.success && context.tracks.find(original => original.id === originalOwner.data.id), kind = HumanVariantBuiltinDeviceKindSchema.parse(builtinKind);
  if (!originalContext.success || !originalOwner.success || !owner || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(owner) !== JSON.stringify(originalOwner.data) || !isHumanVariantBuiltinDeviceCreationValueValid(context, owner, kind)) throw new Error('Compare again and reload this original owner and device chain before adding a built-in device.');
  const request = parsedVariantBuiltinDeviceCreationRequest(captured.review, context, owner, kind);
  return { ...request, ...detachedObservation(request),
    expectedDeviceCreation: structuredClone(request.expectedDeviceCreation), expectedOwner: structuredClone(request.expectedOwner) };
}

type VariantDeviceOwnerMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-owner' }>;
type VariantDeviceOwnerMoveOwner = HumanVariantDeviceBypassEditContext['tracks'][number];
export interface VariantDeviceOwnerMoveDraftCapture {
  review: VariantReview; context: HumanVariantDeviceRemovalContext; device: HumanVariantDeviceOriginal; sourceOwner: VariantDeviceOwnerMoveOwner; destinationOwner: VariantDeviceOwnerMoveOwner; projectName: string; variantName: string;
}
function parsedVariantDeviceOwnerMoveRequest(review: VariantReview, context: HumanVariantDeviceRemovalContext, device: HumanVariantDeviceOriginal, source: VariantDeviceOwnerMoveOwner, destination: VariantDeviceOwnerMoveOwner, index: number): VariantDeviceOwnerMoveRequest {
  return HumanVariantRequestSchema.parse({ action: 'move-device-owner', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDeviceOwnerMove: context, expectedDevice: device, expectedSourceOwner: source, expectedDestinationOwner: destination, index }) as VariantDeviceOwnerMoveRequest;
}
export function variantDeviceOwnerMoveDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantDeviceRemovalContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id) throw new Error('Compare this active variant again before moving a recorded device to another owner.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantDeviceRemovalContextSchema.safeParse(review.comparison.variantDeviceRemovalContext);
  if (!parsed.success) throw new Error('Compare again to obtain complete saved devices, owners, automation and sidechain originals.');
  return parsed.data;
}
export function captureVariantDeviceOwnerMoveDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, destinationOwnerId: string): VariantDeviceOwnerMoveDraftCapture {
  const context = variantDeviceOwnerMoveDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId), source = device && context.tracks.find(owner => owner.id === device.trackId), destination = context.tracks.find(owner => owner.id === destinationOwnerId);
  if (!device || !source || !destination || !review || !variant || !isHumanVariantDeviceOwnerMoveEligible(context, device, destination)) throw new Error('Choose one original recorded device and a different captured audio, instrument, aux or master destination owner.');
  const request = parsedVariantDeviceOwnerMoveRequest(review, context, device, source, destination, 0);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceRemovalContext: structuredClone(request.expectedDeviceOwnerMove) } },
    context: structuredClone(request.expectedDeviceOwnerMove), device: structuredClone(request.expectedDevice), sourceOwner: structuredClone(request.expectedSourceOwner), destinationOwner: structuredClone(request.expectedDestinationOwner), projectName: project.name, variantName: variant.name };
}
export function variantDeviceOwnerMoveRequest(captured: VariantDeviceOwnerMoveDraftCapture, project: AIMuseProject, variant: Variant | undefined, index: number): VariantDeviceOwnerMoveRequest {
  const context = variantDeviceOwnerMoveDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceRemovalContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const originalSource = HumanVariantDeviceBypassEditContextSchema.shape.tracks.element.safeParse(captured.sourceOwner), originalDestination = HumanVariantDeviceBypassEditContextSchema.shape.tracks.element.safeParse(captured.destinationOwner);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), source = device && context.tracks.find(owner => owner.id === device.trackId), destination = originalDestination.success && context.tracks.find(owner => owner.id === originalDestination.data.id), next = HumanVariantDeviceChainIndexSchema.parse(index);
  if (!originalContext.success || !originalDevice.success || !originalSource.success || !originalDestination.success || !device || !source || !destination || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(source) !== JSON.stringify(originalSource.data) || JSON.stringify(destination) !== JSON.stringify(originalDestination.data) || !isHumanVariantDeviceOwnerMoveIndexValid(context, device, destination, next)) throw new Error('Compare again and reload the original device, source and destination owner chains before moving this device.');
  const request = parsedVariantDeviceOwnerMoveRequest(captured.review, context, device, source, destination, next);
  return { ...request, ...detachedObservation(request),
    expectedDeviceOwnerMove: structuredClone(request.expectedDeviceOwnerMove), expectedDevice: structuredClone(request.expectedDevice), expectedSourceOwner: structuredClone(request.expectedSourceOwner), expectedDestinationOwner: structuredClone(request.expectedDestinationOwner) };
}

type VariantSamplerReverseEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-reverse' }>;
export type VariantSamplerReverseEditDraftCapture = VariantDeviceBypassEditDraftCapture;
export const variantSamplerReverseEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerReverseEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, reverse: boolean): VariantSamplerReverseEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-reverse', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerReverseEdit: context, expectedDevice: device, reverse }) as VariantSamplerReverseEditRequest;
}
export function captureVariantSamplerReverseEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerReverseEditDraftCapture {
  const context = variantSamplerReverseEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerReverseEditEligible(context, device)) throw new Error('Choose one original configured Sampler on its declared owner.');
  const request = parsedVariantSamplerReverseEditRequest(review, context, device, device.sampler!.reverse ?? false);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerReverseEdit) } },
    context: structuredClone(request.expectedSamplerReverseEdit), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantSamplerReverseEditRequest(captured: VariantSamplerReverseEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, reverse: boolean): VariantSamplerReverseEditRequest {
  const context = variantSamplerReverseEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), next = HumanVariantSamplerReverseSchema.parse(reverse);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerReverseEditEligible(context, device)) throw new Error('Compare again and reload this configured Sampler before editing base reverse.');
  if ((device.sampler!.reverse ?? false) === next) throw new Error('Change base Sampler reverse before submitting this edit.');
  const request = parsedVariantSamplerReverseEditRequest(captured.review, context, device, next);
  return { ...request, ...detachedObservation(request),
    expectedSamplerReverseEdit: structuredClone(request.expectedSamplerReverseEdit), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantSamplerLoopEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-loop' }>;
export type VariantSamplerLoopEditDraftCapture = VariantDeviceBypassEditDraftCapture;
export const variantSamplerLoopEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerLoopEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, loopEnabled: boolean): VariantSamplerLoopEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-loop', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerLoopEdit: context, expectedDevice: device, loopEnabled }) as VariantSamplerLoopEditRequest;
}
export function captureVariantSamplerLoopEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerLoopEditDraftCapture {
  const context = variantSamplerLoopEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerLoopEditEligible(context, device)) throw new Error('Choose one original configured Sampler on its declared owner.');
  const request = parsedVariantSamplerLoopEditRequest(review, context, device, device.sampler!.loopEnabled ?? false);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerLoopEdit) } },
    context: structuredClone(request.expectedSamplerLoopEdit), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantSamplerLoopEditRequest(captured: VariantSamplerLoopEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, loopEnabled: boolean): VariantSamplerLoopEditRequest {
  const context = variantSamplerLoopEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), next = HumanVariantSamplerLoopEnabledSchema.parse(loopEnabled);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerLoopEditEligible(context, device)) throw new Error('Compare again and reload this configured Sampler before editing base loop.');
  if ((device.sampler!.loopEnabled ?? false) === next) throw new Error('Change base Sampler loop before submitting this edit.');
  const request = parsedVariantSamplerLoopEditRequest(captured.review, context, device, next);
  return { ...request, ...detachedObservation(request),
    expectedSamplerLoopEdit: structuredClone(request.expectedSamplerLoopEdit), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantSamplerRootNoteEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-root-note' }>;
export type VariantSamplerRootNoteEditDraftCapture = VariantDeviceBypassEditDraftCapture;
export const variantSamplerRootNoteEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerRootNoteEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, rootNote: number): VariantSamplerRootNoteEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-root-note', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerRootNoteEdit: context, expectedDevice: device, rootNote }) as VariantSamplerRootNoteEditRequest;
}
export function captureVariantSamplerRootNoteEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerRootNoteEditDraftCapture {
  const context = variantSamplerRootNoteEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerRootNoteEditEligible(context, device)) throw new Error('Choose one original configured Sampler on its declared owner.');
  const request = parsedVariantSamplerRootNoteEditRequest(review, context, device, device.sampler!.rootNote);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerRootNoteEdit) } },
    context: structuredClone(request.expectedSamplerRootNoteEdit), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantSamplerRootNoteEditRequest(captured: VariantSamplerRootNoteEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, rootNote: number): VariantSamplerRootNoteEditRequest {
  const context = variantSamplerRootNoteEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), next = HumanVariantSamplerRootNoteSchema.parse(rootNote);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerRootNoteEditEligible(context, device)) throw new Error('Compare again and reload this configured Sampler before editing base root MIDI note.');
  if (device.sampler!.rootNote === next) throw new Error('Change base Sampler root MIDI note before submitting this edit.');
  const request = parsedVariantSamplerRootNoteEditRequest(captured.review, context, device, next);
  return { ...request, ...detachedObservation(request),
    expectedSamplerRootNoteEdit: structuredClone(request.expectedSamplerRootNoteEdit), expectedDevice: structuredClone(request.expectedDevice) };
}




type VariantSamplerZoneEnvelopeShapeResetEditRequest = Extract<HumanVariantRequest, { action: 'reset-sampler-zone-envelope-shape' }>;
export type VariantSamplerZoneEnvelopeShapeResetEditDraftCapture = VariantDeviceBypassEditDraftCapture & { zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export const variantSamplerZoneEnvelopeShapeResetEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerZoneEnvelopeShapeResetEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal): VariantSamplerZoneEnvelopeShapeResetEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'reset-sampler-zone-envelope-shape', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneEnvelopeShapeReset: context, expectedDevice: device, zoneIndex, expectedZone: zone }) as VariantSamplerZoneEnvelopeShapeResetEditRequest;
}
export function captureVariantSamplerZoneEnvelopeShapeResetEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneEnvelopeShapeResetEditDraftCapture {
  const context = variantSamplerZoneEnvelopeShapeResetEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneEnvelopeShapeResetEligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot on its declared owner.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedVariantSamplerZoneEnvelopeShapeResetEditRequest(review, context, device, zoneIndex, zone);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneEnvelopeShapeReset) } },
    context: structuredClone(request.expectedSamplerZoneEnvelopeShapeReset), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex,
    zone: structuredClone(request.expectedZone), projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneEnvelopeShapeResetEditRequest(captured: VariantSamplerZoneEnvelopeShapeResetEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSamplerZoneEnvelopeShapeResetEditRequest {
  const context = variantSamplerZoneEnvelopeShapeResetEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex];
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneEnvelopeShapeResetEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before resetting its decay/sustain shape.');
  if (!isHumanVariantSamplerZoneEnvelopeShapeResetValid(device, zoneIndex)) throw new Error('Choose a recorded Zone envelope with saved decay or sustain before resetting its shape.');
  const request = parsedVariantSamplerZoneEnvelopeShapeResetEditRequest(captured.review, context, device, zoneIndex, zone);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneEnvelopeShapeReset: structuredClone(request.expectedSamplerZoneEnvelopeShapeReset), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}

type VariantSamplerZoneRegionEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-zone-region' }>;
export type VariantSamplerZoneRegionEditDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext; zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export function variantSamplerZoneRegionEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  const devices = variantDeviceBypassEditDraftContext(review, project, variant), parsed = HumanVariantSamplerSourceContextSchema.safeParse(review?.comparison.variantSamplerSourceContext);
  if (!parsed.success || JSON.stringify(parsed.data.deviceContext) !== JSON.stringify(devices)) throw new Error('Compare again to obtain complete recorded Sampler WAV source descriptors.');
  return parsed.data;
}
function parsedVariantSamplerZoneRegionEditRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal, sourceStartSample: number, sourceDurationSamples: number): VariantSamplerZoneRegionEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-zone-region', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneRegionEdit: context, expectedDevice: device, zoneIndex, expectedZone: zone, sourceStartSample, sourceDurationSamples }) as VariantSamplerZoneRegionEditRequest;
}
export function captureVariantSamplerZoneRegionEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneRegionEditDraftCapture {
  const context = variantSamplerZoneRegionEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneRegionEditEligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot with a valid recorded source region.');
  const zone = device.sampler!.keyZones![zoneIndex], original = humanVariantSamplerZoneRegion(context, device, zoneIndex)!;
  const request = parsedVariantSamplerZoneRegionEditRequest(review, context, device, zoneIndex, zone, original.sourceStartSample, original.sourceDurationSamples);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneRegionEdit.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerZoneRegionEdit) } },
    context: structuredClone(request.expectedSamplerZoneRegionEdit), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex, zone: structuredClone(request.expectedZone),
    projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneRegionEditRequest(captured: VariantSamplerZoneRegionEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, sourceStartSample: number, sourceDurationSamples: number): VariantSamplerZoneRegionEditRequest {
  const context = variantSamplerZoneRegionEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex];
  const start = HumanVariantSamplerZoneSourceStartSchema.parse(sourceStartSample), duration = HumanVariantSamplerZoneSourceDurationSchema.parse(sourceDurationSamples);
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneRegionEditEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before editing its source region.');
  const original = humanVariantSamplerZoneRegion(context, device, zoneIndex)!;
  if (original.sourceStartSample === start && original.sourceDurationSamples === duration) throw new Error('Change the recorded Sampler key-zone source region before submitting this edit.');
  if (!isHumanVariantSamplerZoneRegionValid(context, device, zoneIndex, start, duration)) throw new Error('Keep a nonempty integer region within the captured source frames and preserve the saved crossfade.');
  const request = parsedVariantSamplerZoneRegionEditRequest(captured.review, context, device, zoneIndex, zone, start, duration);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneRegionEdit: structuredClone(request.expectedSamplerZoneRegionEdit), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}

type VariantSamplerZoneCrossfadeEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-zone-crossfade' }>;
export type VariantSamplerZoneCrossfadeEditDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext; zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export function variantSamplerZoneCrossfadeEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  return variantSamplerZoneRegionEditDraftContext(review, project, variant);
}
function parsedVariantSamplerZoneCrossfadeEditRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal, loopCrossfadeSamples: number): VariantSamplerZoneCrossfadeEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-zone-crossfade', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneCrossfadeEdit: context, expectedDevice: device, zoneIndex, expectedZone: zone, loopCrossfadeSamples }) as VariantSamplerZoneCrossfadeEditRequest;
}
export function captureVariantSamplerZoneCrossfadeEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneCrossfadeEditDraftCapture {
  const context = variantSamplerZoneCrossfadeEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneCrossfadeEditEligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot with a valid recorded source region.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedVariantSamplerZoneCrossfadeEditRequest(review, context, device, zoneIndex, zone, zone.loopCrossfadeSamples ?? 0);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneCrossfadeEdit.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerZoneCrossfadeEdit) } },
    context: structuredClone(request.expectedSamplerZoneCrossfadeEdit), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex, zone: structuredClone(request.expectedZone),
    projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneCrossfadeEditRequest(captured: VariantSamplerZoneCrossfadeEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, loopCrossfadeSamples: number): VariantSamplerZoneCrossfadeEditRequest {
  const context = variantSamplerZoneCrossfadeEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex];
  const crossfade = HumanVariantSamplerZoneCrossfadeSchema.parse(loopCrossfadeSamples);
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneCrossfadeEditEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before editing its source crossfade.');
  if ((zone.loopCrossfadeSamples ?? 0) === crossfade) throw new Error('Change the recorded Sampler key-zone source crossfade before submitting this edit.');
  if (!isHumanVariantSamplerZoneCrossfadeValid(context, device, zoneIndex, crossfade)) throw new Error('Keep an integer crossfade from zero to half the selected recorded source frames.');
  const request = parsedVariantSamplerZoneCrossfadeEditRequest(captured.review, context, device, zoneIndex, zone, crossfade);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneCrossfadeEdit: structuredClone(request.expectedSamplerZoneCrossfadeEdit), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}

type VariantSamplerRegionEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-region' }>;
export type VariantSamplerRegionEditDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext };
export function variantSamplerRegionEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  return variantSamplerZoneRegionEditDraftContext(review, project, variant);
}
function parsedVariantSamplerRegionEditRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, sourceStartSample: number, sourceDurationSamples: number): VariantSamplerRegionEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-region', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerRegionEdit: context, expectedDevice: device, sourceStartSample, sourceDurationSamples }) as VariantSamplerRegionEditRequest;
}
export function captureVariantSamplerRegionEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerRegionEditDraftCapture {
  const context = variantSamplerRegionEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerRegionEditEligible(context, device)) throw new Error('Choose one original configured Sampler with a valid recorded base source region.');
  const original = humanVariantSamplerRegion(context, device)!, request = parsedVariantSamplerRegionEditRequest(review, context, device, original.sourceStartSample, original.sourceDurationSamples);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerRegionEdit.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerRegionEdit) } },
    context: structuredClone(request.expectedSamplerRegionEdit), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantSamplerRegionEditRequest(captured: VariantSamplerRegionEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, sourceStartSample: number, sourceDurationSamples: number): VariantSamplerRegionEditRequest {
  const context = variantSamplerRegionEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id), start = HumanVariantSamplerSourceStartSchema.parse(sourceStartSample), duration = HumanVariantSamplerSourceDurationSchema.parse(sourceDurationSamples);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerRegionEditEligible(context, device)) throw new Error('Compare again and reload this recorded Sampler before editing its base source region.');
  const original = humanVariantSamplerRegion(context, device)!;
  if (original.sourceStartSample === start && original.sourceDurationSamples === duration) throw new Error('Change the recorded Sampler base source region before submitting this edit.');
  if (!isHumanVariantSamplerRegionValid(context, device, start, duration)) throw new Error('Keep a nonempty integer region within the captured base source frames and preserve the saved crossfade.');
  const request = parsedVariantSamplerRegionEditRequest(captured.review, context, device, start, duration);
  return { ...request, ...detachedObservation(request),
    expectedSamplerRegionEdit: structuredClone(request.expectedSamplerRegionEdit), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantSamplerCrossfadeEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-crossfade' }>;
export type VariantSamplerCrossfadeEditDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext };
export function variantSamplerCrossfadeEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  return variantSamplerZoneRegionEditDraftContext(review, project, variant);
}
function parsedVariantSamplerCrossfadeEditRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, loopCrossfadeSamples: number): VariantSamplerCrossfadeEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-sampler-crossfade', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerCrossfadeEdit: context, expectedDevice: device, loopCrossfadeSamples }) as VariantSamplerCrossfadeEditRequest;
}
export function captureVariantSamplerCrossfadeEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerCrossfadeEditDraftCapture {
  const context = variantSamplerCrossfadeEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerCrossfadeEditEligible(context, device)) throw new Error('Choose one original configured Sampler with a valid recorded base source region.');
  const request = parsedVariantSamplerCrossfadeEditRequest(review, context, device, device.sampler!.loopCrossfadeSamples ?? 0);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerCrossfadeEdit.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerCrossfadeEdit) } },
    context: structuredClone(request.expectedSamplerCrossfadeEdit), device: structuredClone(request.expectedDevice),
    projectName: project.name, variantName: variant.name };
}
export function variantSamplerCrossfadeEditRequest(captured: VariantSamplerCrossfadeEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, loopCrossfadeSamples: number): VariantSamplerCrossfadeEditRequest {
  const context = variantSamplerCrossfadeEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id);
  const crossfade = HumanVariantSamplerCrossfadeSchema.parse(loopCrossfadeSamples);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerCrossfadeEditEligible(context, device)) throw new Error('Compare again and reload this recorded Sampler before editing its base source crossfade.');
  if ((device.sampler!.loopCrossfadeSamples ?? 0) === crossfade) throw new Error('Change the recorded Sampler base source crossfade before submitting this edit.');
  if (!isHumanVariantSamplerCrossfadeValid(context, device, crossfade)) throw new Error('Keep an integer crossfade from zero to half the effective recorded base source frames.');
  const request = parsedVariantSamplerCrossfadeEditRequest(captured.review, context, device, crossfade);
  return { ...request, ...detachedObservation(request),
    expectedSamplerCrossfadeEdit: structuredClone(request.expectedSamplerCrossfadeEdit), expectedDevice: structuredClone(request.expectedDevice) };
}
type VariantSamplerZoneMoveEditRequest = Extract<HumanVariantRequest, { action: 'move-sampler-zone' }>;
export type VariantSamplerZoneMoveEditDraftCapture = VariantDeviceBypassEditDraftCapture & { zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export const variantSamplerZoneMoveEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerZoneMoveEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal, direction: -1 | 1): VariantSamplerZoneMoveEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'move-sampler-zone', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneMoveEdit: context, expectedDevice: device, zoneIndex, expectedZone: zone, direction }) as VariantSamplerZoneMoveEditRequest;
}
export function captureVariantSamplerZoneMoveEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneMoveEditDraftCapture {
  const context = variantSamplerZoneMoveEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneMoveEditEligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot on its declared owner.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedVariantSamplerZoneMoveEditRequest(review, context, device, zoneIndex, zone, zoneIndex > 0 ? -1 : 1);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneMoveEdit) } },
    context: structuredClone(request.expectedSamplerZoneMoveEdit), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex,
    zone: structuredClone(request.expectedZone), projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneMoveEditRequest(captured: VariantSamplerZoneMoveEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, direction: -1 | 1): VariantSamplerZoneMoveEditRequest {
  const context = variantSamplerZoneMoveEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex], next = HumanVariantSamplerZoneMoveDirectionSchema.parse(direction);
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneMoveEditEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before editing its order.');
  if (!isHumanVariantSamplerZoneMoveValid(device, zoneIndex, next)) throw new Error('Keep the complete original Sampler valid when changing the recorded zone order.');
  const request = parsedVariantSamplerZoneMoveEditRequest(captured.review, context, device, zoneIndex, zone, next);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneMoveEdit: structuredClone(request.expectedSamplerZoneMoveEdit), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}
type VariantSamplerZoneRemovalRequest = Extract<HumanVariantRequest, { action: 'remove-sampler-zone' }>;
export type VariantSamplerZoneRemovalDraftCapture = VariantDeviceBypassEditDraftCapture & { zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export const variantSamplerZoneRemovalDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantSamplerZoneRemovalRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal): VariantSamplerZoneRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'remove-sampler-zone', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneRemoval: context, expectedDevice: device, zoneIndex, expectedZone: zone }) as VariantSamplerZoneRemovalRequest;
}
export function captureVariantSamplerZoneRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneRemovalDraftCapture {
  const context = variantSamplerZoneRemovalDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneRemovalEligible(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot on its declared owner.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedVariantSamplerZoneRemovalRequest(review, context, device, zoneIndex, zone);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneRemoval) } },
    context: structuredClone(request.expectedSamplerZoneRemoval), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex,
    zone: structuredClone(request.expectedZone), projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneRemovalRequest(captured: VariantSamplerZoneRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSamplerZoneRemovalRequest {
  const context = variantSamplerZoneRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex];
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneRemovalEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before removing it.');
  if (!isHumanVariantSamplerZoneRemovalValid(device, zoneIndex)) throw new Error('Keep the complete original Sampler valid when removing the recorded zone.');
  const request = parsedVariantSamplerZoneRemovalRequest(captured.review, context, device, zoneIndex, zone);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneRemoval: structuredClone(request.expectedSamplerZoneRemoval), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}

type VariantSamplerRegionResetRequest = Extract<HumanVariantRequest, { action: 'reset-sampler-region' }>;
export type VariantSamplerRegionResetDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext };
export function variantSamplerRegionResetDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  return variantSamplerZoneRegionEditDraftContext(review, project, variant);
}
function parsedVariantSamplerRegionResetRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): VariantSamplerRegionResetRequest {
  return HumanVariantRequestSchema.parse({ action: 'reset-sampler-region', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerRegionReset: context, expectedDevice: device }) as VariantSamplerRegionResetRequest;
}
export function captureVariantSamplerRegionResetDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSamplerRegionResetDraftCapture {
  const context = variantSamplerRegionResetDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerRegionResetEligible(context, device) || !isHumanVariantSamplerRegionResetValid(context, device)) throw new Error('Choose one original configured Sampler with saved base source bounds and a valid recorded region.');
  const request = parsedVariantSamplerRegionResetRequest(review, context, device);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerRegionReset.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerRegionReset) } },
    context: structuredClone(request.expectedSamplerRegionReset), device: structuredClone(request.expectedDevice), projectName: project.name, variantName: variant.name };
}
export function variantSamplerRegionResetRequest(captured: VariantSamplerRegionResetDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSamplerRegionResetRequest {
  const context = variantSamplerRegionResetDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSamplerRegionResetEligible(context, device) || !isHumanVariantSamplerRegionResetValid(context, device)) throw new Error('Compare again and reload this recorded Sampler before resetting its base source region.');
  const request = parsedVariantSamplerRegionResetRequest(captured.review, context, device);
  return { ...request, ...detachedObservation(request),
    expectedSamplerRegionReset: structuredClone(request.expectedSamplerRegionReset), expectedDevice: structuredClone(request.expectedDevice) };
}

type VariantSamplerZoneRegionResetRequest = Extract<HumanVariantRequest, { action: 'reset-sampler-zone-region' }>;
export type VariantSamplerZoneRegionResetDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantSamplerSourceContext; zoneIndex: number; zone: HumanVariantSamplerKeyZoneOriginal };
export function variantSamplerZoneRegionResetDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSamplerSourceContext {
  return variantSamplerZoneRegionEditDraftContext(review, project, variant);
}
function parsedVariantSamplerZoneRegionResetRequest(review: VariantReview, context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number, zone: HumanVariantSamplerKeyZoneOriginal): VariantSamplerZoneRegionResetRequest {
  return HumanVariantRequestSchema.parse({ action: 'reset-sampler-zone-region', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSamplerZoneRegionReset: context, expectedDevice: device, zoneIndex, expectedZone: zone }) as VariantSamplerZoneRegionResetRequest;
}
export function captureVariantSamplerZoneRegionResetDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, zoneIndex: number): VariantSamplerZoneRegionResetDraftCapture {
  const context = variantSamplerZoneRegionResetDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantSamplerZoneRegionResetEligible(context, device, zoneIndex) || !isHumanVariantSamplerZoneRegionResetValid(context, device, zoneIndex)) throw new Error('Choose one original configured Sampler and recorded key-zone slot with saved source bounds and a valid recorded source region.');
  const zone = device.sampler!.keyZones![zoneIndex], request = parsedVariantSamplerZoneRegionResetRequest(review, context, device, zoneIndex, zone);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedSamplerZoneRegionReset.deviceContext), variantSamplerSourceContext: structuredClone(request.expectedSamplerZoneRegionReset) } },
    context: structuredClone(request.expectedSamplerZoneRegionReset), device: structuredClone(request.expectedDevice), zoneIndex: request.zoneIndex, zone: structuredClone(request.expectedZone),
    projectName: project.name, variantName: variant.name };
}
export function variantSamplerZoneRegionResetRequest(captured: VariantSamplerZoneRegionResetDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSamplerZoneRegionResetRequest {
  const context = variantSamplerZoneRegionResetDraftContext(captured.review, project, variant), originalContext = HumanVariantSamplerSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalZone = HumanVariantSamplerKeyZoneOriginalSchema.safeParse(captured.zone);
  const device = originalDevice.success && context.deviceContext.devices.find(original => original.id === originalDevice.data.id), zoneIndex = HumanVariantSamplerZoneIndexSchema.parse(captured.zoneIndex), zone = device && device.sampler?.keyZones?.[zoneIndex];
  if (!originalContext.success || !originalDevice.success || !originalZone.success || !device || !zone || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(zone) !== JSON.stringify(originalZone.data) || !isHumanVariantSamplerZoneRegionResetEligible(context, device, zoneIndex)) throw new Error('Compare again and reload this recorded Sampler key-zone slot before resetting its source range.');
  if (!isHumanVariantSamplerZoneRegionResetValid(context, device, zoneIndex)) throw new Error('Reset only the selected saved source bounds and preserve its WAV, crossfade and other settings.');
  const request = parsedVariantSamplerZoneRegionResetRequest(captured.review, context, device, zoneIndex, zone);
  return { ...request, ...detachedObservation(request),
    expectedSamplerZoneRegionReset: structuredClone(request.expectedSamplerZoneRegionReset), expectedDevice: structuredClone(request.expectedDevice), expectedZone: structuredClone(request.expectedZone) };
}
type VariantDrumLayerLevelTuneResetRequest = Extract<HumanVariantRequest, { action: 'reset-drum-layer-level-tune' }>;
export type VariantDrumLayerLevelTuneResetDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal; layerIndex: number; layer: HumanVariantDrumLayerOriginal };
export const variantDrumLayerLevelTuneResetDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDrumLayerLevelTuneResetRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layerIndex: number, layer: HumanVariantDrumLayerOriginal): VariantDrumLayerLevelTuneResetRequest {
  return HumanVariantRequestSchema.parse({ action: 'reset-drum-layer-level-tune', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumLayerLevelTuneReset: context, expectedDevice: device, padNote, expectedPad: pad, layerIndex, expectedLayer: layer }) as VariantDrumLayerLevelTuneResetRequest;
}
export function captureVariantDrumLayerLevelTuneResetDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number, layerIndex: number): VariantDrumLayerLevelTuneResetDraftCapture {
  const context = variantDrumLayerLevelTuneResetDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumLayerLevelTuneResetEligible(context, device, padNote, layerIndex)) throw new Error('Choose one original configured Drum Rack and recorded pad note and velocity-layer position with recorded level or tuning on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, layer = pad.velocityLayers![layerIndex], request = parsedVariantDrumLayerLevelTuneResetRequest(review, context, device, padNote, pad, layerIndex, layer);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumLayerLevelTuneReset) } },
    context: structuredClone(request.expectedDrumLayerLevelTuneReset), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), layerIndex: request.layerIndex, layer: structuredClone(request.expectedLayer), projectName: project.name, variantName: variant.name };
}
export function variantDrumLayerLevelTuneResetRequest(captured: VariantDrumLayerLevelTuneResetDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantDrumLayerLevelTuneResetRequest {
  const context = variantDrumLayerLevelTuneResetDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), originalLayer = HumanVariantDrumLayerOriginalSchema.safeParse(captured.layer);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device ? device.drumRack?.pads.find(pad => pad.note === padNote) : undefined, layerIndex = HumanVariantDrumLayerIndexSchema.parse(captured.layerIndex), layer = pad?.velocityLayers?.[layerIndex];
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !originalLayer.success || !device || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(originalLayer.data) || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumLayerLevelTuneResetEligible(context, device, padNote, layerIndex)) throw new Error('Compare again and reload this recorded Drum Rack pad note and velocity-layer position before resetting its level and tuning.');
  if (!isHumanVariantDrumLayerLevelTuneResetValid(device, padNote, layerIndex)) throw new Error('Reset only recorded velocity-layer level and tuning while retaining the canonical Drum Rack settings.');
  const request = parsedVariantDrumLayerLevelTuneResetRequest(captured.review, context, device, padNote, pad, layerIndex, layer);
  return { ...request, ...detachedObservation(request),
    expectedDrumLayerLevelTuneReset: structuredClone(request.expectedDrumLayerLevelTuneReset), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedLayer: structuredClone(request.expectedLayer) };
}

type VariantDrumLayerBandEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-band' }>;
export type VariantDrumLayerBandEditDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal; layerIndex: number; layer: HumanVariantDrumLayerOriginal };
export const variantDrumLayerBandEditDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDrumLayerBandEditRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layerIndex: number, layer: HumanVariantDrumLayerOriginal, lower: number, upper: number): VariantDrumLayerBandEditRequest {
  return HumanVariantRequestSchema.parse({ action: 'edit-drum-layer-band', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumLayerBandEdit: context, expectedDevice: device, padNote, expectedPad: pad, layerIndex, expectedLayer: layer, lower, upper }) as VariantDrumLayerBandEditRequest;
}
export function captureVariantDrumLayerBandEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number, layerIndex: number): VariantDrumLayerBandEditDraftCapture {
  const context = variantDrumLayerBandEditDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumLayerBandEditEligible(context, device, padNote, layerIndex)) throw new Error('Choose one original configured Drum Rack and recorded pad note and velocity-layer position on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, layer = pad.velocityLayers![layerIndex], request = parsedVariantDrumLayerBandEditRequest(review, context, device, padNote, pad, layerIndex, layer, layer.lower, layer.upper);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumLayerBandEdit) } },
    context: structuredClone(request.expectedDrumLayerBandEdit), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), layerIndex: request.layerIndex, layer: structuredClone(request.expectedLayer), projectName: project.name, variantName: variant.name };
}
export function variantDrumLayerBandEditRequest(captured: VariantDrumLayerBandEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, lower: number, upper: number): VariantDrumLayerBandEditRequest {
  const context = variantDrumLayerBandEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), originalLayer = HumanVariantDrumLayerOriginalSchema.safeParse(captured.layer);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device ? device.drumRack?.pads.find(pad => pad.note === padNote) : undefined, layerIndex = HumanVariantDrumLayerIndexSchema.parse(captured.layerIndex), layer = pad?.velocityLayers?.[layerIndex], nextLower = HumanVariantDrumLayerVelocitySchema.parse(lower), nextUpper = HumanVariantDrumLayerVelocitySchema.parse(upper);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !originalLayer.success || !device || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(originalLayer.data) || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumLayerBandEditEligible(context, device, padNote, layerIndex)) throw new Error('Compare again and reload this recorded Drum Rack pad note and velocity-layer position before editing its velocity band.');
  if (layer.lower === nextLower && layer.upper === nextUpper) throw new Error('Change the recorded Drum Rack velocity band before submitting this edit.');
  if (!isHumanVariantDrumLayerBandValid(device, padNote, layerIndex, nextLower, nextUpper)) throw new Error('Use finite velocity bounds from 0 to 1 with lower below upper and no overlap with another saved layer.');
  const request = parsedVariantDrumLayerBandEditRequest(captured.review, context, device, padNote, pad, layerIndex, layer, nextLower, nextUpper);
  return { ...request, ...detachedObservation(request),
    expectedDrumLayerBandEdit: structuredClone(request.expectedDrumLayerBandEdit), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedLayer: structuredClone(request.expectedLayer) };
}

type VariantDrumLayerRemovalRequest = Extract<HumanVariantRequest, { action: 'remove-drum-layer' }>;
export type VariantDrumLayerRemovalDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal; layerIndex: number; layer: HumanVariantDrumLayerOriginal };
export const variantDrumLayerRemovalDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDrumLayerRemovalRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layerIndex: number, layer: HumanVariantDrumLayerOriginal): VariantDrumLayerRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'remove-drum-layer', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumLayerRemoval: context, expectedDevice: device, padNote, expectedPad: pad, layerIndex, expectedLayer: layer }) as VariantDrumLayerRemovalRequest;
}
export function captureVariantDrumLayerRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number, layerIndex: number): VariantDrumLayerRemovalDraftCapture {
  const context = variantDrumLayerRemovalDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumLayerRemovalEligible(context, device, padNote, layerIndex)) throw new Error('Choose one original configured Drum Rack and recorded pad note and velocity-layer position on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, layer = pad.velocityLayers![layerIndex], request = parsedVariantDrumLayerRemovalRequest(review, context, device, padNote, pad, layerIndex, layer);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumLayerRemoval) } },
    context: structuredClone(request.expectedDrumLayerRemoval), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), layerIndex: request.layerIndex, layer: structuredClone(request.expectedLayer), projectName: project.name, variantName: variant.name };
}
export function variantDrumLayerRemovalRequest(captured: VariantDrumLayerRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantDrumLayerRemovalRequest {
  const context = variantDrumLayerRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), originalLayer = HumanVariantDrumLayerOriginalSchema.safeParse(captured.layer);
  const device = originalDevice.success && context.devices.find(original => original.id === originalDevice.data.id), padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device ? device.drumRack?.pads.find(pad => pad.note === padNote) : undefined, layerIndex = HumanVariantDrumLayerIndexSchema.parse(captured.layerIndex), layer = pad?.velocityLayers?.[layerIndex];
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !originalLayer.success || !device || !pad || !layer || JSON.stringify(layer) !== JSON.stringify(originalLayer.data) || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumLayerRemovalEligible(context, device, padNote, layerIndex)) throw new Error('Compare again and reload this recorded Drum Rack pad note and velocity-layer position before removing it.');
  if (!isHumanVariantDrumLayerRemovalValid(device, padNote, layerIndex)) throw new Error('Choose one existing saved velocity-layer position before removing it.');
  const request = parsedVariantDrumLayerRemovalRequest(captured.review, context, device, padNote, pad, layerIndex, layer);
  return { ...request, ...detachedObservation(request),
    expectedDrumLayerRemoval: structuredClone(request.expectedDrumLayerRemoval), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedLayer: structuredClone(request.expectedLayer) };
}

type VariantDrumPadRemovalRequest = Extract<HumanVariantRequest, { action: 'remove-drum-pad' }>;
export type VariantDrumPadRemovalDraftCapture = VariantDeviceBypassEditDraftCapture & { padNote: number; pad: HumanVariantDrumPadOriginal };
export const variantDrumPadRemovalDraftContext = variantDeviceBypassEditDraftContext;
function parsedVariantDrumPadRemovalRequest(review: VariantReview, context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal): VariantDrumPadRemovalRequest {
  return HumanVariantRequestSchema.parse({ action: 'remove-drum-pad', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumPadRemoval: context, expectedDevice: device, padNote, expectedPad: pad }) as VariantDrumPadRemovalRequest;
}
export function captureVariantDrumPadRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number): VariantDrumPadRemovalDraftCapture {
  const context = variantDrumPadRemovalDraftContext(review, project, variant), device = context.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumPadRemovalEligible(context, device, padNote) || !isHumanVariantDrumPadRemovalValid(device, padNote)) throw new Error('Choose one original configured Drum Rack and recorded pad note on its declared owner.');
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!, request = parsedVariantDrumPadRemovalRequest(review, context, device, padNote, pad);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumPadRemoval) } },
    context: structuredClone(request.expectedDrumPadRemoval), device: structuredClone(request.expectedDevice), padNote: request.padNote,
    pad: structuredClone(request.expectedPad), projectName: project.name, variantName: variant.name };
}
export function variantDrumPadRemovalRequest(captured: VariantDrumPadRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantDrumPadRemovalRequest {
  const context = variantDrumPadRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantDeviceBypassEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad);
  const device = originalDevice.success ? context.devices.find(original => original.id === originalDevice.data.id) : undefined, padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device?.drumRack?.pads.find(pad => pad.note === padNote);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !device || !pad || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumPadRemovalEligible(context, device, padNote)) throw new Error('Compare again and reload this recorded Drum Rack pad note before removing it.');
  if (!isHumanVariantDrumPadRemovalValid(device, padNote)) throw new Error('Remove only the selected recorded pad note and preserve a valid configured Drum Rack.');
  const request = parsedVariantDrumPadRemovalRequest(captured.review, context, device, padNote, pad);
  return { ...request, ...detachedObservation(request),
    expectedDrumPadRemoval: structuredClone(request.expectedDrumPadRemoval), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad) };
}

type VariantDrumPadSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-pad-source' }>;
export type VariantDrumPadSourceEditDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantDrumSourceContext; padNote: number; pad: HumanVariantDrumPadOriginal };
export function variantDrumPadSourceEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantDrumSourceContext {
  const devices = variantDeviceBypassEditDraftContext(review, project, variant), parsed = HumanVariantDrumSourceContextSchema.safeParse(review?.comparison.variantDrumSourceContext);
  if (!parsed.success || JSON.stringify(parsed.data.deviceContext) !== JSON.stringify(devices)) throw new Error('Compare again to obtain complete recorded Drum Rack WAV choices.');
  return parsed.data;
}
function parsedVariantDrumPadSourceEditRequest(review: VariantReview, context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, assetId: string): VariantDrumPadSourceEditRequest {
  const source = context.sources.find(original => original.assetId === assetId);
  return HumanVariantRequestSchema.parse({ action: 'edit-drum-pad-source', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumPadSourceEdit: context, expectedDevice: device, padNote, expectedPad: pad, assetId, expectedSource: source }) as VariantDrumPadSourceEditRequest;
}
export function captureVariantDrumPadSourceEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number): VariantDrumPadSourceEditDraftCapture {
  const context = variantDrumPadSourceEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumPadSourceEditEligible(context, device, padNote)) throw new Error('Choose one original configured Drum Rack pad with an available captured base WAV on its declared owner.');
  const pad = device.drumRack!.pads.find(original => original.note === padNote)!, request = parsedVariantDrumPadSourceEditRequest(review, context, device, padNote, pad, pad.assetId);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumPadSourceEdit.deviceContext), variantDrumSourceContext: structuredClone(request.expectedDrumPadSourceEdit) } },
    context: structuredClone(request.expectedDrumPadSourceEdit), device: structuredClone(request.expectedDevice), padNote: request.padNote, pad: structuredClone(request.expectedPad), projectName: project.name, variantName: variant.name };
}
export function variantDrumPadSourceEditRequest(captured: VariantDrumPadSourceEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, assetId: string): VariantDrumPadSourceEditRequest {
  const context = variantDrumPadSourceEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDrumSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device?.drumRack?.pads.find(original => original.note === padNote), sourceId = HumanVariantDrumPadSourceAssetIdSchema.parse(assetId);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !device || !pad || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumPadSourceEditEligible(context, device, padNote)) throw new Error('Compare again and reload this recorded Drum Rack pad and WAV choices before selecting its base source.');
  if (pad.assetId === sourceId) throw new Error('Choose a different recorded Drum Rack pad base WAV before submitting this edit.');
  if (!isHumanVariantDrumPadSourceValid(context, device, padNote, sourceId)) throw new Error('Choose an available captured project WAV and preserve a valid configured Drum Rack.');
  const request = parsedVariantDrumPadSourceEditRequest(captured.review, context, device, padNote, pad, sourceId);
  return { ...request, ...detachedObservation(request),
    expectedDrumPadSourceEdit: structuredClone(request.expectedDrumPadSourceEdit), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedSource: structuredClone(request.expectedSource) };
}

type VariantDrumLayerSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-source' }>;
export type VariantDrumLayerSourceEditDraftCapture = VariantDrumPadSourceEditDraftCapture & { layerIndex: number; layer: HumanVariantDrumLayerOriginal };
export const variantDrumLayerSourceEditDraftContext = variantDrumPadSourceEditDraftContext;
function parsedVariantDrumLayerSourceEditRequest(review: VariantReview, context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layerIndex: number, layer: HumanVariantDrumLayerOriginal, assetId: string): VariantDrumLayerSourceEditRequest {
  const source = context.sources.find(original => original.assetId === assetId);
  return HumanVariantRequestSchema.parse({ action: 'edit-drum-layer-source', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumLayerSourceEdit: context, expectedDevice: device, padNote, expectedPad: pad, layerIndex, expectedLayer: layer, assetId, expectedSource: source }) as VariantDrumLayerSourceEditRequest;
}
export function captureVariantDrumLayerSourceEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number, layerIndex: number): VariantDrumLayerSourceEditDraftCapture {
  const context = variantDrumLayerSourceEditDraftContext(review, project, variant), device = context.deviceContext.devices.find(original => original.id === deviceId);
  if (!device || !review || !variant || !isHumanVariantDrumLayerSourceEditEligible(context, device, padNote, layerIndex)) throw new Error('Choose one original configured Drum Rack velocity-layer position with an available captured WAV on its declared owner.');
  const pad = device.drumRack!.pads.find(original => original.note === padNote)!, layer = pad.velocityLayers![layerIndex], request = parsedVariantDrumLayerSourceEditRequest(review, context, device, padNote, pad, layerIndex, layer, layer.assetId);
  return { review: { ...review, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: { ...review.comparison,
    comparisonCapture: request.expectedComparison, variantDeviceBypassEditContext: structuredClone(request.expectedDrumLayerSourceEdit.deviceContext), variantDrumSourceContext: structuredClone(request.expectedDrumLayerSourceEdit) } },
    context: structuredClone(request.expectedDrumLayerSourceEdit), device: structuredClone(request.expectedDevice), padNote: request.padNote, pad: structuredClone(request.expectedPad), layerIndex: request.layerIndex, layer: structuredClone(request.expectedLayer), projectName: project.name, variantName: variant.name };
}
export function variantDrumLayerSourceEditRequest(captured: VariantDrumLayerSourceEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, assetId: string): VariantDrumLayerSourceEditRequest {
  const context = variantDrumLayerSourceEditDraftContext(captured.review, project, variant), originalContext = HumanVariantDrumSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), originalLayer = HumanVariantDrumLayerOriginalSchema.safeParse(captured.layer);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device?.drumRack?.pads.find(original => original.note === padNote), layerIndex = HumanVariantDrumLayerIndexSchema.parse(captured.layerIndex), layer = pad?.velocityLayers?.[layerIndex], sourceId = HumanVariantDrumPadSourceAssetIdSchema.parse(assetId);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !originalLayer.success || !device || !pad || !layer || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || JSON.stringify(layer) !== JSON.stringify(originalLayer.data) || !isHumanVariantDrumLayerSourceEditEligible(context, device, padNote, layerIndex)) throw new Error('Compare again and reload this recorded Drum Rack velocity-layer position and WAV choices before selecting its source.');
  if (layer.assetId === sourceId) throw new Error('Choose a different recorded Drum Rack velocity-layer WAV before submitting this edit.');
  if (!isHumanVariantDrumLayerSourceValid(context, device, padNote, layerIndex, sourceId)) throw new Error('Choose an available captured project WAV and preserve a valid configured Drum Rack.');
  const request = parsedVariantDrumLayerSourceEditRequest(captured.review, context, device, padNote, pad, layerIndex, layer, sourceId);
  return { ...request, ...detachedObservation(request),
    expectedDrumLayerSourceEdit: structuredClone(request.expectedDrumLayerSourceEdit), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), expectedLayer: structuredClone(request.expectedLayer), expectedSource: structuredClone(request.expectedSource) };
}

type VariantDrumLayerCreationRequest = Extract<HumanVariantRequest, { action: 'create-drum-layer' }>;
export type VariantDrumLayerCreationDraftCapture = VariantDrumPadSourceEditDraftCapture;
export const variantDrumLayerCreationDraftContext = variantDrumPadSourceEditDraftContext;
function parsedVariantDrumLayerCreationRequest(review: VariantReview, context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, pad: HumanVariantDrumPadOriginal, layer: HumanVariantDrumLayerOriginal): VariantDrumLayerCreationRequest {
  const source = context.sources.find(original => original.assetId === layer.assetId);
  return HumanVariantRequestSchema.parse({ action: 'create-drum-layer', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumLayerCreation: context, expectedDevice: device, padNote, expectedPad: pad, layer, expectedSource: source }) as VariantDrumLayerCreationRequest;
}
export function captureVariantDrumLayerCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number): VariantDrumLayerCreationDraftCapture {
  const context = variantDrumLayerCreationDraftContext(review, project, variant), capture = captureVariantDrumPadRemovalDraft(review, project, variant, deviceId, padNote);
  if (JSON.stringify(context.deviceContext) !== JSON.stringify(capture.context) || !isHumanVariantDrumLayerCreationEligible(context, capture.device, padNote)) throw new Error('Choose one original configured Drum Rack pad with space for a new saved layer and an available captured WAV.');
  return { ...capture, review: { ...capture.review, comparison: { ...capture.review.comparison, variantDrumSourceContext: structuredClone(context) } }, context: structuredClone(context) };
}
export function variantDrumLayerCreationRequest(captured: VariantDrumLayerCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, layer: HumanVariantDrumLayerOriginal): VariantDrumLayerCreationRequest {
  const context = variantDrumLayerCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantDrumSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalPad = HumanVariantDrumPadOriginalSchema.safeParse(captured.pad), proposed = HumanVariantDrumLayerOriginalSchema.parse(layer);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), pad = device?.drumRack?.pads.find(original => original.note === padNote);
  if (!originalContext.success || !originalDevice.success || !originalPad.success || !device || !pad || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(pad) !== JSON.stringify(originalPad.data) || !isHumanVariantDrumLayerCreationEligible(context, device, padNote)) throw new Error('Compare again and reload this recorded Drum Rack pad and WAV choices before adding a velocity layer.');
  if (!isHumanVariantDrumLayerCreationValid(context, device, padNote, proposed)) throw new Error('Choose an available captured project WAV, a finite unused band and valid layer settings.');
  const request = parsedVariantDrumLayerCreationRequest(captured.review, context, device, padNote, pad, proposed);
  return { ...request, ...detachedObservation(request),
    expectedDrumLayerCreation: structuredClone(request.expectedDrumLayerCreation), expectedDevice: structuredClone(request.expectedDevice), expectedPad: structuredClone(request.expectedPad), layer: structuredClone(request.layer), expectedSource: structuredClone(request.expectedSource) };
}

type VariantDrumPadCreationRequest = Extract<HumanVariantRequest, { action: 'create-drum-pad' }>;
export type VariantDrumPadCreationDraftCapture = Omit<VariantDeviceBypassEditDraftCapture, 'context'> & { context: HumanVariantDrumSourceContext; padNote: number };
export const variantDrumPadCreationDraftContext = variantDrumPadSourceEditDraftContext;
function parsedVariantDrumPadCreationRequest(review: VariantReview, context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, assetId: string): VariantDrumPadCreationRequest {
  const source = context.sources.find(original => original.assetId === assetId);
  return HumanVariantRequestSchema.parse({ action: 'create-drum-pad', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedDrumPadCreation: context, expectedDevice: device, padNote, assetId, expectedSource: source }) as VariantDrumPadCreationRequest;
}
export function captureVariantDrumPadCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, padNote: number): VariantDrumPadCreationDraftCapture {
  const context = variantDrumPadCreationDraftContext(review, project, variant), capture = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId);
  if (JSON.stringify(context.deviceContext) !== JSON.stringify(capture.context) || !isHumanVariantDrumPadCreationEligible(context, capture.device, padNote)) throw new Error('Choose one original recorded Drum Rack, an empty MIDI note and an available captured WAV.');
  return { ...capture, review: { ...capture.review, comparison: { ...capture.review.comparison, variantDrumSourceContext: structuredClone(context) } }, context: structuredClone(context), padNote: HumanVariantDrumPadNoteSchema.parse(padNote) };
}
export function variantDrumPadCreationRequest(captured: VariantDrumPadCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, assetId: string): VariantDrumPadCreationRequest {
  const context = variantDrumPadCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantDrumSourceContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, padNote = HumanVariantDrumPadNoteSchema.parse(captured.padNote), sourceId = HumanVariantDrumPadSourceAssetIdSchema.parse(assetId);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantDrumPadCreationEligible(context, device, padNote)) throw new Error('Compare again and reload this recorded Drum Rack, empty note and WAV choices before assigning a pad.');
  if (!isHumanVariantDrumPadCreationValid(context, device, padNote, sourceId)) throw new Error('Choose an available captured project WAV and preserve a valid Drum Rack.');
  const request = parsedVariantDrumPadCreationRequest(captured.review, context, device, padNote, sourceId);
  return { ...request, ...detachedObservation(request),
    expectedDrumPadCreation: structuredClone(request.expectedDrumPadCreation), expectedDevice: structuredClone(request.expectedDevice), expectedSource: structuredClone(request.expectedSource) };
}

type VariantSoundFontPresetEditRequest = Extract<HumanVariantRequest, { action: 'edit-soundfont-preset' }>;
export interface VariantSoundFontPresetEditDraftCapture extends Omit<VariantDeviceBypassEditDraftCapture, 'context'> { context: HumanVariantSoundFontPresetEditContext }
export function variantSoundFontPresetEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSoundFontPresetEditContext {
  const deviceContext = variantDeviceBypassEditDraftContext(review, project, variant), context = buildHumanVariantSoundFontPresetEditContext(deviceContext);
  if (!context) throw new Error('Compare again to capture the complete recorded devices and bundled SoundFont catalog.');
  return context;
}
export function captureVariantSoundFontPresetEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSoundFontPresetEditDraftCapture {
  const captured = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId), context = variantSoundFontPresetEditDraftContext(review, project, variant);
  if (JSON.stringify(context.deviceContext) !== JSON.stringify(captured.context) || !isHumanVariantSoundFontPresetEditEligible(context, captured.device)) throw new Error('Choose one original configured recorded SoundFont using the bundled library.');
  return { ...captured, context: structuredClone(context) };
}
export function variantSoundFontPresetEditRequest(captured: VariantSoundFontPresetEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, bank: number, program: number): VariantSoundFontPresetEditRequest {
  const context = variantSoundFontPresetEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSoundFontPresetEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, nextBank = HumanVariantSoundFontBankSchema.parse(bank), nextProgram = HumanVariantSoundFontProgramSchema.parse(program), preset = context.library.presets.find(original => original.bank === nextBank && original.program === nextProgram);
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSoundFontPresetEditEligible(context, device)) throw new Error('Compare again and reload this recorded SoundFont and bundled catalog before selecting a preset.');
  if (!preset || !isHumanVariantSoundFontPresetValid(context, device, preset)) throw new Error('Choose an available captured bundled SoundFont preset.');
  if (device.soundfont!.bank === preset.bank && device.soundfont!.program === preset.program && device.presetName === preset.name) throw new Error('Change the recorded SoundFont preset before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-soundfont-preset', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSoundFontPresetEdit: context, expectedDevice: device, preset }) as VariantSoundFontPresetEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSoundFontPresetEdit: structuredClone(request.expectedSoundFontPresetEdit), expectedDevice: structuredClone(request.expectedDevice), preset: structuredClone(request.preset) };
}

type VariantImportedSoundFontPresetEditRequest = Extract<HumanVariantRequest, { action: 'edit-imported-soundfont-preset' }>;
export interface VariantImportedSoundFontPresetEditDraftCapture extends Omit<VariantDeviceBypassEditDraftCapture, 'context'> {
  context: HumanVariantImportedSoundFontPresetEditContext; library: HumanVariantImportedSoundFontLibraryOriginal;
}
export function variantImportedSoundFontPresetEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantImportedSoundFontPresetEditContext {
  const deviceContext = variantDeviceBypassEditDraftContext(review, project, variant), parsed = HumanVariantImportedSoundFontPresetEditContextSchema.safeParse(review?.comparison.variantImportedSoundFontPresetEditContext);
  if (!parsed.success || JSON.stringify(parsed.data.deviceContext) !== JSON.stringify(deviceContext)) throw new Error('Compare again to capture complete recorded devices and imported SoundFont library/catalog originals.');
  return parsed.data;
}
export function captureVariantImportedSoundFontPresetEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantImportedSoundFontPresetEditDraftCapture {
  const captured = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId), context = variantImportedSoundFontPresetEditDraftContext(review, project, variant), library = context.libraries.find(original => original.id === captured.device.soundfont?.assetId);
  if (!library || JSON.stringify(context.deviceContext) !== JSON.stringify(captured.context) || !isHumanVariantImportedSoundFontPresetEditEligible(context, captured.device)) throw new Error('Choose one original configured imported SoundFont with its complete recorded library catalog.');
  return { ...captured, review: { ...captured.review, comparison: { ...captured.review.comparison, variantImportedSoundFontPresetEditContext: structuredClone(context) } }, context: structuredClone(context), library: structuredClone(library) };
}
export function variantImportedSoundFontPresetEditRequest(captured: VariantImportedSoundFontPresetEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, bank: number, program: number): VariantImportedSoundFontPresetEditRequest {
  const context = variantImportedSoundFontPresetEditDraftContext(captured.review, project, variant), originalContext = HumanVariantImportedSoundFontPresetEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device), originalLibrary = HumanVariantImportedSoundFontLibraryOriginalSchema.safeParse(captured.library);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined, library = device && context.libraries.find(original => original.id === device.soundfont?.assetId), nextBank = HumanVariantSoundFontBankSchema.parse(bank), nextProgram = HumanVariantSoundFontProgramSchema.parse(program), preset = library?.soundfontPresets.find(original => original.bank === nextBank && original.program === nextProgram);
  if (!originalContext.success || !originalDevice.success || !originalLibrary.success || !device || !library || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || JSON.stringify(library) !== JSON.stringify(originalLibrary.data) || !isHumanVariantImportedSoundFontPresetEditEligible(context, device)) throw new Error('Compare again and reload this recorded imported SoundFont and its original library catalog before selecting a preset.');
  if (!preset || !isHumanVariantImportedSoundFontPresetValid(context, device, preset)) throw new Error('Choose an available captured preset from this recorded imported library.');
  if (device.soundfont!.bank === preset.bank && device.soundfont!.program === preset.program && device.presetName === preset.name) throw new Error('Change the recorded imported SoundFont preset before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-imported-soundfont-preset', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedImportedSoundFontPresetEdit: context, expectedDevice: device, preset }) as VariantImportedSoundFontPresetEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedImportedSoundFontPresetEdit: structuredClone(request.expectedImportedSoundFontPresetEdit), expectedDevice: structuredClone(request.expectedDevice), preset: structuredClone(request.preset) };
}

type VariantSoundFontLibraryEditRequest = Extract<HumanVariantRequest, { action: 'edit-soundfont-library' }>;
export interface VariantSoundFontLibraryEditDraftCapture extends Omit<VariantDeviceBypassEditDraftCapture, 'context'> { context: HumanVariantSoundFontLibraryEditContext }
export function variantSoundFontLibraryEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSoundFontLibraryEditContext {
  const deviceContext = variantDeviceBypassEditDraftContext(review, project, variant), parsed = HumanVariantSoundFontLibraryEditContextSchema.safeParse(review?.comparison.variantSoundFontLibraryEditContext);
  if (!parsed.success || JSON.stringify(parsed.data.deviceContext) !== JSON.stringify(deviceContext)) throw new Error('Compare again to capture complete recorded devices and available SoundFont library/catalog originals.');
  return parsed.data;
}
export function captureVariantSoundFontLibraryEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string): VariantSoundFontLibraryEditDraftCapture {
  const captured = captureVariantDeviceBypassEditDraft(review, project, variant, deviceId), context = variantSoundFontLibraryEditDraftContext(review, project, variant);
  if (JSON.stringify(context.deviceContext) !== JSON.stringify(captured.context) || !isHumanVariantSoundFontLibraryEditEligible(context, captured.device)) throw new Error('Choose one original configured recorded SoundFont with its complete library originals.');
  return { ...captured, review: { ...captured.review, comparison: { ...captured.review.comparison, variantSoundFontLibraryEditContext: structuredClone(context) } }, context: structuredClone(context) };
}
export function variantSoundFontLibraryEditRequest(captured: VariantSoundFontLibraryEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, kind: HumanVariantSoundFontLibrarySelection['kind'], libraryId: string): VariantSoundFontLibraryEditRequest {
  const context = variantSoundFontLibraryEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSoundFontLibraryEditContextSchema.safeParse(captured.context), originalDevice = HumanVariantDeviceOriginalSchema.safeParse(captured.device);
  const device = originalDevice.success ? context.deviceContext.devices.find(original => original.id === originalDevice.data.id) : undefined;
  if (!originalContext.success || !originalDevice.success || !device || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || !validVariantName(captured.projectName) || !validVariantName(captured.variantName)
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(device) !== JSON.stringify(originalDevice.data) || !isHumanVariantSoundFontLibraryEditEligible(context, device)) throw new Error('Compare again and reload this recorded SoundFont and its complete original libraries before selecting a library.');
  const library = kind === 'bundled' ? context.bundledLibrary : kind === 'imported' ? context.importedLibraries.find(original => original.id === libraryId) : undefined;
  const parsed = HumanVariantSoundFontLibrarySelectionSchema.safeParse({ kind, library });
  if (!parsed.success || parsed.data.library.id !== libraryId) throw new Error('Choose an explicit captured bundled or imported SoundFont library.');
  const changes = humanVariantSoundFontLibraryEditChanges(context, device, parsed.data);
  if (!changes) throw new Error('Choose an available captured SoundFont library with a valid recorded default preset.');
  if (!isHumanVariantSoundFontLibraryEditChanged(device, changes)) throw new Error('Change the recorded SoundFont library or its default preset before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-soundfont-library', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSoundFontLibraryEdit: context, expectedDevice: device, librarySelection: parsed.data }) as VariantSoundFontLibraryEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSoundFontLibraryEdit: structuredClone(request.expectedSoundFontLibraryEdit), expectedDevice: structuredClone(request.expectedDevice), librarySelection: structuredClone(request.librarySelection) };
}

type VariantSendGainEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-gain' }>;
export interface VariantSendGainEditDraftCapture {
  review: VariantReview;
  context: HumanVariantSendEditContext;
  send: HumanVariantSendOriginal;
  projectName: string;
  variantName: string;
}
export function variantSendGainEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSendEditContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing a send.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  SendComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantSendEditContextSchema.safeParse(review.comparison.variantSendEditContext);
  if (!parsed.success) throw new Error('Compare again to capture complete recorded send originals.');
  return structuredClone(parsed.data);
}
export function captureVariantSendGainEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sendId: string): VariantSendGainEditDraftCapture {
  const context = variantSendGainEditDraftContext(review, project, variant), send = context.sends.find(original => original.id === sendId);
  if (!send || !review || !variant) throw new Error('Choose one original recorded send.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-gain', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSendEdit: context, expectedSend: send, gainDb: 0 }) as VariantSendGainEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendEditContext: structuredClone(context) } },
    context: structuredClone(context), send: structuredClone(send), projectName: project.name, variantName: variant.name };
}
export function variantSendGainEditRequest(captured: VariantSendGainEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, gainDb: number): VariantSendGainEditRequest {
  const context = variantSendGainEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSendEditContextSchema.safeParse(captured.context), original = HumanVariantSendOriginalSchema.safeParse(captured.send);
  const send = original.success ? context.sends.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !send || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(send) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded send and its complete originals before changing its gain.');
  const proposed = HumanVariantSendGainSchema.safeParse(gainDb);
  if (!proposed.success) throw new Error('Use a finite send gain from -120 to 24 dB.');
  if (proposed.data === send.gainDb) throw new Error('Change the recorded send gain before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-gain', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSendEdit: context, expectedSend: send, gainDb: proposed.data }) as VariantSendGainEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendEdit: structuredClone(request.expectedSendEdit), expectedSend: structuredClone(request.expectedSend) };
}

type VariantSendCreationRequest = Extract<HumanVariantRequest, { action: 'add-send' }>;
export interface VariantSendCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantSendCreationContext;
  source: HumanVariantSendEndpoint;
  destination: HumanVariantSendEndpoint;
  projectName: string;
  variantName: string;
}
export function variantSendCreationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSendCreationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing send endpoints.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  SendComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantSendCreationContextSchema.safeParse(review.comparison.variantSendCreationContext);
  if (!parsed.success) throw new Error('Compare again to capture complete routing originals.');
  return structuredClone(parsed.data);
}
export function captureVariantSendCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sourceId: string, destinationId: string): VariantSendCreationDraftCapture {
  const context = variantSendCreationDraftContext(review, project, variant), source = context.tracks[sourceId], destination = context.tracks[destinationId];
  if (!source || !destination || !review || !variant || !isHumanVariantSendCreationEligible(context, source, destination)) throw new Error('Choose original send endpoints with an unused aux destination and no feedback path.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-send', ...reviewObservation(review),
    expectedSendCreation: context, expectedSource: source, expectedDestination: destination }) as VariantSendCreationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } },
    context: structuredClone(context), source: structuredClone(source), destination: structuredClone(destination), projectName: project.name, variantName: variant.name };
}
export function variantSendCreationRequest(captured: VariantSendCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSendCreationRequest {
  const context = variantSendCreationDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context),
    source = HumanVariantSendEndpointSchema.safeParse(captured.source), destination = HumanVariantSendEndpointSchema.safeParse(captured.destination);
  if (!original.success || !source.success || !destination.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(original.data) || !isHumanVariantSendCreationEligible(context, source.data, destination.data)) throw new Error('Compare again and reload the original routing context and chosen endpoints before adding this send.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-send', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedSendCreation: context, expectedSource: source.data, expectedDestination: destination.data }) as VariantSendCreationRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendCreation: structuredClone(request.expectedSendCreation), expectedSource: structuredClone(request.expectedSource), expectedDestination: structuredClone(request.expectedDestination) };
}

type VariantSendDestinationEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-destination' }>;
export interface VariantSendDestinationEditDraftCapture {
  review: VariantReview;
  context: HumanVariantSendCreationContext;
  send: HumanVariantSendOriginal;
  destination: HumanVariantSendEndpoint;
  projectName: string;
  variantName: string;
}
export const variantSendDestinationEditDraftContext = variantSendCreationDraftContext;
export function captureVariantSendDestinationEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sendId: string, destinationId: string): VariantSendDestinationEditDraftCapture {
  const context = variantSendDestinationEditDraftContext(review, project, variant), send = context.sends[sendId], destination = context.tracks[destinationId];
  if (!send || !destination || !review || !variant || !isHumanVariantSendDestinationEditEligible(context, send, destination)) throw new Error('Choose an original send and a different valid aux destination.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-destination', ...reviewObservation(review),
    expectedSendDestinationEdit: context, expectedSend: send, expectedDestination: destination }) as VariantSendDestinationEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } },
    context: structuredClone(context), send: structuredClone(send), destination: structuredClone(destination), projectName: project.name, variantName: variant.name };
}
export function variantSendDestinationEditRequest(captured: VariantSendDestinationEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSendDestinationEditRequest {
  const context = variantSendDestinationEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context),
    send = HumanVariantSendOriginalSchema.safeParse(captured.send), destination = HumanVariantSendEndpointSchema.safeParse(captured.destination);
  if (!original.success || !send.success || !destination.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(original.data) || !isHumanVariantSendDestinationEditEligible(context, send.data, destination.data)) throw new Error('Compare again and reload the complete routing originals, recorded send and new destination before changing this route.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-destination', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedSendDestinationEdit: context, expectedSend: send.data, expectedDestination: destination.data }) as VariantSendDestinationEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendDestinationEdit: structuredClone(request.expectedSendDestinationEdit), expectedSend: structuredClone(request.expectedSend), expectedDestination: structuredClone(request.expectedDestination) };
}

type VariantReturnSendCreationRequest = Extract<HumanVariantRequest, { action: 'add-return-send' }>;
export interface VariantReturnSendCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantSendCreationContext;
  source: HumanVariantSendEndpoint;
  defaults: HumanVariantReturnSendCreationDefaults;
  projectName: string;
  variantName: string;
}
export const variantReturnSendCreationDraftContext = variantSendCreationDraftContext;
export function captureVariantReturnSendCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sourceId: string): VariantReturnSendCreationDraftCapture {
  const context = variantReturnSendCreationDraftContext(review, project, variant), source = context.tracks[sourceId], defaults = buildHumanVariantReturnSendCreationDefaults(context);
  if (!source || !defaults || !review || !variant || !isHumanVariantReturnSendCreationEligible(context, source)) throw new Error('Choose one original non-master send source with complete routing and Master originals.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-return-send', ...reviewObservation(review),
    expectedReturnSendCreation: context, expectedSource: source }) as VariantReturnSendCreationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } },
    context: structuredClone(context), source: structuredClone(source), defaults: structuredClone(defaults), projectName: project.name, variantName: variant.name };
}
export function variantReturnSendCreationRequest(captured: VariantReturnSendCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantReturnSendCreationRequest {
  const context = variantReturnSendCreationDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), source = HumanVariantSendEndpointSchema.safeParse(captured.source),
    capturedDefaults = HumanVariantReturnSendCreationDefaultsSchema.safeParse(captured.defaults), defaults = buildHumanVariantReturnSendCreationDefaults(context);
  if (!original.success || !source.success || !capturedDefaults.success || !defaults || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(original.data) || JSON.stringify(defaults) !== JSON.stringify(capturedDefaults.data) || !isHumanVariantReturnSendCreationEligible(context, source.data)) throw new Error('Compare again and reload the source, Master, return defaults and complete routing originals before creating this return and send.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-return-send', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedReturnSendCreation: context, expectedSource: source.data }) as VariantReturnSendCreationRequest;
  return { ...request, ...detachedObservation(request),
    expectedReturnSendCreation: structuredClone(request.expectedReturnSendCreation), expectedSource: structuredClone(request.expectedSource) };
}

type VariantSidechainEnabledEditRequest = Extract<HumanVariantRequest, { action: 'edit-sidechain-enabled' }>;
export interface VariantSidechainEnabledEditDraftCapture {
  review: VariantReview;
  context: HumanVariantSendCreationContext;
  route: HumanVariantSendCreationContext['sidechains'][string];
  projectName: string;
  variantName: string;
}
export const variantSidechainEnabledEditDraftContext = variantSendCreationDraftContext;
export function captureVariantSidechainEnabledEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, routeId: string): VariantSidechainEnabledEditDraftCapture {
  const context = variantSidechainEnabledEditDraftContext(review, project, variant), route = context.sidechains[routeId];
  if (!route || !review || !variant || !isHumanVariantSidechainEnabledEditEligible(context, route)) throw new Error('Choose an original route to an owned built-in Compressor.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sidechain-enabled', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSidechainEnabledEdit: context, expectedRoute: route, enabled: route.enabled }) as VariantSidechainEnabledEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } },
    context: structuredClone(context), route: structuredClone(route), projectName: project.name, variantName: variant.name };
}
export function variantSidechainEnabledEditRequest(captured: VariantSidechainEnabledEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, enabled: boolean): VariantSidechainEnabledEditRequest {
  const context = variantSidechainEnabledEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context),
    route = HumanVariantSidechainOriginalSchema.safeParse(captured.route), proposed = HumanVariantSidechainEnabledSchema.safeParse(enabled);
  if (!original.success || !route.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(original.data) || !isHumanVariantSidechainEnabledEditEligible(context, route.data)) throw new Error('Compare again and reload this recorded Compressor key and its complete routing originals before changing its enabled state.');
  if (!proposed.success) throw new Error('Choose an explicit Compressor key enabled state.');
  if (proposed.data === route.data.enabled) throw new Error('Change the recorded Compressor key enabled state before submitting this edit.');
  if (proposed.data && !canEnableHumanVariantSidechain(context, route.data)) throw new Error('Choose a valid bus 0 Compressor key without another enabled key or routing feedback.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sidechain-enabled', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSidechainEnabledEdit: context, expectedRoute: route.data, enabled: proposed.data }) as VariantSidechainEnabledEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSidechainEnabledEdit: structuredClone(request.expectedSidechainEnabledEdit), expectedRoute: structuredClone(request.expectedRoute) };
}

type VariantSidechainRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-sidechain' }>;
export type VariantSidechainRemovalDraftCapture = VariantSidechainEnabledEditDraftCapture;
export const variantSidechainRemovalDraftContext = variantSidechainEnabledEditDraftContext;
export const captureVariantSidechainRemovalDraft = captureVariantSidechainEnabledEditDraft;
export function variantSidechainRemovalRequest(captured: VariantSidechainRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSidechainRemovalRequest {
  const context = variantSidechainRemovalDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), route = HumanVariantSidechainOriginalSchema.safeParse(captured.route);
  if (!original.success || !route.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(original.data) || !isHumanVariantSidechainEnabledEditEligible(context, route.data)) throw new Error('Compare again and reload this recorded Compressor key and its complete routing originals before removing it.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-sidechain', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSidechainRemoval: context, expectedRoute: route.data }) as VariantSidechainRemovalRequest;
  return { ...request, ...detachedObservation(request),
    expectedSidechainRemoval: structuredClone(request.expectedSidechainRemoval), expectedRoute: structuredClone(request.expectedRoute) };
}

type VariantSidechainSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-sidechain-source' }>;
export interface VariantSidechainSourceEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; route: HumanVariantSendCreationContext['sidechains'][string]; source: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export const variantSidechainSourceEditDraftContext = variantSidechainEnabledEditDraftContext;
export function captureVariantSidechainSourceEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, routeId: string, sourceId: string): VariantSidechainSourceEditDraftCapture {
  const context = variantSidechainSourceEditDraftContext(review, project, variant), route = context.sidechains[routeId], source = context.tracks[sourceId];
  if (!route || !source || !review || !variant || !isHumanVariantSidechainSourceEditEligible(context, route, source)) throw new Error('Choose an original bus 0 Compressor key and a different valid recorded source.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sidechain-source', ...reviewObservation(review), expectedSidechainSourceEdit: context, expectedRoute: route, expectedSource: source }) as VariantSidechainSourceEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), route: structuredClone(route), source: structuredClone(source), projectName: project.name, variantName: variant.name };
}
export function variantSidechainSourceEditRequest(captured: VariantSidechainSourceEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSidechainSourceEditRequest {
  const context = variantSidechainSourceEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), route = HumanVariantSidechainOriginalSchema.safeParse(captured.route), source = HumanVariantSendEndpointSchema.safeParse(captured.source);
  if (!original.success || !route.success || !source.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantSidechainSourceEditEligible(context, route.data, source.data)) throw new Error('Compare again and reload the original Compressor key, new source and complete routing originals before changing this source.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sidechain-source', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedSidechainSourceEdit: context, expectedRoute: route.data, expectedSource: source.data }) as VariantSidechainSourceEditRequest;
  return { ...request, ...detachedObservation(request), expectedSidechainSourceEdit: structuredClone(request.expectedSidechainSourceEdit), expectedRoute: structuredClone(request.expectedRoute), expectedSource: structuredClone(request.expectedSource) };
}

type VariantSidechainCreationRequest = Extract<HumanVariantRequest, { action: 'add-sidechain' }>;
export interface VariantSidechainCreationDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; device: HumanVariantSendCreationContext['devices'][string]; source: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export const variantSidechainCreationDraftContext = variantSidechainEnabledEditDraftContext;
export function captureVariantSidechainCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deviceId: string, sourceId: string): VariantSidechainCreationDraftCapture {
  const context = variantSidechainCreationDraftContext(review, project, variant), device = context.devices[deviceId], source = context.tracks[sourceId];
  if (!device || !source || !review || !variant || !isHumanVariantSidechainCreationEligible(context, device, source)) throw new Error('Choose an original owned Compressor with no bus 0 or enabled key and a valid recorded source.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-sidechain', ...reviewObservation(review), expectedSidechainCreation: context, expectedDevice: device, expectedSource: source }) as VariantSidechainCreationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), device: structuredClone(device), source: structuredClone(source), projectName: project.name, variantName: variant.name };
}
export function variantSidechainCreationRequest(captured: VariantSidechainCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSidechainCreationRequest {
  const context = variantSidechainCreationDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), device = HumanVariantDeviceOriginalSchema.safeParse(captured.device), source = HumanVariantSendEndpointSchema.safeParse(captured.source);
  if (!original.success || !device.success || !source.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantSidechainCreationEligible(context, device.data, source.data)) throw new Error('Compare again and reload the original Compressor, source and complete routing originals before adding this key.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-sidechain', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedSidechainCreation: context, expectedDevice: device.data, expectedSource: source.data }) as VariantSidechainCreationRequest;
  return { ...request, ...detachedObservation(request), expectedSidechainCreation: structuredClone(request.expectedSidechainCreation), expectedDevice: structuredClone(request.expectedDevice), expectedSource: structuredClone(request.expectedSource) };
}

type VariantTrackOutputEditRequest = Extract<HumanVariantRequest, { action: 'edit-track-output' }>;
export interface VariantTrackOutputEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; source: HumanVariantSendEndpoint; destination: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export const variantTrackOutputEditDraftContext = variantSendCreationDraftContext;
export function captureVariantTrackOutputEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sourceId: string, destinationId: string): VariantTrackOutputEditDraftCapture {
  const context = variantTrackOutputEditDraftContext(review, project, variant), source = context.tracks[sourceId], destination = context.tracks[destinationId];
  if (!source || !destination || !review || !variant || !isHumanVariantTrackOutputEditEligible(context, source, destination)) throw new Error('Choose an original non-master track and a different valid aux or Master output.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-output', ...reviewObservation(review), expectedTrackOutputEdit: context, expectedSource: source, expectedDestination: destination }) as VariantTrackOutputEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), source: structuredClone(source), destination: structuredClone(destination), projectName: project.name, variantName: variant.name };
}
export function variantTrackOutputEditRequest(captured: VariantTrackOutputEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTrackOutputEditRequest {
  const context = variantTrackOutputEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), source = HumanVariantSendEndpointSchema.safeParse(captured.source), destination = HumanVariantSendEndpointSchema.safeParse(captured.destination);
  if (!original.success || !source.success || !destination.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTrackOutputEditEligible(context, source.data, destination.data)) throw new Error('Compare again and reload the original source, output destination and complete routing originals before routing this track.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-output', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTrackOutputEdit: context, expectedSource: source.data, expectedDestination: destination.data }) as VariantTrackOutputEditRequest;
  return { ...request, ...detachedObservation(request), expectedTrackOutputEdit: structuredClone(request.expectedTrackOutputEdit), expectedSource: structuredClone(request.expectedSource), expectedDestination: structuredClone(request.expectedDestination) };
}

type VariantTrackCollapsedEditRequest = Extract<HumanVariantRequest, { action: 'edit-track-collapsed' }>;
export interface VariantTrackCollapsedEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; track: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export const variantTrackCollapsedEditDraftContext = variantSendCreationDraftContext;
export function captureVariantTrackCollapsedEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantTrackCollapsedEditDraftCapture {
  const context = variantTrackCollapsedEditDraftContext(review, project, variant), track = context.tracks[trackId];
  if (!track || !review || !variant || !isHumanVariantTrackCollapsedEditEligible(context, track)) throw new Error('Choose one complete original recorded track.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-collapsed', ...reviewObservation(review), expectedTrackCollapsedEdit: context, expectedTrack: track, collapsed: track.collapsed }) as VariantTrackCollapsedEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), projectName: project.name, variantName: variant.name };
}
export function variantTrackCollapsedEditRequest(captured: VariantTrackCollapsedEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, collapsed: boolean): VariantTrackCollapsedEditRequest {
  const context = variantTrackCollapsedEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), proposed = HumanVariantTrackCollapsedSchema.safeParse(collapsed);
  if (!original.success || !track.success || !proposed.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTrackCollapsedEditEligible(context, track.data)) throw new Error('Compare again and reload the original track and complete routing/hierarchy originals before changing its saved collapse state.');
  if (proposed.data === track.data.collapsed) throw new Error('Change the recorded track collapse state before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-collapsed', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTrackCollapsedEdit: context, expectedTrack: track.data, collapsed: proposed.data }) as VariantTrackCollapsedEditRequest;
  return { ...request, ...detachedObservation(request), expectedTrackCollapsedEdit: structuredClone(request.expectedTrackCollapsedEdit), expectedTrack: structuredClone(request.expectedTrack) };
}

type VariantTrackParentEditRequest = Extract<HumanVariantRequest, { action: 'move-track-parent' }>;
export interface VariantTrackParentEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; track: HumanVariantSendEndpoint; parent: HumanVariantSendEndpoint | null; projectName: string; variantName: string;
}
export const variantTrackParentEditDraftContext = variantSendCreationDraftContext;
export function captureVariantTrackParentEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, parentId: string | null): VariantTrackParentEditDraftCapture {
  const context = variantTrackParentEditDraftContext(review, project, variant), track = context.tracks[trackId], parent = parentId === null ? null : context.tracks[parentId];
  if (!track || parent === undefined || !review || !variant || !isHumanVariantTrackParentEditEligible(context, track, parent)) throw new Error('Choose a complete original non-Master track and another full folder outside its subtree, or explicit Top level.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-track-parent', ...reviewObservation(review), expectedTrackParentEdit: context, expectedTrack: track, expectedParent: parent }) as VariantTrackParentEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), parent: structuredClone(parent), projectName: project.name, variantName: variant.name };
}
export function variantTrackParentEditRequest(captured: VariantTrackParentEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTrackParentEditRequest {
  const context = variantTrackParentEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), parent = HumanVariantSendEndpointSchema.nullable().safeParse(captured.parent);
  if (!original.success || !track.success || !parent.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTrackParentEditEligible(context, track.data, parent.data)) throw new Error('Compare again and reload the complete original track, parent destination and hierarchy/routing records before moving its parent.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-track-parent', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTrackParentEdit: context, expectedTrack: track.data, expectedParent: parent.data }) as VariantTrackParentEditRequest;
  return { ...request, ...detachedObservation(request), expectedTrackParentEdit: structuredClone(request.expectedTrackParentEdit), expectedTrack: structuredClone(request.expectedTrack), expectedParent: structuredClone(request.expectedParent) };
}

type VariantTrackSiblingEditRequest = Extract<HumanVariantRequest, { action: 'move-track-sibling' }>;
export interface VariantTrackSiblingEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; track: HumanVariantSendEndpoint; direction: HumanVariantTrackSiblingDirection; projectName: string; variantName: string;
}
export const variantTrackSiblingEditDraftContext = variantSendCreationDraftContext;
export function captureVariantTrackSiblingEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, direction: HumanVariantTrackSiblingDirection): VariantTrackSiblingEditDraftCapture {
  const context = variantTrackSiblingEditDraftContext(review, project, variant), track = context.tracks[trackId], proposed = HumanVariantTrackSiblingDirectionSchema.safeParse(direction);
  if (!track || !proposed.success || !review || !variant || !isHumanVariantTrackSiblingEditEligible(context, track, proposed.data)) throw new Error('Choose a complete original track and an available Earlier or Later position within its captured siblings.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-track-sibling', ...reviewObservation(review), expectedTrackSiblingEdit: context, expectedTrack: track, direction: proposed.data }) as VariantTrackSiblingEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), direction: request.direction, projectName: project.name, variantName: variant.name };
}
export function variantTrackSiblingEditRequest(captured: VariantTrackSiblingEditDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTrackSiblingEditRequest {
  const context = variantTrackSiblingEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), direction = HumanVariantTrackSiblingDirectionSchema.safeParse(captured.direction);
  if (!original.success || !track.success || !direction.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTrackSiblingEditEligible(context, track.data, direction.data)) throw new Error('Compare again and reload the complete original track and hierarchy/routing records before moving within its siblings.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-track-sibling', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTrackSiblingEdit: context, expectedTrack: track.data, direction: direction.data }) as VariantTrackSiblingEditRequest;
  return { ...request, ...detachedObservation(request), expectedTrackSiblingEdit: structuredClone(request.expectedTrackSiblingEdit), expectedTrack: structuredClone(request.expectedTrack) };
}

type VariantAudioCompPlaybackEditRequest = Extract<HumanVariantRequest, { action: 'edit-audio-comp-playback' }>;
export interface VariantAudioCompPlaybackEditDraftCapture {
  review: VariantReview; context: HumanVariantAudioCompPlaybackContext; track: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export function variantAudioCompPlaybackEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantAudioCompPlaybackContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing audio comp playback mode.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantAudioCompPlaybackContextSchema.safeParse(review.comparison.variantAudioCompPlaybackContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantAudioCompPlaybackEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantAudioCompPlaybackEditDraftCapture {
  const context = variantAudioCompPlaybackEditDraftContext(review, project, variant), track = context.tracks[trackId];
  if (!track || !review || !variant || !isHumanVariantAudioCompPlaybackEditEligible(context, track, track.compPlaybackEnabled !== true)) throw new Error('Choose a complete original audio track with an available changed playback mode.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-audio-comp-playback', ...reviewObservation(review), expectedAudioCompPlayback: context, expectedTrack: track, compPlaybackEnabled: track.compPlaybackEnabled !== true }) as VariantAudioCompPlaybackEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantAudioCompPlaybackContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), projectName: project.name, variantName: variant.name };
}
export function variantAudioCompPlaybackEditRequest(captured: VariantAudioCompPlaybackEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, enabled: boolean): VariantAudioCompPlaybackEditRequest {
  const context = variantAudioCompPlaybackEditDraftContext(captured.review, project, variant), original = HumanVariantAudioCompPlaybackContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), proposed = HumanVariantAudioCompPlaybackEnabledSchema.safeParse(enabled);
  if (!original.success || !track.success || !proposed.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAudioCompPlaybackEditEligible(context, track.data, proposed.data)) throw new Error('Compare again and reload the complete recorded audio track, clips, lanes and comp records before choosing a changed playback mode.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-audio-comp-playback', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAudioCompPlayback: context, expectedTrack: track.data, compPlaybackEnabled: proposed.data }) as VariantAudioCompPlaybackEditRequest;
  return { ...request, ...detachedObservation(request), expectedAudioCompPlayback: structuredClone(request.expectedAudioCompPlayback), expectedTrack: structuredClone(request.expectedTrack) };
}

type VariantTrackArmedEditRequest = Extract<HumanVariantRequest, { action: 'edit-track-armed' }>;
export interface VariantTrackArmedEditDraftCapture {
  review: VariantReview; context: HumanVariantSendCreationContext; track: HumanVariantSendEndpoint; projectName: string; variantName: string;
}
export const variantTrackArmedEditDraftContext = variantSendCreationDraftContext;
export function captureVariantTrackArmedEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string): VariantTrackArmedEditDraftCapture {
  const context = variantTrackArmedEditDraftContext(review, project, variant), track = context.tracks[trackId];
  if (!track || !review || !variant || !isHumanVariantTrackArmedEditEligible(context, track)) throw new Error('Choose one complete original recorded non-Master track.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-armed', ...reviewObservation(review), expectedTrackArmedEdit: context, expectedTrack: track, armed: track.armed }) as VariantTrackArmedEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSendCreationContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), projectName: project.name, variantName: variant.name };
}
export function variantTrackArmedEditRequest(captured: VariantTrackArmedEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, armed: boolean): VariantTrackArmedEditRequest {
  const context = variantTrackArmedEditDraftContext(captured.review, project, variant), original = HumanVariantSendCreationContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), proposed = HumanVariantTrackArmedSchema.safeParse(armed);
  if (!original.success || !track.success || !proposed.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTrackArmedEditEligible(context, track.data)) throw new Error('Compare again and reload the original track and complete routing/hierarchy originals before changing its saved arm state.');
  if (proposed.data === track.data.armed) throw new Error('Change the recorded track arm state before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-track-armed', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTrackArmedEdit: context, expectedTrack: track.data, armed: proposed.data }) as VariantTrackArmedEditRequest;
  return { ...request, ...detachedObservation(request), expectedTrackArmedEdit: structuredClone(request.expectedTrackArmedEdit), expectedTrack: structuredClone(request.expectedTrack) };
}

type VariantTakeLaneSelectionRequest = Extract<HumanVariantRequest, { action: 'select-take-lane' }>;
export interface VariantTakeLaneSelectionDraftCapture {
  review: VariantReview; context: HumanVariantTakeLaneSelectionContext; track: HumanVariantSendEndpoint; lane: HumanVariantTakeLaneSelectionOriginal | null; projectName: string; variantName: string;
}
export function variantTakeLaneSelectionDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantTakeLaneSelectionContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing its active take lane.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantTakeLaneSelectionContextSchema.safeParse(review.comparison.variantTakeLaneSelectionContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantTakeLaneSelectionDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, laneId: string | null): VariantTakeLaneSelectionDraftCapture {
  if (typeof trackId !== 'string' || (laneId !== null && typeof laneId !== 'string')) throw new Error('Choose an explicit recorded track ID and lane ID or explicit None.');
  const context = variantTakeLaneSelectionDraftContext(review, project, variant), track = context.tracks[trackId], lane = laneId === null ? null : context.takeLanes[laneId];
  if (!track || lane === undefined || !review || !variant || !isHumanVariantTakeLaneSelectionEligible(context, track, lane)) throw new Error('Choose a complete original audio or instrument track and a changed full recorded lane or explicit None.');
  const request = HumanVariantRequestSchema.parse({ action: 'select-take-lane', ...reviewObservation(review), expectedTakeLaneSelection: context, expectedTrack: track, expectedTakeLane: lane }) as VariantTakeLaneSelectionRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantTakeLaneSelectionContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), lane: structuredClone(lane), projectName: project.name, variantName: variant.name };
}
export function variantTakeLaneSelectionRequest(captured: VariantTakeLaneSelectionDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantTakeLaneSelectionRequest {
  const context = variantTakeLaneSelectionDraftContext(captured.review, project, variant), original = HumanVariantTakeLaneSelectionContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), lane = HumanVariantTakeLaneSelectionOriginalSchema.nullable().safeParse(captured.lane);
  if (!original.success || !track.success || !lane.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantTakeLaneSelectionEligible(context, track.data, lane.data)) throw new Error('Compare again and reload the full recorded track and take originals before choosing its active lane.');
  const request = HumanVariantRequestSchema.parse({ action: 'select-take-lane', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedTakeLaneSelection: context, expectedTrack: track.data, expectedTakeLane: lane.data }) as VariantTakeLaneSelectionRequest;
  return { ...request, ...detachedObservation(request), expectedTakeLaneSelection: structuredClone(request.expectedTakeLaneSelection), expectedTrack: structuredClone(request.expectedTrack), expectedTakeLane: structuredClone(request.expectedTakeLane) };
}

type VariantClipTakeLaneAssignmentRequest = Extract<HumanVariantRequest, { action: 'assign-clip-take-lane' }>;
export interface VariantClipTakeLaneAssignmentDraftCapture {
  review: VariantReview; context: HumanVariantClipTakeLaneAssignmentContext; track: HumanVariantSendEndpoint; clip: HumanVariantClipTakeLaneAssignmentOriginal; lane: HumanVariantClipTakeLaneAssignmentLane | null; projectName: string; variantName: string;
}
export function variantClipTakeLaneAssignmentDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantClipTakeLaneAssignmentContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing its clip take assignment.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantClipTakeLaneAssignmentContextSchema.safeParse(review.comparison.variantClipTakeLaneAssignmentContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantClipTakeLaneAssignmentDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, laneId: string | null): VariantClipTakeLaneAssignmentDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string' || (laneId !== null && typeof laneId !== 'string')) throw new Error('Choose explicit recorded track and clip IDs and a lane ID or explicit unlaned.');
  const context = variantClipTakeLaneAssignmentDraftContext(review, project, variant), track = context.tracks[trackId], clip = context.clips[clipId], lane = laneId === null ? null : context.takeLanes[laneId];
  if (!track || !clip || lane === undefined || !review || !variant || !isHumanVariantClipTakeLaneAssignmentEligible(context, track, clip, lane)) throw new Error('Choose a complete original audio or instrument track, compatible full clip and changed full recorded lane or explicit unlaned.');
  const request = HumanVariantRequestSchema.parse({ action: 'assign-clip-take-lane', ...reviewObservation(review), expectedClipTakeLaneAssignment: context, expectedTrack: track, expectedClip: clip, expectedTakeLane: lane }) as VariantClipTakeLaneAssignmentRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantClipTakeLaneAssignmentContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), clip: structuredClone(clip), lane: structuredClone(lane), projectName: project.name, variantName: variant.name };
}
export function variantClipTakeLaneAssignmentRequest(captured: VariantClipTakeLaneAssignmentDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantClipTakeLaneAssignmentRequest {
  const context = variantClipTakeLaneAssignmentDraftContext(captured.review, project, variant), original = HumanVariantClipTakeLaneAssignmentContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantClipTakeLaneAssignmentOriginalSchema.safeParse(captured.clip), lane = HumanVariantClipTakeLaneAssignmentLaneSchema.nullable().safeParse(captured.lane);
  if (!original.success || !track.success || !clip.success || !lane.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantClipTakeLaneAssignmentEligible(context, track.data, clip.data, lane.data)) throw new Error('Compare again and reload the full recorded track, clip and lane originals before assigning a clip take.');
  const request = HumanVariantRequestSchema.parse({ action: 'assign-clip-take-lane', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedClipTakeLaneAssignment: context, expectedTrack: track.data, expectedClip: clip.data, expectedTakeLane: lane.data }) as VariantClipTakeLaneAssignmentRequest;
  return { ...request, ...detachedObservation(request), expectedClipTakeLaneAssignment: structuredClone(request.expectedClipTakeLaneAssignment), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip), expectedTakeLane: structuredClone(request.expectedTakeLane) };
}















type VariantAutomationPointLaneCopyRequest = Extract<HumanVariantRequest, { action: 'copy-automation-points-to-lane' }>;
export interface VariantAutomationPointLaneCopyDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointLaneCopyContext; sourceLane: HumanVariantAutomationLaneOriginal; destinationLane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; projectName: string; variantName: string;
}
export function variantAutomationPointLaneCopyDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointLaneCopyContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant before choosing recorded source and destination automation lanes.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind complete automation transfer originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointLaneCopyContextSchema.safeParse(review.comparison.variantAutomationPointLaneCopyContext);
  if (!parsed.success) throw new Error('Compare again to capture complete lanes, owners, devices and Main transfer capabilities.');
  if (!includeSamplerZones || review.comparison.variantSamplerZoneAutomationPointEditContext === undefined) return structuredClone(parsed.data);
  const full = HumanVariantAutomationPointEditContextSchema.safeParse(review.comparison.variantSamplerZoneAutomationPointEditContext);
  if (!full.success || full.data.samplerZoneDevices === undefined) throw new Error('Compare again to capture complete Sampler originals for lane transfer.');
  const legacyAutomation = { ...full.data }; delete legacyAutomation.samplerZoneDevices;
  if (JSON.stringify(legacyAutomation) !== JSON.stringify(parsed.data.automation)) throw new Error('Compare again to capture matching full originals and lane transfer capabilities.');
  return { ...structuredClone(parsed.data), automation: structuredClone(full.data) };
}
export function captureVariantAutomationPointLaneCopyDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, sourceLaneId: string, destinationLaneId: string, pointIds: string[], includeSamplerZones = false): VariantAutomationPointLaneCopyDraftCapture {
  if (typeof sourceLaneId !== 'string' || typeof destinationLaneId !== 'string') throw new Error('Choose two explicit distinct recorded automation lane IDs.');
  const context = variantAutomationPointLaneCopyDraftContext(review, project, variant, includeSamplerZones), sourceLane = context.automation.lanes.find(row => row.id === sourceLaneId), destinationLane = context.automation.lanes.find(row => row.id === destinationLaneId), selection = HumanVariantAutomationPointLaneCopyPointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !sourceLane || !destinationLane || !selection.success || !isHumanVariantAutomationPointLaneCopyEligible(context, sourceLane, destinationLane, selection.data, includeSamplerZones)) throw new Error('Choose distinct complete supported lanes and explicit normalized sources whose native values fit the destination, with a safe full target budget.');
  const request = HumanVariantRequestSchema.parse({ action: 'copy-automation-points-to-lane', ...reviewObservation(review), expectedAutomationPointLaneCopy: context, expectedSourceLane: sourceLane, expectedDestinationLane: destinationLane, pointIds: selection.data, destinationTick: 0 }) as VariantAutomationPointLaneCopyRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.automation.samplerZoneDevices !== undefined ? { variantAutomationPointLaneCopyContext: structuredClone(review.comparison.variantAutomationPointLaneCopyContext), variantSamplerZoneAutomationPointEditContext: structuredClone(context.automation) } : { variantAutomationPointLaneCopyContext: structuredClone(context) }) } },
    context: structuredClone(context), sourceLane: structuredClone(sourceLane), destinationLane: structuredClone(destinationLane), pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(sourceLane.points.find(point => point.id === id)!)), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointLaneCopyRequest(captured: VariantAutomationPointLaneCopyDraftCapture, project: AIMuseProject, variant: Variant | undefined, destinationTick: number): VariantAutomationPointLaneCopyRequest {
  const context = variantAutomationPointLaneCopyDraftContext(captured.review, project, variant, captured.context.automation.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointLaneCopyContextSchema.safeParse(captured.context), source = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.sourceLane), destination = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.destinationLane), selection = HumanVariantAutomationPointLaneCopyPointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !source.success || !destination.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointLaneCopyEligible(context, source.data, destination.data, selection.data, captured.context.automation.samplerZoneDevices !== undefined) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(source.data.points.find(point => point.id === id)))) throw new Error('Compare again and reload the same complete source/target lanes and recorded source points before copying.');
  humanVariantAutomationPointLaneCopyPreview(context, source.data, destination.data, selection.data, destinationTick, captured.context.automation.samplerZoneDevices !== undefined);
  const request = HumanVariantRequestSchema.parse({ action: 'copy-automation-points-to-lane', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointLaneCopy: context, expectedSourceLane: source.data, expectedDestinationLane: destination.data, pointIds: selection.data, destinationTick }) as VariantAutomationPointLaneCopyRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointLaneCopy: structuredClone(request.expectedAutomationPointLaneCopy), expectedSourceLane: structuredClone(request.expectedSourceLane), expectedDestinationLane: structuredClone(request.expectedDestinationLane), pointIds: [...request.pointIds] };
}

type VariantAutomationPointGroupScaleRequest = Extract<HumanVariantRequest, { action: 'scale-automation-points' }>;
export interface VariantAutomationPointGroupScaleDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointGroupScaleContext; lane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; range: ReturnType<typeof humanVariantAutomationPointGroupScaleRange>; projectName: string; variantName: string;
}
export function variantAutomationPointGroupScaleDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointGroupScaleContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing automation points to scale.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind these automation originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointGroupScaleContextSchema.safeParse(includeSamplerZones && review.comparison.variantSamplerZoneAutomationPointEditContext !== undefined ? review.comparison.variantSamplerZoneAutomationPointEditContext : review.comparison.variantAutomationPointGroupScaleContext);
  if (!parsed.success) throw new Error('Compare again to capture every automation lane, owner, target and original point.');
  return structuredClone(parsed.data);
}
export function captureVariantAutomationPointGroupScaleDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointIds: string[], includeSamplerZones = false): VariantAutomationPointGroupScaleDraftCapture {
  if (typeof laneId !== 'string') throw new Error('Choose one explicit recorded automation lane ID.');
  const context = variantAutomationPointGroupScaleDraftContext(review, project, variant, includeSamplerZones), lane = context.lanes.find(row => row.id === laneId), selection = HumanVariantAutomationPointGroupScalePointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !lane || !selection.success || !isHumanVariantAutomationPointGroupScaleEligible(context, lane, selection.data, includeSamplerZones)) throw new Error('Choose one complete compatible automation lane and one to 512 unique recorded points with normalized source values and a valid declared target range.');
  const range = humanVariantAutomationPointGroupScaleRange(context, lane, includeSamplerZones);
  const request = HumanVariantRequestSchema.parse({ action: 'scale-automation-points', ...reviewObservation(review), expectedAutomationPointGroupScale: context, expectedLane: lane, pointIds: selection.data, settings: { startTick: 0, timeScale: 1, valueScale: 1, valueCenter: range.min } }) as VariantAutomationPointGroupScaleRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.samplerZoneDevices !== undefined ? { variantSamplerZoneAutomationPointEditContext: structuredClone(context) } : { variantAutomationPointGroupScaleContext: structuredClone(context) }) } },
    context: structuredClone(context), lane: structuredClone(lane), range: { ...range }, pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(lane.points.find(point => point.id === id)!)), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointGroupScaleRequest(captured: VariantAutomationPointGroupScaleDraftCapture, project: AIMuseProject, variant: Variant | undefined, settings: HumanVariantAutomationPointGroupScaleSettings): VariantAutomationPointGroupScaleRequest {
  const context = variantAutomationPointGroupScaleDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointGroupScaleContextSchema.safeParse(captured.context), lane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), selection = HumanVariantAutomationPointGroupScalePointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !lane.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointGroupScaleEligible(context, lane.data, selection.data, captured.context.samplerZoneDevices !== undefined) || JSON.stringify(captured.range) !== JSON.stringify(humanVariantAutomationPointGroupScaleRange(context, lane.data, captured.context.samplerZoneDevices !== undefined)) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(lane.data.points.find(point => point.id === id)))) throw new Error('Compare again and reload the same complete lane and recorded points before scaling.');
  const preview = humanVariantAutomationPointGroupScalePreview(context, lane.data, selection.data, settings, captured.context.samplerZoneDevices !== undefined);
  if (!preview.changedPointCount) throw new Error('Choose an effectful explicit scaling before saving.');
  const request = HumanVariantRequestSchema.parse({ action: 'scale-automation-points', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointGroupScale: context, expectedLane: lane.data, pointIds: selection.data, settings }) as VariantAutomationPointGroupScaleRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointGroupScale: structuredClone(request.expectedAutomationPointGroupScale), expectedLane: structuredClone(request.expectedLane), pointIds: [...request.pointIds], settings: { ...request.settings } };
}

type VariantAutomationPointGroupDuplicationRequest = Extract<HumanVariantRequest, { action: 'duplicate-automation-points' }>;
export interface VariantAutomationPointGroupDuplicationDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointGroupDuplicationContext; lane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; projectName: string; variantName: string;
}
export function variantAutomationPointGroupDuplicationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointGroupDuplicationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing automation points to duplicate.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind these automation originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointGroupDuplicationContextSchema.safeParse(includeSamplerZones && review.comparison.variantSamplerZoneAutomationPointEditContext !== undefined ? review.comparison.variantSamplerZoneAutomationPointEditContext : review.comparison.variantAutomationPointGroupDuplicationContext);
  if (!parsed.success) throw new Error('Compare again to capture every automation lane, owner, target and original point.');
  return structuredClone(parsed.data);
}
export function captureVariantAutomationPointGroupDuplicationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointIds: string[], includeSamplerZones = false): VariantAutomationPointGroupDuplicationDraftCapture {
  if (typeof laneId !== 'string') throw new Error('Choose one explicit recorded automation lane ID.');
  const context = variantAutomationPointGroupDuplicationDraftContext(review, project, variant, includeSamplerZones), lane = context.lanes.find(row => row.id === laneId), selection = HumanVariantAutomationPointGroupDuplicationPointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !lane || !selection.success || !isHumanVariantAutomationPointGroupDuplicationEligible(context, lane, selection.data, includeSamplerZones)) throw new Error('Choose one complete compatible automation lane and one to 512 unique recorded points with normalized source values and a valid declared target range.');
  const request = HumanVariantRequestSchema.parse({ action: 'duplicate-automation-points', ...reviewObservation(review), expectedAutomationPointGroupDuplication: context, expectedLane: lane, pointIds: selection.data, destinationTick: 0 }) as VariantAutomationPointGroupDuplicationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.samplerZoneDevices !== undefined ? { variantSamplerZoneAutomationPointEditContext: structuredClone(context) } : { variantAutomationPointGroupDuplicationContext: structuredClone(context) }) } },
    context: structuredClone(context), lane: structuredClone(lane), pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(lane.points.find(point => point.id === id)!)), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointGroupDuplicationRequest(captured: VariantAutomationPointGroupDuplicationDraftCapture, project: AIMuseProject, variant: Variant | undefined, destinationTick: number): VariantAutomationPointGroupDuplicationRequest {
  const context = variantAutomationPointGroupDuplicationDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointGroupDuplicationContextSchema.safeParse(captured.context), lane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), selection = HumanVariantAutomationPointGroupDuplicationPointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !lane.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointGroupDuplicationEligible(context, lane.data, selection.data, captured.context.samplerZoneDevices !== undefined) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(lane.data.points.find(point => point.id === id)))) throw new Error('Compare again and reload the same complete lane and recorded points before duplication.');
  humanVariantAutomationPointGroupDuplicationPreview(context, lane.data, selection.data, destinationTick, captured.context.samplerZoneDevices !== undefined);
  const request = HumanVariantRequestSchema.parse({ action: 'duplicate-automation-points', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointGroupDuplication: context, expectedLane: lane.data, pointIds: selection.data, destinationTick }) as VariantAutomationPointGroupDuplicationRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointGroupDuplication: structuredClone(request.expectedAutomationPointGroupDuplication), expectedLane: structuredClone(request.expectedLane), pointIds: [...request.pointIds] };
}

type VariantAutomationPointGroupPropertyRequest = Extract<HumanVariantRequest, { action: 'edit-automation-point-group' }>;
export interface VariantAutomationPointGroupPropertyDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointGroupPropertyContext; lane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; primaryPointId: string; primaryPoint: HumanVariantAutomationPointOriginal; projectName: string; variantName: string;
}
export function variantAutomationPointGroupPropertyDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointGroupPropertyContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing an automation point group property.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind these automation originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointGroupPropertyContextSchema.safeParse(includeSamplerZones && review.comparison.variantSamplerZoneAutomationPointEditContext !== undefined ? review.comparison.variantSamplerZoneAutomationPointEditContext : review.comparison.variantAutomationPointGroupPropertyContext);
  if (!parsed.success) throw new Error('Compare again to capture every automation lane, owner, target and original point.');
  return structuredClone(parsed.data);
}
export function captureVariantAutomationPointGroupPropertyDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointIds: string[], primaryPointId: string, includeSamplerZones = false): VariantAutomationPointGroupPropertyDraftCapture {
  if (typeof laneId !== 'string') throw new Error('Choose one explicit recorded automation lane ID.');
  const context = variantAutomationPointGroupPropertyDraftContext(review, project, variant, includeSamplerZones), lane = context.lanes.find(row => row.id === laneId), selection = HumanVariantAutomationPointGroupPropertyPointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !lane || !selection.success || !isHumanVariantAutomationPointGroupPropertyEligible(context, lane, selection.data, primaryPointId, includeSamplerZones)) throw new Error('Choose complete normalized recorded points and an explicit selected primary point.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-automation-point-group', ...reviewObservation(review), expectedAutomationPointGroupProperty: context, expectedLane: lane, pointIds: selection.data, primaryPointId, change: { kind: 'curve', value: 'hold' } }) as VariantAutomationPointGroupPropertyRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.samplerZoneDevices !== undefined ? { variantSamplerZoneAutomationPointEditContext: structuredClone(context) } : { variantAutomationPointGroupPropertyContext: structuredClone(context) }) } },
    context: structuredClone(context), lane: structuredClone(lane), pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(lane.points.find(point => point.id === id)!)),
    primaryPointId: request.primaryPointId, primaryPoint: structuredClone(lane.points.find(point => point.id === request.primaryPointId)!), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointGroupPropertyRequest(captured: VariantAutomationPointGroupPropertyDraftCapture, project: AIMuseProject, variant: Variant | undefined, change: HumanVariantAutomationPointGroupPropertyChange): VariantAutomationPointGroupPropertyRequest {
  const context = variantAutomationPointGroupPropertyDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointGroupPropertyContextSchema.safeParse(captured.context), lane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), selection = HumanVariantAutomationPointGroupPropertyPointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !lane.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointGroupPropertyEligible(context, lane.data, selection.data, captured.primaryPointId, captured.context.samplerZoneDevices !== undefined) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(lane.data.points.find(point => point.id === id)))
    || JSON.stringify(captured.primaryPoint) !== JSON.stringify(lane.data.points.find(point => point.id === captured.primaryPointId))) throw new Error('Compare again and reload the same full lane, points and explicit primary.');
  const preview = humanVariantAutomationPointGroupPropertyPreview(context, lane.data, selection.data, captured.primaryPointId, change, captured.context.samplerZoneDevices !== undefined);
  if (!preview.changedPointCount) throw new Error('Choose an effectful explicit curve or tension before editing the recorded point group.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-automation-point-group', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointGroupProperty: context, expectedLane: lane.data, pointIds: selection.data, primaryPointId: captured.primaryPointId, change }) as VariantAutomationPointGroupPropertyRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointGroupProperty: structuredClone(request.expectedAutomationPointGroupProperty), expectedLane: structuredClone(request.expectedLane), pointIds: [...request.pointIds], change: { ...request.change } };
}

type VariantAutomationPointGroupMoveRequest = Extract<HumanVariantRequest, { action: 'move-automation-points' }>;
export interface VariantAutomationPointGroupMoveDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointGroupMoveContext; lane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; projectName: string; variantName: string;
}
export function variantAutomationPointGroupMoveDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointGroupMoveContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing automation points to move.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind these automation originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointGroupMoveContextSchema.safeParse(includeSamplerZones && review.comparison.variantSamplerZoneAutomationPointEditContext !== undefined ? review.comparison.variantSamplerZoneAutomationPointEditContext : review.comparison.variantAutomationPointGroupMoveContext);
  if (!parsed.success) throw new Error('Compare again to capture every automation lane, owner, target and original point.');
  return structuredClone(parsed.data);
}
export function captureVariantAutomationPointGroupMoveDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointIds: string[], includeSamplerZones = false): VariantAutomationPointGroupMoveDraftCapture {
  if (typeof laneId !== 'string') throw new Error('Choose one explicit recorded automation lane ID.');
  const context = variantAutomationPointGroupMoveDraftContext(review, project, variant, includeSamplerZones), lane = context.lanes.find(row => row.id === laneId), selection = HumanVariantAutomationPointGroupMovePointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !lane || !selection.success || !isHumanVariantAutomationPointGroupMoveEligible(context, lane, selection.data, includeSamplerZones)) throw new Error('Choose one complete compatible automation lane and one to 512 unique recorded points with normalized source values and a valid declared target range.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-automation-points', ...reviewObservation(review), expectedAutomationPointGroupMove: context, expectedLane: lane, pointIds: selection.data, deltaTicks: 0, deltaValue: 0 }) as VariantAutomationPointGroupMoveRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.samplerZoneDevices !== undefined ? { variantSamplerZoneAutomationPointEditContext: structuredClone(context) } : { variantAutomationPointGroupMoveContext: structuredClone(context) }) } },
    context: structuredClone(context), lane: structuredClone(lane), pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(lane.points.find(point => point.id === id)!)), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointGroupMoveRequest(captured: VariantAutomationPointGroupMoveDraftCapture, project: AIMuseProject, variant: Variant | undefined, deltaTicks: number, deltaValue: number): VariantAutomationPointGroupMoveRequest {
  const context = variantAutomationPointGroupMoveDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointGroupMoveContextSchema.safeParse(captured.context), lane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), selection = HumanVariantAutomationPointGroupMovePointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !lane.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointGroupMoveEligible(context, lane.data, selection.data, captured.context.samplerZoneDevices !== undefined) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(lane.data.points.find(point => point.id === id)))) throw new Error('Compare again and reload the same complete lane and recorded points before movement.');
  const preview = humanVariantAutomationPointGroupMovePreview(context, lane.data, selection.data, deltaTicks, deltaValue, captured.context.samplerZoneDevices !== undefined);
  if (!preview.changedPointCount) throw new Error('Choose an effectful explicit time or value shift before moving recorded points.');
  const request = HumanVariantRequestSchema.parse({ action: 'move-automation-points', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointGroupMove: context, expectedLane: lane.data, pointIds: selection.data, deltaTicks, deltaValue }) as VariantAutomationPointGroupMoveRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointGroupMove: structuredClone(request.expectedAutomationPointGroupMove), expectedLane: structuredClone(request.expectedLane), pointIds: [...request.pointIds] };
}

type VariantAutomationPointGroupRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-points' }>;
export interface VariantAutomationPointGroupRemovalDraftCapture {
  review: VariantReview; context: HumanVariantAutomationPointGroupRemovalContext; lane: HumanVariantAutomationLaneOriginal;
  pointIds: string[]; points: HumanVariantAutomationPointOriginal[]; projectName: string; variantName: string;
}
export function variantAutomationPointGroupRemovalDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, includeSamplerZones = false): HumanVariantAutomationPointGroupRemovalContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing automation points to remove.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  const capture = VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  if (capture.projectId !== project.id || capture.variantId !== variant.id || capture.projectRevision !== review.expectedProject.revision || capture.variantRevision !== review.expectedVariant.revision) throw new Error('Compare again to bind these automation originals to the same project and variant.');
  const parsed = HumanVariantAutomationPointGroupRemovalContextSchema.safeParse(includeSamplerZones && review.comparison.variantSamplerZoneAutomationPointEditContext !== undefined ? review.comparison.variantSamplerZoneAutomationPointEditContext : review.comparison.variantAutomationPointGroupRemovalContext);
  if (!parsed.success) throw new Error('Compare again to capture every automation lane, owner, target and original point.');
  return structuredClone(parsed.data);
}
export function captureVariantAutomationPointGroupRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, laneId: string, pointIds: string[], includeSamplerZones = false): VariantAutomationPointGroupRemovalDraftCapture {
  if (typeof laneId !== 'string') throw new Error('Choose one explicit recorded automation lane ID.');
  const context = variantAutomationPointGroupRemovalDraftContext(review, project, variant, includeSamplerZones), lane = context.lanes.find(row => row.id === laneId), selection = HumanVariantAutomationPointGroupRemovalPointIdsSchema.safeParse(pointIds);
  if (!review || !variant || !lane || !selection.success || !isHumanVariantAutomationPointGroupRemovalEligible(context, lane, selection.data, includeSamplerZones)) throw new Error('Choose one complete compatible automation lane and one to512 unique recorded points with a safe full lane revision budget.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-automation-points', ...reviewObservation(review), expectedAutomationPointGroupRemoval: context, expectedLane: lane, pointIds: selection.data }) as VariantAutomationPointGroupRemovalRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, ...(context.samplerZoneDevices !== undefined ? { variantSamplerZoneAutomationPointEditContext: structuredClone(context) } : { variantAutomationPointGroupRemovalContext: structuredClone(context) }) } },
    context: structuredClone(context), lane: structuredClone(lane), pointIds: [...request.pointIds], points: request.pointIds.map(id => structuredClone(lane.points.find(point => point.id === id)!)), projectName: project.name, variantName: variant.name };
}
export function variantAutomationPointGroupRemovalRequest(captured: VariantAutomationPointGroupRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantAutomationPointGroupRemovalRequest {
  const context = variantAutomationPointGroupRemovalDraftContext(captured.review, project, variant, captured.context.samplerZoneDevices !== undefined), original = HumanVariantAutomationPointGroupRemovalContextSchema.safeParse(captured.context), lane = HumanVariantAutomationLaneOriginalSchema.safeParse(captured.lane), selection = HumanVariantAutomationPointGroupRemovalPointIdsSchema.safeParse(captured.pointIds);
  if (!variant || !original.success || !lane.success || !selection.success || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAutomationPointGroupRemovalEligible(context, lane.data, selection.data, captured.context.samplerZoneDevices !== undefined) || !Array.isArray(captured.points) || captured.points.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.points[index]) !== JSON.stringify(lane.data.points.find(point => point.id === id)))) throw new Error('Compare again and reload the same complete lane and recorded points before removal.');
  humanVariantAutomationPointGroupRemovalPreview(lane.data, selection.data);
  const request = HumanVariantRequestSchema.parse({ action: 'delete-automation-points', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAutomationPointGroupRemoval: context, expectedLane: lane.data, pointIds: selection.data }) as VariantAutomationPointGroupRemovalRequest;
  return { ...request, ...detachedObservation(request), expectedAutomationPointGroupRemoval: structuredClone(request.expectedAutomationPointGroupRemoval), expectedLane: structuredClone(request.expectedLane), pointIds: [...request.pointIds] };
}




type VariantMidiNoteGroupPropertyRequest = Extract<HumanVariantRequest, { action: 'edit-midi-note-group-property' }>;
export interface VariantMidiNoteGroupPropertyDraftCapture {
  review: VariantReview; context: HumanVariantMidiNoteGroupPropertyContext; track: HumanVariantSendEndpoint; clip: HumanVariantMidiNoteGroupPropertyOriginal;
  primaryNoteId: string; primaryNote: HumanVariantMidiNoteGroupPropertyOriginal['notes'][string]; noteIds: string[]; notes: HumanVariantMidiNoteGroupPropertyOriginal['notes'][string][]; projectName: string; variantName: string;
}
export function variantMidiNoteGroupPropertyDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNoteGroupPropertyContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing MIDI notes for a group property edit.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantMidiNoteGroupPropertyContextSchema.safeParse(review.comparison.variantMidiNoteGroupPropertyContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantMidiNoteGroupPropertyDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, noteIds: string[], primaryNoteId: string): VariantMidiNoteGroupPropertyDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string' || typeof primaryNoteId !== 'string') throw new Error('Choose explicit recorded track and MIDI clip IDs.');
  const context = variantMidiNoteGroupPropertyDraftContext(review, project, variant), track = context.tracks[trackId], original = HumanVariantMidiNoteGroupPropertyOriginalSchema.safeParse(context.clips[clipId]), selection = HumanVariantMidiNoteGroupPropertyNoteIdsSchema.safeParse(noteIds);
  if (!track || !original.success || !selection.success || !review || !variant || !selection.data.includes(primaryNoteId) || !isHumanVariantMidiNoteGroupPropertyEligible(context, track, original.data, selection.data)) throw new Error('Choose one compatible full MIDI clip and one to512 unique recorded notes with safe originals and clip revision steps.');
  // Current primary pitch validates capture shape only; no authored change is stored.
  const request = HumanVariantRequestSchema.parse({ action: 'edit-midi-note-group-property', ...reviewObservation(review),
    expectedMidiNoteGroupProperty: context, expectedTrack: track, expectedClip: original.data, noteIds: selection.data, primaryNoteId, change: { property: 'pitch', value: original.data.notes[primaryNoteId].pitch } }) as VariantMidiNoteGroupPropertyRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantMidiNoteGroupPropertyContext: structuredClone(context) } },
    context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), primaryNoteId: request.primaryNoteId, primaryNote: structuredClone(original.data.notes[request.primaryNoteId]), noteIds: [...request.noteIds], notes: request.noteIds.map(id => structuredClone(original.data.notes[id])), projectName: project.name, variantName: variant.name };
}
export function variantMidiNoteGroupPropertyRequest(captured: VariantMidiNoteGroupPropertyDraftCapture, project: AIMuseProject, variant: Variant | undefined, change: HumanVariantMidiNoteGroupPropertyChange): VariantMidiNoteGroupPropertyRequest {
  const context = variantMidiNoteGroupPropertyDraftContext(captured.review, project, variant), original = HumanVariantMidiNoteGroupPropertyContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantMidiNoteGroupPropertyOriginalSchema.safeParse(captured.clip), selection = HumanVariantMidiNoteGroupPropertyNoteIdsSchema.safeParse(captured.noteIds), primary = HumanVariantMidiNoteGroupPropertyPrimaryIdSchema.safeParse(captured.primaryNoteId), authored = HumanVariantMidiNoteGroupPropertyChangeSchema.parse(change);
  if (!original.success || !track.success || !clip.success || !selection.success || !primary.success || !variant || !selection.data.includes(primary.data) || JSON.stringify(captured.primaryNote) !== JSON.stringify(clip.data.notes[primary.data]) || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantMidiNoteGroupPropertyEligible(context, track.data, clip.data, selection.data) || !Array.isArray(captured.notes) || captured.notes.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.notes[index]) !== JSON.stringify(clip.data.notes[id]))) throw new Error('Compare again and reload complete MIDI clip, track and selected note originals before a group property edit.');
  if (!humanVariantMidiNoteGroupPropertyPreview(clip.data, selection.data, primary.data, authored).changedCount) throw new Error('Choose a property value that changes at least one selected note before saving.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-midi-note-group-property', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedMidiNoteGroupProperty: context, expectedTrack: track.data, expectedClip: clip.data, noteIds: selection.data, primaryNoteId: primary.data, change: authored }) as VariantMidiNoteGroupPropertyRequest;
  return { ...request, ...detachedObservation(request),
    expectedMidiNoteGroupProperty: structuredClone(request.expectedMidiNoteGroupProperty), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip), noteIds: [...request.noteIds], change: { ...request.change } };
}




type VariantMidiGrooveRequest = Extract<HumanVariantRequest, { action: 'groove-midi-notes' }>;
export interface VariantMidiGrooveDraftCapture {
  review: VariantReview; context: HumanVariantMidiGrooveContext; track: HumanVariantSendEndpoint; clip: HumanVariantMidiGrooveOriginal;
  selection: HumanVariantMidiGrooveScope; sourceNoteIds: string[]; notes: HumanVariantMidiGrooveOriginal['notes'][string][]; projectName: string; variantName: string;
}
export function variantMidiGrooveDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiGrooveContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing Groove source.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantMidiGrooveContextSchema.safeParse(review.comparison.variantMidiGrooveContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete Groove track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantMidiGrooveDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, scope: HumanVariantMidiGrooveScope): VariantMidiGrooveDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error('Choose explicit recorded track and MIDI clip IDs.');
  const context = variantMidiGrooveDraftContext(review, project, variant), track = context.tracks[trackId], original = HumanVariantMidiGrooveOriginalSchema.safeParse(context.clips[clipId]), selection = HumanVariantMidiGrooveScopeSchema.safeParse(scope);
  if (!track || !original.success || !selection.success || !review || !variant || !isHumanVariantMidiGrooveEligible(context, track, original.data, selection.data)) throw new Error('Choose a compatible complete MIDI clip and an explicit available selected/all scope.');
  const sourceNoteIds = selection.data.scope === 'selected' ? [...selection.data.noteIds] : [...original.data.noteOrder];
  // Keep the live review's observed-project identity while detaching every captured observation.
  const capturedReview = { ...structuredClone(review), observedProject: project };
  capturedReview.comparison.variantMidiGrooveContext = structuredClone(context);
  return { review: capturedReview, context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), selection: structuredClone(selection.data),
    sourceNoteIds, notes: sourceNoteIds.map(id => structuredClone(original.data.notes[id])), projectName: project.name, variantName: variant.name };
}
export function variantMidiGrooveRequest(captured: VariantMidiGrooveDraftCapture, project: AIMuseProject, variant: Variant | undefined, settings: HumanVariantMidiGrooveSettings): VariantMidiGrooveRequest {
  const context = variantMidiGrooveDraftContext(captured.review, project, variant), original = HumanVariantMidiGrooveContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantMidiGrooveOriginalSchema.safeParse(captured.clip), scope = HumanVariantMidiGrooveScopeSchema.safeParse(captured.selection), parsed = HumanVariantMidiGrooveSettingsSchema.parse(settings);
  if (!original.success || !track.success || !clip.success || !scope.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantMidiGrooveEligible(context, track.data, clip.data, scope.data)) throw new Error('Compare again and reload complete Groove source originals.');
  const sourceNoteIds = scope.data.scope === 'selected' ? scope.data.noteIds : clip.data.noteOrder;
  if (JSON.stringify(captured.sourceNoteIds) !== JSON.stringify(sourceNoteIds) || !Array.isArray(captured.notes) || captured.notes.length !== sourceNoteIds.length
    || sourceNoteIds.some((id, index) => JSON.stringify(captured.notes[index]) !== JSON.stringify(clip.data.notes[id]))) throw new Error('Reload the complete captured Groove note originals.');
  if (!humanVariantMidiGroovePreview(clip.data, { ...scope.data, ...parsed }).changedCount) throw new Error('Choose Groove settings that change note starts before saving.');
  if ([project.revision, variant.revision, context.revision].some(revision => !Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(revision + 1))) throw new Error('The complete Groove branch, Main project or variant revision budget is unavailable.');
  return structuredClone(HumanVariantRequestSchema.parse({ action: 'groove-midi-notes', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedMidiGroove: context, expectedTrack: track.data, expectedClip: clip.data, ...scope.data, ...parsed }) as VariantMidiGrooveRequest);
}


type VariantMidiNotePhraseDuplicationRequest = Extract<HumanVariantRequest, { action: 'duplicate-midi-note-phrase' }>;
export interface VariantMidiNotePhraseDuplicationDraftCapture {
  review: VariantReview; context: HumanVariantMidiNotePhraseDuplicationContext; track: HumanVariantSendEndpoint; clip: HumanVariantMidiNotePhraseDuplicationOriginal;
  noteIds: string[]; notes: HumanVariantMidiNotePhraseDuplicationOriginal['notes'][string][]; projectName: string; variantName: string;
}
export function variantMidiNotePhraseDuplicationDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiNotePhraseDuplicationContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing a MIDI note phrase.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantMidiNotePhraseDuplicationContextSchema.safeParse(review.comparison.variantMidiNotePhraseDuplicationContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantMidiNotePhraseDuplicationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string, noteIds: string[]): VariantMidiNotePhraseDuplicationDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error('Choose explicit recorded track and MIDI clip IDs.');
  const context = variantMidiNotePhraseDuplicationDraftContext(review, project, variant), track = context.tracks[trackId], original = HumanVariantMidiNotePhraseDuplicationOriginalSchema.safeParse(context.clips[clipId]), selection = HumanVariantMidiNotePhraseDuplicationNoteIdsSchema.safeParse(noteIds);
  if (!track || !original.success || !selection.success || !review || !variant || !isHumanVariantMidiNotePhraseDuplicationEligible(context, track, original.data, selection.data)) throw new Error('Choose one compatible full MIDI clip and one to 512 unique recorded notes with safe ordered originals and memberships.');
  // Zero validates capture shape only; the producer separately requires the authored destination.
  const request = HumanVariantRequestSchema.parse({ action: 'duplicate-midi-note-phrase', ...reviewObservation(review),
    expectedMidiNotePhraseDuplication: context, expectedTrack: track, expectedClip: original.data, noteIds: selection.data, destinationTick: 0 }) as VariantMidiNotePhraseDuplicationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantMidiNotePhraseDuplicationContext: structuredClone(context) } },
    context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), noteIds: [...request.noteIds], notes: request.noteIds.map(id => structuredClone(original.data.notes[id])), projectName: project.name, variantName: variant.name };
}
export function variantMidiNotePhraseDuplicationRequest(captured: VariantMidiNotePhraseDuplicationDraftCapture, project: AIMuseProject, variant: Variant | undefined, destinationTick: number): VariantMidiNotePhraseDuplicationRequest {
  const context = variantMidiNotePhraseDuplicationDraftContext(captured.review, project, variant), original = HumanVariantMidiNotePhraseDuplicationContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantMidiNotePhraseDuplicationOriginalSchema.safeParse(captured.clip), selection = HumanVariantMidiNotePhraseDuplicationNoteIdsSchema.safeParse(captured.noteIds);
  if (!original.success || !track.success || !clip.success || !selection.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantMidiNotePhraseDuplicationEligible(context, track.data, clip.data, selection.data) || !Array.isArray(captured.notes) || captured.notes.length !== selection.data.length
    || selection.data.some((id, index) => JSON.stringify(captured.notes[index]) !== JSON.stringify(clip.data.notes[id]))
    || !isHumanVariantMidiNotePhraseDuplicationDestinationValid(clip.data, selection.data, destinationTick)) throw new Error('Compare again and reload complete MIDI clip, track and selected note originals, then enter a safe whole destination.');
  const request = HumanVariantRequestSchema.parse({ action: 'duplicate-midi-note-phrase', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture,
    expectedMidiNotePhraseDuplication: context, expectedTrack: track.data, expectedClip: clip.data, noteIds: selection.data, destinationTick }) as VariantMidiNotePhraseDuplicationRequest;
  return { ...request, ...detachedObservation(request),
    expectedMidiNotePhraseDuplication: structuredClone(request.expectedMidiNotePhraseDuplication), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip), noteIds: [...request.noteIds] };
}

type VariantAudioClipMidpointSplitRequest = Extract<HumanVariantRequest, { action: 'split-audio-clip-midpoint' }>;
export interface VariantAudioClipMidpointSplitDraftCapture {
  review: VariantReview; context: HumanVariantAudioClipMidpointSplitContext; track: HumanVariantSendEndpoint; clip: HumanVariantAudioClipMidpointSplitOriginal; projectName: string; variantName: string;
}
export function variantAudioClipMidpointSplitDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantAudioClipMidpointSplitContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing an audio clip midpoint split.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantAudioClipMidpointSplitContextSchema.safeParse(review.comparison.variantAudioClipMidpointSplitContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane, comp, asset, settings and tempo originals.');
  return structuredClone(parsed.data);
}
export function captureVariantAudioClipMidpointSplitDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string): VariantAudioClipMidpointSplitDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error('Choose explicit recorded track and audio clip IDs.');
  const context = variantAudioClipMidpointSplitDraftContext(review, project, variant), track = context.tracks[trackId], original = HumanVariantAudioClipMidpointSplitOriginalSchema.safeParse(context.clips[clipId]);
  if (!track || !original.success || !review || !variant || !isHumanVariantAudioClipMidpointSplitEligible(context, track, original.data)) throw new Error('Choose one compatible full unlooped audio clip with valid memberships, safe midpoint/fades and valid WAV source/sample bounds.');
  const request = HumanVariantRequestSchema.parse({ action: 'split-audio-clip-midpoint', ...reviewObservation(review), expectedAudioClipMidpointSplit: context, expectedTrack: track, expectedClip: original.data }) as VariantAudioClipMidpointSplitRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantAudioClipMidpointSplitContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), projectName: project.name, variantName: variant.name };
}
export function variantAudioClipMidpointSplitRequest(captured: VariantAudioClipMidpointSplitDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantAudioClipMidpointSplitRequest {
  const context = variantAudioClipMidpointSplitDraftContext(captured.review, project, variant), original = HumanVariantAudioClipMidpointSplitContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantAudioClipMidpointSplitOriginalSchema.safeParse(captured.clip);
  if (!original.success || !track.success || !clip.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantAudioClipMidpointSplitEligible(context, track.data, clip.data)) throw new Error('Compare again and reload complete recorded audio clip, track, source, tempo and membership originals before splitting at the midpoint.');
  const request = HumanVariantRequestSchema.parse({ action: 'split-audio-clip-midpoint', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedAudioClipMidpointSplit: context, expectedTrack: track.data, expectedClip: clip.data }) as VariantAudioClipMidpointSplitRequest;
  return { ...request, ...detachedObservation(request), expectedAudioClipMidpointSplit: structuredClone(request.expectedAudioClipMidpointSplit), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip) };
}

type VariantMidiClipMidpointSplitRequest = Extract<HumanVariantRequest, { action: 'split-midi-clip-midpoint' }>;
export interface VariantMidiClipMidpointSplitDraftCapture {
  review: VariantReview; context: HumanVariantMidiClipMidpointSplitContext; track: HumanVariantSendEndpoint; clip: HumanVariantMidiClipMidpointSplitOriginal; projectName: string; variantName: string;
}
export function variantMidiClipMidpointSplitDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantMidiClipMidpointSplitContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing a MIDI clip midpoint split.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  VariantComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantMidiClipMidpointSplitContextSchema.safeParse(review.comparison.variantMidiClipMidpointSplitContext);
  if (!parsed.success || parsed.data.id !== project.id || parsed.data.createdAt !== project.createdAt) throw new Error('Compare again to capture complete track, clip, lane and comp originals.');
  return structuredClone(parsed.data);
}
export function captureVariantMidiClipMidpointSplitDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, trackId: string, clipId: string): VariantMidiClipMidpointSplitDraftCapture {
  if (typeof trackId !== 'string' || typeof clipId !== 'string') throw new Error('Choose explicit recorded track and MIDI clip IDs.');
  const context = variantMidiClipMidpointSplitDraftContext(review, project, variant), track = context.tracks[trackId], original = HumanVariantMidiClipMidpointSplitOriginalSchema.safeParse(context.clips[clipId]);
  if (!track || !original.success || !review || !variant || !isHumanVariantMidiClipMidpointSplitEligible(context, track, original.data)) throw new Error('Choose one compatible full unlooped MIDI clip with valid memberships, safe midpoint/fades and ordered notes/controllers.');
  const request = HumanVariantRequestSchema.parse({ action: 'split-midi-clip-midpoint', ...reviewObservation(review), expectedMidiClipMidpointSplit: context, expectedTrack: track, expectedClip: original.data }) as VariantMidiClipMidpointSplitRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantMidiClipMidpointSplitContext: structuredClone(context) } }, context: structuredClone(context), track: structuredClone(track), clip: structuredClone(original.data), projectName: project.name, variantName: variant.name };
}
export function variantMidiClipMidpointSplitRequest(captured: VariantMidiClipMidpointSplitDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantMidiClipMidpointSplitRequest {
  const context = variantMidiClipMidpointSplitDraftContext(captured.review, project, variant), original = HumanVariantMidiClipMidpointSplitContextSchema.safeParse(captured.context), track = HumanVariantSendEndpointSchema.safeParse(captured.track), clip = HumanVariantMidiClipMidpointSplitOriginalSchema.safeParse(captured.clip);
  if (!original.success || !track.success || !clip.success || !variant || captured.projectName !== project.name || captured.variantName !== variant.name || JSON.stringify(context) !== JSON.stringify(original.data)
    || !isHumanVariantMidiClipMidpointSplitEligible(context, track.data, clip.data)) throw new Error('Compare again and reload complete recorded MIDI clip, track and membership originals before splitting at the midpoint.');
  const request = HumanVariantRequestSchema.parse({ action: 'split-midi-clip-midpoint', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant, expectedComparison: captured.review.comparison.comparisonCapture, expectedMidiClipMidpointSplit: context, expectedTrack: track.data, expectedClip: clip.data }) as VariantMidiClipMidpointSplitRequest;
  return { ...request, ...detachedObservation(request), expectedMidiClipMidpointSplit: structuredClone(request.expectedMidiClipMidpointSplit), expectedTrack: structuredClone(request.expectedTrack), expectedClip: structuredClone(request.expectedClip) };
}

type VariantSendRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-send' }>;
export type VariantSendRemovalDraftCapture = VariantSendGainEditDraftCapture;
export const variantSendRemovalDraftContext = variantSendGainEditDraftContext;
export const captureVariantSendRemovalDraft = captureVariantSendGainEditDraft;
export function variantSendRemovalRequest(captured: VariantSendRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSendRemovalRequest {
  const context = variantSendRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantSendEditContextSchema.safeParse(captured.context), original = HumanVariantSendOriginalSchema.safeParse(captured.send);
  const send = original.success ? context.sends.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !send || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(send) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded send and its complete originals before removing it.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-send', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSendEdit: context, expectedSend: send }) as VariantSendRemovalRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendEdit: structuredClone(request.expectedSendEdit), expectedSend: structuredClone(request.expectedSend) };
}

type VariantSendEnabledEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-enabled' }>;
export type VariantSendEnabledEditDraftCapture = VariantSendGainEditDraftCapture;
export const variantSendEnabledEditDraftContext = variantSendGainEditDraftContext;
export const captureVariantSendEnabledEditDraft = captureVariantSendGainEditDraft;
export function variantSendEnabledEditRequest(captured: VariantSendEnabledEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, enabled: boolean): VariantSendEnabledEditRequest {
  const context = variantSendEnabledEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSendEditContextSchema.safeParse(captured.context), original = HumanVariantSendOriginalSchema.safeParse(captured.send);
  const send = original.success ? context.sends.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !send || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(send) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded send and its complete originals before changing its enabled state.');
  const proposed = HumanVariantSendEnabledSchema.safeParse(enabled);
  if (!proposed.success) throw new Error('Choose an explicit enabled state.');
  if (proposed.data === send.enabled) throw new Error('Change the recorded send enabled state before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-enabled', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSendEdit: context, expectedSend: send, enabled: proposed.data }) as VariantSendEnabledEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendEdit: structuredClone(request.expectedSendEdit), expectedSend: structuredClone(request.expectedSend) };
}

type VariantSendPreFaderEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-pre-fader' }>;
export type VariantSendPreFaderEditDraftCapture = VariantSendGainEditDraftCapture;
export const variantSendPreFaderEditDraftContext = variantSendGainEditDraftContext;
export const captureVariantSendPreFaderEditDraft = captureVariantSendGainEditDraft;
export function variantSendPreFaderEditRequest(captured: VariantSendPreFaderEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, preFader: boolean): VariantSendPreFaderEditRequest {
  const context = variantSendPreFaderEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSendEditContextSchema.safeParse(captured.context), original = HumanVariantSendOriginalSchema.safeParse(captured.send);
  const send = original.success ? context.sends.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !send || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(send) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded send and its complete originals before changing its pre-fader setting.');
  const proposed = HumanVariantSendPreFaderSchema.safeParse(preFader);
  if (!proposed.success) throw new Error('Choose an explicit pre-fader setting.');
  if (proposed.data === send.preFader) throw new Error('Change the recorded send pre-fader setting before submitting this edit.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-send-pre-fader', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSendEdit: context, expectedSend: send, preFader: proposed.data }) as VariantSendPreFaderEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSendEdit: structuredClone(request.expectedSendEdit), expectedSend: structuredClone(request.expectedSend) };
}

export type VariantSfxDeliverableNameEditDraftCapture = SfxDeliverableDraftCapture;
export const variantSfxDeliverableNameEditDraftContext = sfxDeliverableDraftContext;
export const captureVariantSfxDeliverableNameEditDraft = captureSfxDeliverableDraft;

export type VariantSfxDeliverableTailEditDraftCapture = VariantSfxDeliverableNameEditDraftCapture;
export const captureVariantSfxDeliverableTailEditDraft = captureVariantSfxDeliverableNameEditDraft;
export const variantSfxDeliverableTailEditRequest = (captured: VariantSfxDeliverableTailEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, tailMilliseconds: number) => sfxDeliverableEditRequest('edit-sfx-deliverable-tail', captured, project, variant, tailMilliseconds);

type VariantSfxDeliverableCustomLoopRangeEditRequest = Extract<HumanVariantRequest, { action: 'edit-sfx-deliverable-custom-loop-range' }>;
export interface VariantSfxDeliverableCustomLoopRangeEditDraftCapture {
  review: VariantReview;
  context: HumanVariantSfxDeliverableLoopRangeEditContext;
  deliverable: HumanVariantSfxDeliverableOriginal;
  projectName: string;
  variantName: string;
}
export function variantSfxDeliverableCustomLoopRangeEditDraftContext(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): HumanVariantSfxDeliverableLoopRangeEditContext {
  if (!review || !variant || !currentVariantReview(review, project, variant) || review.comparison.variantId !== variant.id || !validVariantName(project.name) || !validVariantName(variant.name)) throw new Error('Compare this active variant again before choosing an SFX deliverable.');
  HumanVariantRequestSchema.parse({ action: 'compare', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant });
  SfxDeliverableComparisonCaptureSchema.parse(review.comparison.comparisonCapture);
  const parsed = HumanVariantSfxDeliverableLoopRangeEditContextSchema.safeParse(review.comparison.variantSfxDeliverableLoopRangeEditContext);
  if (!parsed.success) throw new Error('Compare again to capture complete recorded SFX deliverable originals.');
  return structuredClone(parsed.data);
}
export function captureVariantSfxDeliverableCustomLoopRangeEditDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deliverableId: string): VariantSfxDeliverableCustomLoopRangeEditDraftCapture {
  const context = variantSfxDeliverableCustomLoopRangeEditDraftContext(review, project, variant), deliverable = context.deliverables.find(original => original.id === deliverableId);
  if (!deliverable || !review || !variant) throw new Error('Choose one original recorded SFX deliverable.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sfx-deliverable-custom-loop-range', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSfxDeliverableLoopRangeEdit: context, expectedDeliverable: deliverable, customLoopRange: false }) as VariantSfxDeliverableCustomLoopRangeEditRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSfxDeliverableLoopRangeEditContext: structuredClone(context) } },
    context: structuredClone(context), deliverable: structuredClone(deliverable), projectName: project.name, variantName: variant.name };
}
export function variantSfxDeliverableCustomLoopRangeEditRequest(captured: VariantSfxDeliverableCustomLoopRangeEditDraftCapture, project: AIMuseProject, variant: Variant | undefined, customLoopRange: boolean): VariantSfxDeliverableCustomLoopRangeEditRequest {
  const context = variantSfxDeliverableCustomLoopRangeEditDraftContext(captured.review, project, variant), originalContext = HumanVariantSfxDeliverableLoopRangeEditContextSchema.safeParse(captured.context), original = HumanVariantSfxDeliverableOriginalSchema.safeParse(captured.deliverable);
  const deliverable = original.success ? context.deliverables.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !deliverable || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(deliverable) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded SFX deliverable and its complete originals before changing its Custom loop range.');
  const proposed = HumanVariantSfxDeliverableCustomLoopRangeSchema.safeParse(customLoopRange);
  if (!proposed.success) throw new Error('Use a boolean SFX deliverable Custom loop range setting.');
  const hasStart = deliverable.loopStartSample !== undefined, hasEnd = deliverable.loopEndSample !== undefined;
  if (hasStart !== hasEnd || (hasStart && (!Number.isSafeInteger(deliverable.loopStartSample) || !Number.isSafeInteger(deliverable.loopEndSample) || deliverable.loopStartSample! >= deliverable.loopEndSample!))) throw new Error('The recorded SFX deliverable needs absent or complete safe custom loop bounds.');
  const customLoop = hasStart && hasEnd;
  if (proposed.data === customLoop) throw new Error('Change the recorded SFX deliverable Custom loop range before submitting this edit.');
  const frameRange = context.frameRanges.find(range => range.deliverableId === deliverable.id);
  if (proposed.data && (!frameRange || frameRange.initializationFrameCount === null)) throw new Error('A positive safe observed frame range is required to initialize custom loop bounds.');
  const request = HumanVariantRequestSchema.parse({ action: 'edit-sfx-deliverable-custom-loop-range', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSfxDeliverableLoopRangeEdit: context, expectedDeliverable: deliverable, customLoopRange: proposed.data }) as VariantSfxDeliverableCustomLoopRangeEditRequest;
  return { ...request, ...detachedObservation(request),
    expectedSfxDeliverableLoopRangeEdit: structuredClone(request.expectedSfxDeliverableLoopRangeEdit), expectedDeliverable: structuredClone(request.expectedDeliverable) };
}

type VariantSfxDeliverableCreationRequest = Extract<HumanVariantRequest, { action: 'add-sfx-deliverable' }>;
export interface VariantSfxDeliverableCreationDraftCapture {
  review: VariantReview;
  context: HumanVariantSfxDeliverableEditContext;
  defaults: HumanVariantSfxDeliverableCreationDefaults;
  projectName: string;
  variantName: string;
}
export const variantSfxDeliverableCreationDraftContext = variantSfxDeliverableNameEditDraftContext;
export function captureVariantSfxDeliverableCreationDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined): VariantSfxDeliverableCreationDraftCapture {
  const context = variantSfxDeliverableCreationDraftContext(review, project, variant), defaults = buildHumanVariantSfxDeliverableCreationDefaults(context);
  if (!review || !variant || !defaults) throw new Error('Compare again to capture complete SFX deliverable originals with room for a new deliverable.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-sfx-deliverable', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, value: { name: defaults.name, startTick: 0, endTick: 1 } }) as VariantSfxDeliverableCreationRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSfxDeliverableEditContext: structuredClone(context) } },
    context: structuredClone(context), defaults: structuredClone(defaults), projectName: project.name, variantName: variant.name };
}
export function variantSfxDeliverableCreationRequest(captured: VariantSfxDeliverableCreationDraftCapture, project: AIMuseProject, variant: Variant | undefined, value: HumanVariantSfxDeliverableCreationValue): VariantSfxDeliverableCreationRequest {
  const context = variantSfxDeliverableCreationDraftContext(captured.review, project, variant), originalContext = HumanVariantSfxDeliverableEditContextSchema.safeParse(captured.context), defaults = buildHumanVariantSfxDeliverableCreationDefaults(context);
  if (!originalContext.success || !defaults || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(defaults) !== JSON.stringify(captured.defaults)) throw new Error('Compare again and reload complete SFX deliverable originals and creation defaults before adding a deliverable.');
  const proposed = HumanVariantSfxDeliverableCreationValueSchema.safeParse(value);
  if (!proposed.success) throw new Error('Use a nonempty SFX deliverable name and safe whole Start before End.');
  const request = HumanVariantRequestSchema.parse({ action: 'add-sfx-deliverable', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, value: proposed.data }) as VariantSfxDeliverableCreationRequest;
  return { ...request, ...detachedObservation(request),
    expectedSfxDeliverableEdit: structuredClone(request.expectedSfxDeliverableEdit), value: { ...request.value } };
}

type VariantSfxDeliverableRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-sfx-deliverable' }>;
export interface VariantSfxDeliverableRemovalDraftCapture {
  review: VariantReview;
  context: HumanVariantSfxDeliverableEditContext;
  deliverable: HumanVariantSfxDeliverableOriginal;
  projectName: string;
  variantName: string;
}
export const variantSfxDeliverableRemovalDraftContext = variantSfxDeliverableNameEditDraftContext;
export function captureVariantSfxDeliverableRemovalDraft(review: VariantReview | undefined, project: AIMuseProject, variant: Variant | undefined, deliverableId: string): VariantSfxDeliverableRemovalDraftCapture {
  const context = variantSfxDeliverableRemovalDraftContext(review, project, variant), deliverable = context.deliverables.find(original => original.id === deliverableId);
  if (!deliverable || !review || !variant) throw new Error('Choose one original recorded SFX deliverable.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-sfx-deliverable', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant,
    expectedComparison: review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: deliverable }) as VariantSfxDeliverableRemovalRequest;
  return { review: { ...review, expectedProject: { ...request.expectedProject }, expectedVariant: { ...request.expectedVariant }, comparison: { ...review.comparison, comparisonCapture: { ...request.expectedComparison }, variantSfxDeliverableEditContext: structuredClone(context) } },
    context: structuredClone(context), deliverable: structuredClone(deliverable), projectName: project.name, variantName: variant.name };
}
export function variantSfxDeliverableRemovalRequest(captured: VariantSfxDeliverableRemovalDraftCapture, project: AIMuseProject, variant: Variant | undefined): VariantSfxDeliverableRemovalRequest {
  const context = variantSfxDeliverableRemovalDraftContext(captured.review, project, variant), originalContext = HumanVariantSfxDeliverableEditContextSchema.safeParse(captured.context), original = HumanVariantSfxDeliverableOriginalSchema.safeParse(captured.deliverable);
  const deliverable = original.success ? context.deliverables.find(row => row.id === original.data.id) : undefined;
  if (!originalContext.success || !original.success || !deliverable || !variant || captured.projectName !== project.name || captured.variantName !== variant.name
    || JSON.stringify(context) !== JSON.stringify(originalContext.data) || JSON.stringify(deliverable) !== JSON.stringify(original.data)) throw new Error('Compare again and reload this recorded SFX deliverable and its complete originals before deleting it.');
  const request = HumanVariantRequestSchema.parse({ action: 'delete-sfx-deliverable', expectedProject: captured.review.expectedProject, expectedVariant: captured.review.expectedVariant,
    expectedComparison: captured.review.comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: deliverable }) as VariantSfxDeliverableRemovalRequest;
  return { ...request, ...detachedObservation(request),
    expectedSfxDeliverableEdit: structuredClone(request.expectedSfxDeliverableEdit), expectedDeliverable: structuredClone(request.expectedDeliverable) };
}

import { HumanInactiveVariantOriginalSchema, HumanVariantProjectFrameSchema, humanInactiveVariantRemovalOriginal, type HumanInactiveVariantOriginal } from '../common/human-variants';

export interface InactiveVariantRemovalDraft {
  observedProject: AIMuseProject;
  observedState: string;
  expectedProject: HumanVariantProjectFrame;
  projectName: string;
  original: HumanInactiveVariantOriginal;
}
export function captureInactiveVariantRemovalDraft(project: AIMuseProject, variantId: string): InactiveVariantRemovalDraft | undefined {
  const frame = HumanVariantProjectFrameSchema.safeParse(variantProjectFrame(project));
  const original = humanInactiveVariantRemovalOriginal(project, variantId);
  if (!frame.success || !original) return undefined;
  const request = HumanVariantRequestSchema.safeParse({ action: 'remove', expectedProject: frame.data, expectedProjectName: project.name, expectedVariant: original, retention: 'preserve-snapshots' });
  if (!request.success || request.data.action !== 'remove') return undefined;
  return { observedProject: project, observedState: JSON.stringify(project), expectedProject: structuredClone(request.data.expectedProject), projectName: request.data.expectedProjectName, original: structuredClone(request.data.expectedVariant) };
}
export function currentInactiveVariantRemovalDraft(capture: InactiveVariantRemovalDraft | undefined, project: AIMuseProject, variant: Variant | undefined): boolean {
  if (!capture || capture.observedProject !== project || capture.observedState !== JSON.stringify(project) || project.name !== capture.projectName || !variant || !Object.hasOwn(project.variants, variant.id) || project.variants[variant.id] !== variant) return false;
  const frame = HumanVariantProjectFrameSchema.safeParse(capture.expectedProject), original = HumanInactiveVariantOriginalSchema.safeParse(capture.original);
  const current = humanInactiveVariantRemovalOriginal(project, variant.id);
  return Boolean(frame.success && original.success && current && frame.data.projectId === project.id && frame.data.createdAt === project.createdAt && frame.data.revision === project.revision && JSON.stringify(original.data) === JSON.stringify(current));
}
export function inactiveVariantRemovalDraft(capture: InactiveVariantRemovalDraft, project: AIMuseProject, variant: Variant | undefined): HumanVariantRequest {
  if (!currentInactiveVariantRemovalDraft(capture, project, variant)) throw new Error('Inactive variant changed. Observe the current variant before removing it.');
  return HumanVariantRequestSchema.parse({ action: 'remove', expectedProject: structuredClone(capture.expectedProject), expectedProjectName: capture.projectName, expectedVariant: structuredClone(capture.original), retention: 'preserve-snapshots' });
}
