import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { AIMuseProject, ProjectSettings, Variant } from '@aimuse/core';
import type { HumanVariantFrame, HumanVariantProjectFrame, HumanVariantRequest } from '../common/human-variants';
import { HumanVariantComparisonSummarySchema, HumanVariantCreatedResponseSchema, HumanVariantEditResponseSchema } from '../common/human-variants';
import { ModalDialog } from './ModalDialog';
import { ListPropertyDraft } from './ListPropertyDraft';
import { LIST_PROPERTY_EDITORS } from './variant-list-property-editors';
import { RECORD_PROPERTY_EDITORS } from './variant-record-property-editors';
import { SfxDeliverableDraft } from './SfxDeliverableDraft';
import { SFX_DELIVERABLE_EDITORS } from './variant-sfx-deliverable-editors';
import { SamplerZoneDraft } from './SamplerZoneDraft';
import { SAMPLER_ZONE_EDITORS } from './variant-sampler-zone-editors';
import { DrumLayerDraft } from './DrumLayerDraft';
import { DrumPadDraft } from './DrumPadDraft';
import { MidiNoteGroupDraft } from './MidiNoteGroupDraft';
import { MIDI_NOTE_GROUP_EDITORS } from './variant-midi-note-group-editors';
import { DRUM_LAYER_EDITORS, DRUM_PAD_EDITORS } from './variant-drum-rack-editors';
import { VariantOrderDetail } from './VariantOrderDetail';
import { RetainedVariantInspectionView } from './RetainedVariantInspectionView';
import { ActiveVariantRenderAction } from './ActiveVariantRenderAction';
import { VariantTrackDetail } from './VariantTrackDetail';
import { VariantClipDetail } from './VariantClipDetail';
import { VariantTakeLaneDetail } from './VariantTakeLaneDetail';
import { VariantTakeLaneNameDraft } from './VariantTakeLaneNameDraft';
import { VariantTakeLaneActiveDraft } from './VariantTakeLaneActiveDraft';
import { VariantTakeLaneClipOrderDraft } from './VariantTakeLaneClipOrderDraft';
import { VariantCompSegmentRangeDraft } from './VariantCompSegmentRangeDraft';
import { VariantCompSegmentTakeLaneDraft } from './VariantCompSegmentTakeLaneDraft';
import { VariantCompSegmentRemovalDraft } from './VariantCompSegmentRemovalDraft';
import { VariantCompSegmentCreationDraft } from './VariantCompSegmentCreationDraft';
import { VariantTakeLaneCreationDraft } from './VariantTakeLaneCreationDraft';
import { VariantTakeLaneRemovalDraft } from './VariantTakeLaneRemovalDraft';
import { VariantTrackCreationDraft } from './VariantTrackCreationDraft';
import { VariantTrackRemovalDraft } from './VariantTrackRemovalDraft';
import { VariantClipRemovalDraft } from './VariantClipRemovalDraft';
import { VariantMidiClipCreationDraft } from './VariantMidiClipCreationDraft';
import { VariantMidiNoteCreationDraft } from './VariantMidiNoteCreationDraft';
import { VariantMidiPitchBendCreationDraft } from './VariantMidiPitchBendCreationDraft';
import { VariantMidiControlCreationDraft } from './VariantMidiControlCreationDraft';
import { VariantSamplerReverseEditDraft } from './VariantSamplerReverseEditDraft';
import { VariantSamplerLoopEditDraft } from './VariantSamplerLoopEditDraft';
import { VariantSamplerRootNoteEditDraft } from './VariantSamplerRootNoteEditDraft';
import { VariantDrumPadCreationDraft } from './VariantDrumPadCreationDraft';
import { VariantDrumLayerCreationDraft } from './VariantDrumLayerCreationDraft';
import { VariantDrumLayerSourceEditDraft } from './VariantDrumLayerSourceEditDraft';
import { VariantDrumPadSourceEditDraft } from './VariantDrumPadSourceEditDraft';
import { VariantDrumPadRemovalDraft } from './VariantDrumPadRemovalDraft';
import { VariantDrumLayerRemovalDraft } from './VariantDrumLayerRemovalDraft';
import { VariantDrumLayerBandEditDraft } from './VariantDrumLayerBandEditDraft';
import { VariantDrumLayerLevelTuneResetDraft } from './VariantDrumLayerLevelTuneResetDraft';
import { VariantSamplerZoneEnvelopeShapeResetEditDraft } from './VariantSamplerZoneEnvelopeShapeResetEditDraft';
import { VariantSamplerZoneRegionEditDraft } from './VariantSamplerZoneRegionEditDraft';
import { VariantSamplerZoneCrossfadeEditDraft } from './VariantSamplerZoneCrossfadeEditDraft';
import { VariantSamplerRegionEditDraft } from './VariantSamplerRegionEditDraft';
import { VariantSamplerCrossfadeEditDraft } from './VariantSamplerCrossfadeEditDraft';
import { VariantSamplerZoneMoveEditDraft } from './VariantSamplerZoneMoveEditDraft';
import { VariantSamplerZoneRemovalDraft } from './VariantSamplerZoneRemovalDraft';
import { VariantSamplerRegionResetDraft } from './VariantSamplerRegionResetDraft';
import { VariantSamplerZoneRegionResetDraft } from './VariantSamplerZoneRegionResetDraft';
import { VariantDeviceOwnerMoveDraft } from './VariantDeviceOwnerMoveDraft';
import { VariantBuiltinDeviceCreationDraft } from './VariantBuiltinDeviceCreationDraft';
import { VariantDeviceRemovalDraft } from './VariantDeviceRemovalDraft';
import { VariantDeviceChainMoveDraft } from './VariantDeviceChainMoveDraft';
import { VariantDeviceParameterEditDraft } from './VariantDeviceParameterEditDraft';
import { InactiveVariantRemovalDraft } from './InactiveVariantRemovalDraft';
import { SelectiveVariantMergeDraft } from './SelectiveVariantMergeDraft';
import { VariantSfxDeliverableRemovalDraft } from './VariantSfxDeliverableRemovalDraft';
import { VariantSfxDeliverableCreationDraft } from './VariantSfxDeliverableCreationDraft';
import { VariantSfxDeliverableCustomLoopRangeEditDraft } from './VariantSfxDeliverableCustomLoopRangeEditDraft';
import { VariantMidiNoteGroupPropertyDraft } from './VariantMidiNoteGroupPropertyDraft';
import { VariantAutomationPointLaneCopyDraft } from './VariantAutomationPointLaneCopyDraft';
import { VariantAutomationPointGroupScaleDraft } from './VariantAutomationPointGroupScaleDraft';
import { VariantAutomationPointGroupDuplicationDraft } from './VariantAutomationPointGroupDuplicationDraft';
import { VariantAutomationPointGroupPropertyDraft } from './VariantAutomationPointGroupPropertyDraft';
import { VariantAutomationPointGroupMoveDraft } from './VariantAutomationPointGroupMoveDraft';
import { VariantAutomationPointGroupRemovalDraft } from './VariantAutomationPointGroupRemovalDraft';
import { VariantMidiNoteOffsetDuplicationDraft } from './VariantMidiNoteOffsetDuplicationDraft';
import { VariantMidiEventGroupMoveDraft } from './VariantMidiEventGroupMoveDraft';
import { VariantMidiEventPhraseRemovalDraft } from './VariantMidiEventPhraseRemovalDraft';
import { VariantMidiNotePhraseRemovalDraft } from './VariantMidiNotePhraseRemovalDraft';
import { VariantMidiGrooveDraft } from './VariantMidiGrooveDraft';
import { VariantMidiEventPhraseTransformDraft } from './VariantMidiEventPhraseTransformDraft';
import { VariantMidiEventPhraseDuplicationDraft } from './VariantMidiEventPhraseDuplicationDraft';
import { VariantMidiNotePhraseDuplicationDraft } from './VariantMidiNotePhraseDuplicationDraft';
import { VariantAudioClipMidpointSplitDraft } from './VariantAudioClipMidpointSplitDraft';
import { VariantMidiClipMidpointSplitDraft } from './VariantMidiClipMidpointSplitDraft';
import { VariantClipTakeLaneAssignmentDraft } from './VariantClipTakeLaneAssignmentDraft';
import { VariantTakeLaneSelectionDraft } from './VariantTakeLaneSelectionDraft';
import { VariantTrackArmedEditDraft } from './VariantTrackArmedEditDraft';
import { VariantAudioCompPlaybackEditDraft } from './VariantAudioCompPlaybackEditDraft';
import { VariantTrackSiblingEditDraft } from './VariantTrackSiblingEditDraft';
import { VariantTrackParentEditDraft } from './VariantTrackParentEditDraft';
import { VariantTrackCollapsedEditDraft } from './VariantTrackCollapsedEditDraft';
import { VariantTrackOutputEditDraft } from './VariantTrackOutputEditDraft';
import { VariantSidechainCreationDraft } from './VariantSidechainCreationDraft';
import { VariantSidechainSourceEditDraft } from './VariantSidechainSourceEditDraft';
import { VariantSidechainRemovalDraft } from './VariantSidechainRemovalDraft';
import { VariantSidechainEnabledEditDraft } from './VariantSidechainEnabledEditDraft';
import { VariantReturnSendCreationDraft } from './VariantReturnSendCreationDraft';
import { VariantSendDestinationEditDraft } from './VariantSendDestinationEditDraft';
import { VariantSendCreationDraft } from './VariantSendCreationDraft';
import { VariantSendRemovalDraft } from './VariantSendRemovalDraft';
import { VariantSendEnabledEditDraft } from './VariantSendEnabledEditDraft';
import { VariantSendPreFaderEditDraft } from './VariantSendPreFaderEditDraft';
import { VariantSendGainEditDraft } from './VariantSendGainEditDraft';
import { VariantSoundFontLibraryEditDraft } from './VariantSoundFontLibraryEditDraft';
import { VariantImportedSoundFontPresetEditDraft } from './VariantImportedSoundFontPresetEditDraft';
import { VariantSoundFontPresetEditDraft } from './VariantSoundFontPresetEditDraft';
import { VariantDeviceBypassEditDraft } from './VariantDeviceBypassEditDraft';
import { VariantAutomationLaneBypassEditDraft } from './VariantAutomationLaneBypassEditDraft';
import { VariantAutomationLaneRemovalDraft } from './VariantAutomationLaneRemovalDraft';
import { VariantAutomationLaneEditDraft } from './VariantAutomationLaneEditDraft';
import { VariantAutomationLaneCreationDraft } from './VariantAutomationLaneCreationDraft';
import { VariantAutomationPointCreationDraft } from './VariantAutomationPointCreationDraft';
import { VariantAutomationPointRemovalDraft } from './VariantAutomationPointRemovalDraft';
import { VariantAutomationPointEditDraft } from './VariantAutomationPointEditDraft';
import { VariantMidiPitchBendEditDraft } from './VariantMidiPitchBendEditDraft';
import { VariantMidiControlEditDraft } from './VariantMidiControlEditDraft';
import { VariantMidiNoteEditDraft } from './VariantMidiNoteEditDraft';
import { VariantMidiPitchBendRemovalDraft } from './VariantMidiPitchBendRemovalDraft';
import { VariantMidiControlRemovalDraft } from './VariantMidiControlRemovalDraft';
import { VariantMidiNoteRemovalDraft } from './VariantMidiNoteRemovalDraft';
import { VariantCompSegmentDetail } from './VariantCompSegmentDetail';
import { VariantDeviceDetail } from './VariantDeviceDetail';
import { VariantRoutingDetail } from './VariantRoutingDetail';
import { VariantAutomationDetail } from './VariantAutomationDetail';
import { VariantSfxDetail } from './VariantSfxDetail';
import { VariantMarkerDetail } from './VariantMarkerDetail';
import { VariantSectionDetail } from './VariantSectionDetail';
import { VariantTimingDetail } from './VariantTimingDetail';
import { VariantProjectNameDraft } from './VariantProjectNameDraft';
import { VariantSettingsDraft } from './VariantSettingsDraft';
import { VariantMarkerDeleteDraft } from './VariantMarkerDeleteDraft';
import { VariantMarkerNewDraft } from './VariantMarkerNewDraft';
import { VariantSectionDeleteDraft } from './VariantSectionDeleteDraft';
import { VariantSectionNewDraft } from './VariantSectionNewDraft';
import { VariantClipWarpMarkerDraft } from './VariantClipWarpMarkerDraft';
import { VariantLyricsDraft } from './VariantLyricsDraft';
import { VariantTempoDraft } from './VariantTempoDraft';
import { VariantTempoNewDraft } from './VariantTempoNewDraft';
import { VariantTempoDeleteDraft } from './VariantTempoDeleteDraft';
import { VariantMeterDraft } from './VariantMeterDraft';
import { VariantMeterNewDraft } from './VariantMeterNewDraft';
import { VariantMeterDeleteDraft } from './VariantMeterDeleteDraft';
import { HUMAN_VARIANT_ORDER_FIELDS } from '../common/human-variant-orders';
import { useProjectInsertion } from './use-project-insertion';
import { activeVariantFrame, currentVariantReview, validVariantName, variantComparisonLines, variantConflictLabels, variantProjectFrame, type VariantReview } from './variant-dialog-model';

interface NameDraft { value: string; expectedProject: HumanVariantProjectFrame; expectedVariant: HumanVariantFrame; inactiveObserved?: boolean }
interface DialogView { scope?: string; newName: string; variantQuery: string; variantFilter: 'all' | 'active' | 'merged' | 'discarded'; selectedId?: string; nameDraft?: NameDraft; review?: VariantReview; renderObservation?: { mainJson: string; projectName: string; record: Variant; ownSnapshot: boolean } }
const emptyView = (scope?: string, selectedId?: string): DialogView => ({ scope, selectedId, newName: '', variantQuery: '', variantFilter: 'all' });
const unconfirmed = 'Variant action was not confirmed. Check the current values before retrying.';
const scopeFor = (id: string, createdAt: string) => JSON.stringify([id, createdAt]);

const settingsFields = [
  ['sampleRate', 'Sample rate'], ['channelLayout', 'Channel layout'], ['ppq', 'Timing resolution'], ['recordBitDepth', 'Recording bit depth'],
  ['countInBars', 'Count-in'], ['metronomeEnabled', 'Metronome'], ['defaultCrossfadeTicks', 'Default crossfade'], ['masterLufsTarget', 'Master loudness target'],
] as const;
function settingValue(settings: ProjectSettings, field: typeof settingsFields[number][0]): string {
  switch (field) {
    case 'sampleRate': return `${settings.sampleRate} Hz`;
    case 'channelLayout': return settings.channelLayout === 'mono' ? 'Mono' : 'Stereo';
    case 'ppq': return `${settings.ppq} ticks/quarter`;
    case 'recordBitDepth': return `${settings.recordBitDepth} bit`;
    case 'countInBars': return `${settings.countInBars} bars`;
    case 'metronomeEnabled': return settings.metronomeEnabled ? 'On' : 'Off';
    case 'defaultCrossfadeTicks': return `${settings.defaultCrossfadeTicks} ticks`;
    case 'masterLufsTarget': return `${settings.masterLufsTarget} LUFS`;
  }
}

export function VariantsDialog({ project, open, openProjectIds, refresh, onDismiss }: {
  project?: AIMuseProject; open: boolean; openProjectIds: readonly string[]; refresh(): Promise<void>; onDismiss(): void;
}) {
  const scope = project ? scopeFor(project.id, project.createdAt) : undefined;
  const registryKey = JSON.stringify([scope, openProjectIds]);
  const [registry, setRegistry] = useState(() => ({ key: registryKey, identities: new Map<string, string>(project ? [[project.id, project.createdAt]] : []) }));
  if (registry.key !== registryKey) {
    const identities = new Map([...registry.identities].filter(([id]) => openProjectIds.includes(id)));
    if (project) identities.set(project.id, project.createdAt);
    setRegistry({ key: registryKey, identities });
  }
  const openScopes = openProjectIds.flatMap(id => { const createdAt = registry.identities.get(id); return createdAt ? [scopeFor(id, createdAt)] : []; });
  const commands = useProjectInsertion(scope, 'Variant action', openScopes);
  const variants = Object.values(project?.variants ?? {});
  const initialSelection = (variants.find(variant => variant.status === 'active') ?? variants[0])?.id;
  const [storedView, setView] = useState<DialogView>(() => emptyView(scope, initialSelection));
  if (storedView.scope !== scope) setView(emptyView(scope, initialSelection));
  const view = storedView.scope === scope ? storedView : emptyView(scope, initialSelection);
  const selected = variants.find(variant => variant.id === view.selectedId) ?? variants.find(variant => variant.status === 'active') ?? variants[0];
  const query = view.variantQuery.trim().toLowerCase();
  const matchedVariants = variants.filter(variant => (view.variantFilter === 'all' || variant.status === view.variantFilter) && (!query || variant.name.toLowerCase().includes(query) || variant.id.toLowerCase().includes(query)));
  const selectedOutsideFilter = Boolean(selected && !matchedVariants.some(variant => variant.id === selected.id));
  const variantChoices = selectedOutsideFilter && selected ? [selected, ...matchedVariants] : matchedVariants;
  const frame = activeVariantFrame(selected);
  const currentView = useRef({ scope, open });
  const latestProject = useRef(project);
  const [inspectionEpoch, setInspectionEpoch] = useState(0);
  const inspectionSelection = useRef({ scope, open, selectedId: selected?.id });
  useLayoutEffect(() => { inspectionSelection.current = { scope, open, selectedId: selected?.id }; }, [scope, open, selected?.id]);
  const inspectionViewOwner = (variantId: string) => {
    const observed = inspectionSelection.current;
    return observed.open && observed.scope === scope && observed.selectedId === variantId && commands.isCurrentAttachment() ? currentView.current : undefined;
  };
  useLayoutEffect(() => {
    if (currentView.current.scope !== scope || currentView.current.open !== open) currentView.current = { scope, open };
    latestProject.current = project;
  }, [scope, open, project]);
  const updateView = (update: (previous: DialogView) => DialogView) => setView(previous => update(previous.scope === scope ? previous : emptyView(scope, initialSelection)));
  const close = () => { inspectionSelection.current = { ...inspectionSelection.current, open: false }; setInspectionEpoch(value => value + 1); currentView.current = { ...currentView.current, open: false }; updateView(previous => ({ ...previous, nameDraft: undefined, review: undefined })); onDismiss(); };
  const select = (selectedId: string) => { inspectionSelection.current = { scope, open, selectedId }; setInspectionEpoch(value => value + 1); currentView.current = { ...currentView.current }; updateView(previous => ({ ...previous, selectedId, nameDraft: undefined, review: undefined })); };

  const run = async (request: HumanVariantRequest, pendingStatus: string, success: string) => {
    if (!project) return;
    const initiatingView = currentView.current; const observedProject = project;
    const comparedRecord = request.action === 'compare' ? observedProject.variants[request.expectedVariant.variantId] : undefined;
    const renderObservation = comparedRecord ? { mainJson: JSON.stringify(observedProject), projectName: observedProject.name, record: structuredClone(comparedRecord), ownSnapshot: Object.hasOwn(comparedRecord, 'snapshotAssetId') } : undefined;
    if (request.action === 'compare') setInspectionEpoch(value => value + 1);
    const stillCurrent = () => commands.isCurrentAttachment() && currentView.current === initiatingView && currentView.current.open;
    updateView(previous => ({ ...previous, review: undefined }));
    await commands.submit(async () => {
      try {
        const response = await window.aimuse.manageHumanVariants(request);
        if (response.kind === 'comparison' && request.action === 'compare') {
          if (!HumanVariantComparisonSummarySchema.safeParse(response.comparison).success) return { accepted: false, status: unconfirmed };
          const candidate: VariantReview = { observedProject, expectedProject: request.expectedProject, expectedVariant: request.expectedVariant, comparison: response.comparison };
          if (!currentVariantReview(candidate, observedProject, observedProject.variants[request.expectedVariant.variantId])) return { accepted: false, status: unconfirmed };
          if (!renderObservation || JSON.stringify(observedProject) !== renderObservation.mainJson || JSON.stringify(observedProject.variants[request.expectedVariant.variantId]) !== JSON.stringify(renderObservation.record) || Object.hasOwn(observedProject.variants[request.expectedVariant.variantId], 'snapshotAssetId') !== renderObservation.ownSnapshot) return { accepted: false, status: unconfirmed };
          if (stillCurrent() && latestProject.current === observedProject) {
            updateView(previous => ({ ...previous, review: candidate, renderObservation }));
            return { accepted: true, status: 'Comparison ready.' };
          }
          return { accepted: true, status: 'Comparison completed. Compare again in the current view before merging.' };
        }
        if (response.kind === 'created' && request.action === 'create') {
          if (!HumanVariantCreatedResponseSchema.safeParse(response).success) return { accepted: false, status: unconfirmed };
          if (stillCurrent()) updateView(previous => ({ ...previous, newName: '', selectedId: response.variantId, nameDraft: undefined, review: undefined }));
        } else if (response.kind === 'edit') {
          if (!HumanVariantEditResponseSchema.safeParse(response).success) return { accepted: false, status: unconfirmed };
          if ((response.result.status !== 'committed' && response.result.status !== 'duplicate') || request.action === 'create' || request.action === 'compare') return { accepted: false, status: response.result.message ?? unconfirmed };
          if (stillCurrent()) updateView(previous => ({ ...previous, nameDraft: undefined, review: undefined }));
        } else return { accepted: false, status: unconfirmed };
        try { await refresh(); } catch { return { accepted: true, status: `${success} View refresh was not confirmed.` }; }
        return { accepted: true, status: success };
      } catch { return { accepted: false, status: unconfirmed }; }
    }, pendingStatus);
  };

  if (!open && view.nameDraft) updateView(previous => ({ ...previous, nameDraft: undefined }));
  if (!open || !project) return null;
  /** A draft's React key: its name with the observed project's and variant's identities, so a replaced project or variant starts every draft afresh. */
  const draftKey = (name: string) => JSON.stringify([name, project.id, project.createdAt, selected?.id, selected?.createdAt]);
  const draft = view.nameDraft && selected && view.nameDraft.expectedVariant.variantId === selected.id && view.nameDraft.expectedVariant.createdAt === selected.createdAt ? view.nameDraft : undefined;
  const inactive = selected?.status === 'merged' || selected?.status === 'discarded';
  if (view.nameDraft && !draft) updateView(previous => ({ ...previous, nameDraft: undefined }));
  if (draft && inactive && !draft.inactiveObserved) updateView(previous => previous.nameDraft === draft ? { ...previous, nameDraft: { ...draft, inactiveObserved: true } } : previous);
  const renameRetired = Boolean(draft && (inactive || draft.inactiveObserved));
  const name = draft?.value ?? selected?.name ?? '';
  const renameTargetChanged = Boolean(draft && (renameRetired || !frame
    || draft.expectedProject.projectId !== project.id || draft.expectedProject.createdAt !== project.createdAt || draft.expectedProject.revision !== project.revision
    || draft.expectedVariant.variantId !== frame.variantId || draft.expectedVariant.createdAt !== frame.createdAt || draft.expectedVariant.revision !== frame.revision
    || draft.expectedVariant.baseCheckpointId !== frame.baseCheckpointId || draft.expectedVariant.snapshotAssetId !== frame.snapshotAssetId || draft.expectedVariant.projectRevision !== frame.projectRevision));
  const review = view.review; const reviewCurrent = currentVariantReview(review, project, selected);
  const lines = review ? variantComparisonLines(review.comparison) : [];
  const hasTrackChanges = Boolean(review?.comparison.trackChanges?.length);
  const hasClipChanges = Boolean(review?.comparison.clipChanges?.length);
  const hasMarkerChanges = Boolean(review?.comparison.markerChanges?.length);
  const hasSectionChanges = Boolean(review?.comparison.sectionChanges?.length);
  const hasTimingChanges = Boolean(review?.comparison.timingChanges?.length);
  const hasTakeLaneChanges = Boolean(review?.comparison.takeLaneChanges?.length);
  const hasCompSegmentChanges = Boolean(review?.comparison.compSegmentChanges?.length);
  const hasDeviceChanges = Boolean(review?.comparison.deviceChanges?.length);
  const hasRoutingChanges = Boolean(review?.comparison.routingChanges?.length);
  const hasAutomationChanges = Boolean(review?.comparison.automationChanges?.length);
  const hasSfxChanges = Boolean(review?.comparison.sfxChanges?.length);
  const sfxSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', hasTakeLaneChanges && 'take lane', hasCompSegmentChanges && 'comp segment', hasDeviceChanges && 'device', hasRoutingChanges && 'routing', hasAutomationChanges && 'automation lane', 'SFX deliverable'].filter(Boolean).join(', ');
  const automationSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', hasTakeLaneChanges && 'take lane', hasCompSegmentChanges && 'comp segment', hasDeviceChanges && 'device', hasRoutingChanges && 'routing', 'automation lane'].filter(Boolean).join(', ');
  const routingSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', hasTakeLaneChanges && 'take lane', hasCompSegmentChanges && 'comp segment', hasDeviceChanges && 'device', 'routing'].filter(Boolean).join(', ');
  const deviceSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', hasTakeLaneChanges && 'take lane', hasCompSegmentChanges && 'comp segment', 'device'].filter(Boolean).join(', ');
  const compSegmentSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', hasTakeLaneChanges && 'take lane', 'comp segment'].filter(Boolean).join(', ');
  const takeLaneSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', hasTimingChanges && 'tempo and meter', 'take lane'].filter(Boolean).join(', ');
  const timingSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', hasSectionChanges && 'section', 'tempo and meter'].filter(Boolean).join(', ');
  const sectionSummary = [hasTrackChanges && 'track', hasClipChanges && 'clip', hasMarkerChanges && 'marker', 'section'].filter(Boolean).join(', ');
  const conflicts = review ? variantConflictLabels(review.comparison) : [];
  const observeName = (value: string) => {
    if (!frame || commands.busy) return;
    updateView(previous => ({ ...previous, selectedId: frame.variantId, nameDraft: { value, expectedProject: variantProjectFrame(project), expectedVariant: frame } }));
  };
  return <ModalDialog labelledBy="variants-title" describedBy="variants-description" onDismiss={close}>
    <section className="variants-dialog" onPointerDown={event => event.stopPropagation()}>
      <button type="button" className="modal-close" aria-label="Close variants dialog" onClick={close}><X size={16} /></button>
      <h2 id="variants-title">Variants</h2>
      <p id="variants-description">Keep named alternates of your project. Compare active variants before merging, or inspect retained merged and discarded proposals against Main captured now.</p>
      {selected?.status === 'active' && review && view.renderObservation && openProjectIds.includes(project.id) && <ActiveVariantRenderAction
        key={JSON.stringify(['variant-render', inspectionEpoch, project.id, project.createdAt, selected, Object.hasOwn(selected, 'snapshotAssetId'), review.comparison.comparisonCapture])}
        project={project} variant={selected} review={review} observation={view.renderObservation} disabled={commands.busy} viewOwner={inspectionViewOwner} />}
      <div className="variants-columns">
        <div className="variants-controls">
          <form onSubmit={event => { event.preventDefault(); if (!commands.busy && validVariantName(view.newName)) void run({ action: 'create', expectedProject: variantProjectFrame(project), name: view.newName.trim() }, 'Creating variant…', 'Variant created.'); }}>
            <label>New variant name<input data-modal-initial-focus maxLength={200} value={view.newName} disabled={commands.busy} onChange={event => updateView(previous => ({ ...previous, newName: event.target.value }))} /></label>
            <button className="primary" type="submit" disabled={commands.busy || !validVariantName(view.newName)}>Create variant</button>
            <small>Creates an alternate from the current main project.</small>
          </form>
          <section aria-label="Saved variant lookup" style={{ display: 'grid', gap: 8, minWidth: 0 }}>
            <label>Find saved variants<input type="search" maxLength={500} value={view.variantQuery} onChange={event => updateView(previous => ({ ...previous, variantQuery: event.target.value }))} /></label>
            <label>Saved variant status<select aria-label="Saved variant status" value={view.variantFilter} onChange={event => updateView(previous => ({ ...previous, variantFilter: event.target.value as DialogView['variantFilter'] }))}>
              <option value="all">All saved variants</option><option value="active">Active</option><option value="merged">Merged</option><option value="discarded">Discarded</option>
            </select></label>
            <small aria-label="Saved variant matches">{matchedVariants.length} matching of {variants.length} saved variants.</small>
            {selectedOutsideFilter && <small role="status" aria-label="Saved variant selection outside results">Current selection is outside these results. Its identity stays visible below.</small>}
            <button type="button" disabled={!view.variantQuery && view.variantFilter === 'all'} onClick={() => updateView(previous => ({ ...previous, variantQuery: '', variantFilter: 'all' }))}>Clear saved variant filters</button>
            <label>Saved variants<select aria-label="Saved variants" value={selected?.id ?? ''} disabled={!variants.length} onChange={event => select(event.target.value)}>
              {!variants.length && <option value="">No variants yet</option>}
              {variantChoices.map(variant => <option key={variant.id} value={variant.id}>{variant.name} · {variant.status === 'active' ? 'Active' : variant.status === 'merged' ? 'Merged' : 'Discarded'} · {variant.id}</option>)}
            </select></label>
            {selected && <dl className="variants-meter-scope" aria-label="Selected saved variant identity">
              <div><dt>Project</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{project.name}</dd></div>
              <div><dt>Variant</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.name}</dd></div>
              <div><dt>Variant ID</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.id}</dd></div>
              <div><dt>Status</dt><dd>{selected.status === 'active' ? 'Active' : selected.status === 'merged' ? 'Merged' : 'Discarded'}</dd></div>
            </dl>}
          </section>
          <InactiveVariantRemovalDraft key={draftKey('inactive-removal')} project={project} variant={selected} disabled={commands.busy}
            onSave={request => run(request, 'Removing inactive variant…', 'Inactive variant removed. Checkpoints and snapshot assets retained.')} />
          {(!inactive || draft) && <form aria-label="Saved variant rename" onSubmit={event => {
            event.preventDefault(); if (!frame || renameRetired || commands.busy || !validVariantName(name) || name.trim() === selected?.name) return;
            void run({ action: 'rename', expectedProject: draft?.expectedProject ?? variantProjectFrame(project), expectedVariant: draft?.expectedVariant ?? frame, name: name.trim() }, 'Renaming variant…', 'Variant renamed.');
          }}>
            <label>Variant name<input maxLength={200} value={name} disabled={!frame || renameRetired || commands.busy} onFocus={() => { if (!draft) observeName(name); }} onChange={event => {
              if (!frame || renameRetired || commands.busy) return;
              if (draft) updateView(previous => ({ ...previous, nameDraft: { ...draft, value: event.target.value } })); else observeName(event.target.value);
            }} /></label>
            {renameTargetChanged && <small role="status" aria-label="Saved variant rename target changed">{frame
              ? 'The project or saved variant changed since you started this name. Reload the target to keep your proposal and observe the current variant.'
              : 'This saved variant is no longer active. Your proposed name is retained locally; this status change did not apply it. Cancel restores the saved name.'}</small>}
            <button type="submit" disabled={!frame || renameRetired || commands.busy || !validVariantName(name) || name.trim() === selected?.name}>Rename variant</button>
            <button type="button" disabled={!frame || commands.busy} onClick={() => observeName(name)}>Reload rename target</button>
            <button type="button" disabled={!draft || commands.busy} onClick={() => { if (!commands.busy) updateView(previous => ({ ...previous, nameDraft: undefined })); }}>Cancel variant rename</button>
            <small>Reload keeps your proposed name and observes the current saved variant again. Cancel restores its saved name.</small>
          </form>}
          <div hidden={inactive}>
          <VariantLyricsDraft key={draftKey('lyrics')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant lyrics…', 'Variant lyrics saved.')} />
          <VariantTempoDraft key={draftKey('tempo-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant tempo…', 'Variant tempo saved.')} />
          <VariantTempoNewDraft key={draftKey('tempo-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant tempo point…', 'Variant tempo point added.')} />
          <VariantTempoDeleteDraft key={draftKey('tempo-delete')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant tempo point…', 'Variant tempo point removed.')} />
          <VariantMeterDraft key={draftKey('meter-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant meter…', 'Variant meter saved.')} />
          <VariantMeterNewDraft key={draftKey('meter-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant meter point…', 'Variant meter point added.')} />
          <VariantMeterDeleteDraft key={draftKey('meter-delete')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant meter point…', 'Variant meter point removed.')} />
          <VariantProjectNameDraft key={draftKey('project-name')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant project name…', 'Variant project name saved.')} />
          <VariantSettingsDraft key={draftKey('settings')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant project settings…', 'Variant project settings saved.')} />
          <ListPropertyDraft key={draftKey('marker-name')} editor={RECORD_PROPERTY_EDITORS['edit-marker-name']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant marker name…', 'Variant marker name saved.')} />
          <ListPropertyDraft key={draftKey('marker-style')} editor={RECORD_PROPERTY_EDITORS['edit-marker-style']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant marker type and color…', 'Variant marker type and color saved.')} />
          <ListPropertyDraft key={draftKey('marker-range')} editor={RECORD_PROPERTY_EDITORS['edit-marker-range']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant marker start and end…', 'Variant marker start and end saved.')} />
          <VariantMarkerDeleteDraft key={draftKey('marker-delete')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant marker…', 'Variant marker removed.')} />
          <VariantMarkerNewDraft key={draftKey('marker-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant marker…', 'Variant marker added.')} />
          <ListPropertyDraft key={draftKey('section-name')} editor={RECORD_PROPERTY_EDITORS['edit-section-name']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant section name…', 'Variant section name saved.')} />
          <ListPropertyDraft key={draftKey('section-color')} editor={RECORD_PROPERTY_EDITORS['edit-section-color']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant section color…', 'Variant section color saved.')} />
          <ListPropertyDraft key={draftKey('section-range')} editor={RECORD_PROPERTY_EDITORS['edit-section-range']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant section start and end…', 'Variant section start and end saved.')} />
          <ListPropertyDraft key={draftKey('section-prompt')} editor={RECORD_PROPERTY_EDITORS['edit-section-prompt']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant section prompt…', 'Variant section prompt saved.')} />
          <ListPropertyDraft key={draftKey('section-energy')} editor={RECORD_PROPERTY_EDITORS['edit-section-energy']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant section energy…', 'Variant section energy saved.')} />
          <VariantSectionDeleteDraft key={draftKey('section-delete')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant section…', 'Variant section removed.')} />
          <VariantSectionNewDraft key={draftKey('section-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant section…', 'Variant section added.')} />
          {LIST_PROPERTY_EDITORS.map(editor => <ListPropertyDraft key={draftKey(editor.action.replace(/^edit-/, ''))} editor={editor} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, `Saving variant ${editor.noun}…`, `Variant ${editor.noun} saved.`)} />)}
          <VariantClipWarpMarkerDraft key={draftKey('clip-warp-marker')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant clip warp marker…', 'Variant clip warp marker saved.')} />
          <VariantTakeLaneNameDraft key={draftKey('take-lane-name')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant take lane name…', 'Variant take lane name saved.')} />
          <VariantTakeLaneActiveDraft key={draftKey('take-lane-active')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant take lane active state…', 'Variant take lane active state saved.')} />
          <VariantTakeLaneClipOrderDraft key={draftKey('take-lane-clip-order')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant take lane clip order…', 'Variant take lane clip order saved.')} />
          <VariantCompSegmentRangeDraft key={draftKey('comp-segment-range')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant audio comp range…', 'Variant audio comp range saved.')} />
          <VariantCompSegmentTakeLaneDraft key={draftKey('comp-segment-take-lane')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving variant audio comp take lane…', 'Variant audio comp take lane saved.')} />
          <VariantCompSegmentRemovalDraft key={draftKey('comp-segment-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant audio comp segment…', 'Variant audio comp segment removed.')} />
          <VariantCompSegmentCreationDraft key={draftKey('comp-segment-create')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant audio comp segment…', 'Variant audio comp segment added.')} />
          <VariantTakeLaneCreationDraft key={draftKey('take-lane-create')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant take lane…', 'Variant take lane added.')} />
          <VariantTakeLaneRemovalDraft key={draftKey('take-lane-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant take lane…', 'Variant take lane removed.')} />
          <VariantTrackCreationDraft key={draftKey('track-create')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant track…', 'Variant track added.')} />
          <VariantTrackRemovalDraft key={draftKey('track-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant track…', 'Variant track removed.')} />
          <VariantClipRemovalDraft key={draftKey('clip-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant clip…', 'Variant clip removed.')} />
          <VariantMidiClipCreationDraft key={draftKey('midi-clip-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant MIDI clip…', 'Variant MIDI clip added.')} />
          <VariantMidiNoteCreationDraft key={draftKey('midi-note-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant MIDI note…', 'Variant MIDI note added.')} />
          <VariantMidiPitchBendCreationDraft key={draftKey('midi-pitch-bend-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant MIDI pitch bend…', 'Variant MIDI pitch bend added.')} />
          <VariantMidiControlCreationDraft key={draftKey('midi-control-add')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant MIDI controller…', 'Variant MIDI controller added.')} />
          <VariantSamplerReverseEditDraft key={draftKey('sampler-reverse-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler base reverse…', 'Variant Sampler base reverse edited.')} />
          <VariantSamplerLoopEditDraft key={draftKey('sampler-loop-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler base loop…', 'Variant Sampler base loop edited.')} />
          <VariantSamplerRootNoteEditDraft key={draftKey('sampler-root-note-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler base root MIDI note…', 'Variant Sampler base root MIDI note edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-root-note-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-root-note']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone root MIDI note…', 'Variant Sampler key-zone root MIDI note edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-tune-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-tune']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone tuning…', 'Variant Sampler key-zone tuning edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-gain-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-gain']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone gain…', 'Variant Sampler key-zone gain edited.')} />
          <VariantDrumPadCreationDraft key={draftKey('drum-pad-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Assigning variant Drum Rack empty pad…', 'Variant Drum Rack pad assigned.')} />
          <VariantDrumLayerCreationDraft key={draftKey('drum-layer-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant Drum Rack velocity layer…', 'Variant Drum Rack velocity layer added.')} />
          <VariantDrumLayerSourceEditDraft key={draftKey('drum-layer-source-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting variant Drum Rack velocity-layer WAV…', 'Variant Drum Rack velocity-layer WAV selected.')} />
          <VariantDrumPadSourceEditDraft key={draftKey('drum-pad-source-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting variant Drum Rack pad base WAV…', 'Variant Drum Rack pad base WAV selected.')} />
          <VariantDrumPadRemovalDraft key={draftKey('drum-pad-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant Drum Rack pad…', 'Variant Drum Rack pad removed.')} />
          <DrumPadDraft key={draftKey('drum-pad-gain-edit')} editor={DRUM_PAD_EDITORS['edit-drum-pad-gain']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack pad gain…', 'Variant Drum Rack pad gain edited.')} />
          <DrumPadDraft key={draftKey('drum-pad-tune-edit')} editor={DRUM_PAD_EDITORS['edit-drum-pad-tune']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack pad tuning…', 'Variant Drum Rack pad tuning edited.')} />
          <DrumPadDraft key={draftKey('drum-pad-choke-edit')} editor={DRUM_PAD_EDITORS['edit-drum-pad-choke']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack pad choke group…', 'Variant Drum Rack pad choke group edited.')} />
          <DrumLayerDraft key={draftKey('drum-layer-gain-edit')} editor={DRUM_LAYER_EDITORS['edit-drum-layer-gain']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack velocity-layer gain…', 'Variant Drum Rack velocity-layer gain edited.')} />
          <VariantDrumLayerLevelTuneResetDraft key={draftKey('drum-layer-level-tune-reset')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Resetting variant Drum Rack velocity-layer level/tuning…', 'Variant Drum Rack velocity-layer level/tuning reset.')} />
          <VariantDrumLayerRemovalDraft key={draftKey('drum-layer-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant Drum Rack velocity layer…', 'Variant Drum Rack velocity layer removed.')} />
          <VariantDrumLayerBandEditDraft key={draftKey('drum-layer-band-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack velocity band…', 'Variant Drum Rack velocity band edited.')} />
          <DrumLayerDraft key={draftKey('drum-layer-name-edit')} editor={DRUM_LAYER_EDITORS['edit-drum-layer-name']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack velocity-layer name…', 'Variant Drum Rack velocity-layer name edited.')} />
          <DrumLayerDraft key={draftKey('drum-layer-tune-edit')} editor={DRUM_LAYER_EDITORS['edit-drum-layer-tune']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Drum Rack velocity-layer tuning…', 'Variant Drum Rack velocity-layer tuning edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-lower-velocity-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-lower-velocity']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone lower velocity…', 'Variant Sampler key-zone lower velocity edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-upper-velocity-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-upper-velocity']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone upper velocity…', 'Variant Sampler key-zone upper velocity edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-lower-key-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-lower-key']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone lower MIDI key…', 'Variant Sampler key-zone lower MIDI key edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-upper-key-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-upper-key']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone upper MIDI key…', 'Variant Sampler key-zone upper MIDI key edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-name-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-name']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone name…', 'Variant Sampler key-zone name edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-envelope-mode-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-envelope-mode']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone envelope mode…', 'Variant Sampler key-zone envelope mode edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-attack-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-attack']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone attack seconds…', 'Variant Sampler key-zone attack seconds edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-release-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-release']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone release seconds…', 'Variant Sampler key-zone release seconds edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-decay-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-decay']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone decay seconds…', 'Variant Sampler key-zone decay seconds edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-sustain-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-sustain']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone sustain level…', 'Variant Sampler key-zone sustain level edited.')} />
          <VariantSamplerZoneEnvelopeShapeResetEditDraft key={draftKey('sampler-zone-envelope-shape-reset')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Resetting variant Sampler key-zone envelope shape…', 'Variant Sampler key-zone envelope shape reset.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-reverse-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-reverse']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone reverse…', 'Variant Sampler key-zone reverse edited.')} />
          <SamplerZoneDraft key={draftKey('sampler-zone-loop-edit')} editor={SAMPLER_ZONE_EDITORS['edit-sampler-zone-loop']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone loop…', 'Variant Sampler key-zone loop edited.')} />
          <VariantSamplerZoneRegionEditDraft key={draftKey('sampler-zone-region-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone source region…', 'Variant Sampler key-zone source region edited.')} />
          <VariantSamplerZoneCrossfadeEditDraft key={draftKey('sampler-zone-crossfade-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler key-zone source crossfade…', 'Variant Sampler key-zone source crossfade edited.')} />
          <VariantSamplerRegionEditDraft key={draftKey('sampler-region-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler base source region…', 'Variant Sampler base source region edited.')} />
          <VariantSamplerCrossfadeEditDraft key={draftKey('sampler-crossfade-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant Sampler base source crossfade…', 'Variant Sampler base source crossfade edited.')} />
          <VariantSamplerZoneMoveEditDraft key={draftKey('sampler-zone-move')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving variant Sampler key zone…', 'Variant Sampler key zone moved.')} />
          <VariantSamplerZoneRemovalDraft key={draftKey('sampler-zone-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant Sampler key zone…', 'Variant Sampler key zone removed.')} />
          <VariantSamplerRegionResetDraft key={draftKey('sampler-region-reset')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Resetting variant Sampler base source range…', 'Variant Sampler base source range reset.')} />
          <VariantSamplerZoneRegionResetDraft key={draftKey('sampler-zone-region-reset')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Resetting variant Sampler key-zone source range…', 'Variant Sampler key-zone source range reset.')} />
          <VariantDeviceOwnerMoveDraft key={draftKey('device-owner-move')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving variant device to another owner…', 'Variant device owner moved.')} />
          <VariantBuiltinDeviceCreationDraft key={draftKey('builtin-device-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Creating variant built-in device…', 'Variant built-in device created.')} />
          <VariantDeviceRemovalDraft key={draftKey('device-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant recorded device…', 'Variant recorded device removed.')} />
          <VariantDeviceChainMoveDraft key={draftKey('device-chain-move')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Reordering variant device chain…', 'Variant device chain reordered.')} />
          <VariantDeviceParameterEditDraft key={draftKey('device-parameter-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant device parameter…', 'Variant device parameter edited.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-tail-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-tail']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable tail…', 'Variant SFX deliverable tail changed.')} />
          <VariantSfxDeliverableRemovalDraft key={draftKey('sfx-deliverable-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Deleting variant SFX deliverable…', 'Variant SFX deliverable deleted.')} />
        <VariantSfxDeliverableCreationDraft key={draftKey('sfx-deliverable-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding variant SFX deliverable…', 'Variant SFX deliverable added.')} />
          <VariantSfxDeliverableCustomLoopRangeEditDraft key={draftKey('sfx-deliverable-custom-loop-range-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable Custom loop range…', 'Variant SFX deliverable Custom loop range changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-loop-end-sample-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-loop-end-sample']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable Loop end frame…', 'Variant SFX deliverable Loop end frame changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-loop-start-sample-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-loop-start-sample']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable Loop start frame…', 'Variant SFX deliverable Loop start frame changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-seamless-loop-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-seamless-loop']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable Seamless loop…', 'Variant SFX deliverable Seamless loop changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-end-tick-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-end-tick']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable End tick…', 'Variant SFX deliverable End tick changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-start-tick-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-start-tick']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable Start tick…', 'Variant SFX deliverable Start tick changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-tags-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-tags']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable tags…', 'Variant SFX deliverable tags changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-seed-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-seed']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable seed…', 'Variant SFX deliverable seed changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-timing-range-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-timing-range']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable timing range…', 'Variant SFX deliverable timing range changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-gain-range-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-gain-range']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable gain range…', 'Variant SFX deliverable gain range changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-pitch-range-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-pitch-range']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable pitch range…', 'Variant SFX deliverable pitch range changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-naming-template-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-naming-template']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable naming template…', 'Variant SFX deliverable naming template changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-target-lufs-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-target-lufs']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable target loudness…', 'Variant SFX deliverable target loudness changed.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-move')} editor={MIDI_NOTE_GROUP_EDITORS['move-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving captured variant MIDI note group move…', 'Captured variant MIDI note group move saved.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-velocity-shift')} editor={MIDI_NOTE_GROUP_EDITORS['shift-midi-note-velocities']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving captured variant MIDI note velocity shift…', 'Captured variant MIDI note velocity shift saved.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-resize')} editor={MIDI_NOTE_GROUP_EDITORS['resize-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving captured variant MIDI note group resize…', 'Captured variant MIDI note group resize saved.')} />
          <VariantMidiNoteGroupPropertyDraft key={draftKey('midi-note-group-property')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Saving captured variant MIDI note group property…', 'Captured variant MIDI note group property saved.')} />
          <VariantAutomationPointLaneCopyDraft key={draftKey('automation-point-lane-copy')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Copying captured variant automation points to lane…', 'Captured variant automation point lane copy saved.')} />
          <VariantAutomationPointGroupScaleDraft key={draftKey('automation-point-group-scale')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Scaling captured variant automation points…', 'Captured variant automation point group scaling saved.')} />
          <VariantAutomationPointGroupDuplicationDraft key={draftKey('automation-point-group-duplication')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Duplicating captured variant automation points…', 'Captured variant automation point group duplication saved.')} />
          <VariantAutomationPointGroupPropertyDraft key={draftKey('automation-point-group-property')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing captured variant automation point group property…', 'Captured variant automation point group property saved.')} />
          <VariantAutomationPointGroupMoveDraft key={draftKey('automation-point-group-move')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving captured variant automation points…', 'Captured variant automation point movement saved.')} />
          <VariantAutomationPointGroupRemovalDraft key={draftKey('automation-point-group-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing captured variant automation points…', 'Captured variant automation points removed.')} />
          <VariantMidiNoteOffsetDuplicationDraft key={draftKey('midi-note-offset-duplication')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Duplicating captured variant MIDI notes…', 'Captured variant MIDI note offset duplication saved.')} />
          <VariantMidiEventGroupMoveDraft key={draftKey('midi-event-group-move')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving captured variant MIDI events…', 'Captured variant MIDI event group move saved.')} />
          <VariantMidiEventPhraseRemovalDraft key={draftKey('midi-event-phrase-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing captured variant MIDI events…', 'Captured variant MIDI events removed.')} />
          <VariantMidiNotePhraseRemovalDraft key={draftKey('midi-note-phrase-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing captured variant MIDI notes…', 'Captured variant MIDI notes removed.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-arpeggiation')} editor={MIDI_NOTE_GROUP_EDITORS['arpeggiate-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Arpeggiating captured variant MIDI notes…', 'Captured variant MIDI note arpeggiation saved.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-legato')} editor={MIDI_NOTE_GROUP_EDITORS['legato-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Applying legato to captured variant MIDI notes…', 'Captured variant MIDI note legato saved.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-humanization')} editor={MIDI_NOTE_GROUP_EDITORS['humanize-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Humanizing captured variant MIDI notes…', 'Captured variant MIDI notes humanized.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-transposition')} editor={MIDI_NOTE_GROUP_EDITORS['transpose-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Transposing captured variant MIDI notes…', 'Captured variant MIDI notes transposed.')} />
          <VariantMidiGrooveDraft key={draftKey('midi-groove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Applying captured variant Groove…', 'Captured variant Groove proposal saved.')} />
          <MidiNoteGroupDraft key={draftKey('midi-note-quantization')} editor={MIDI_NOTE_GROUP_EDITORS['quantize-midi-notes']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Quantizing captured variant MIDI notes…', 'Captured variant MIDI notes quantized.')} />
          <VariantMidiEventPhraseTransformDraft key={draftKey('midi-event-phrase-transform')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Transforming captured variant MIDI events…', 'Captured variant MIDI event phrase transformed.')} />
          <VariantMidiEventPhraseDuplicationDraft key={draftKey('midi-event-phrase-duplication')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Duplicating captured variant MIDI events…', 'Captured variant MIDI event phrase duplicated.')} />
          <VariantMidiNotePhraseDuplicationDraft key={draftKey('midi-note-phrase-duplication')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Duplicating captured variant MIDI notes…', 'Captured variant MIDI phrase duplicated.')} />
          <VariantAudioClipMidpointSplitDraft key={draftKey('audio-midpoint-split')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Splitting captured variant audio clip…', 'Captured variant audio midpoint split changed.')} />
          <VariantMidiClipMidpointSplitDraft key={draftKey('midi-midpoint-split')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Splitting captured variant MIDI clip…', 'Captured variant MIDI midpoint split changed.')} />
          <VariantClipTakeLaneAssignmentDraft key={draftKey('clip-take-assignment')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Assigning captured variant clip take…', 'Captured variant clip take assignment changed.')} />
          <VariantTakeLaneSelectionDraft key={draftKey('active-take-selection')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting captured variant active take…', 'Captured variant active take selection changed.')} />
          <VariantTrackArmedEditDraft key={draftKey('track-armed-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant saved Arm flag…', 'Captured variant saved Arm flag changed.')} />
          <VariantAudioCompPlaybackEditDraft key={draftKey('audio-comp-playback-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant audio comp playback…', 'Captured variant audio comp playback changed.')} />
          <VariantTrackSiblingEditDraft key={draftKey('track-sibling-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving captured variant track sibling order…', 'Captured variant track sibling order changed.')} />
          <VariantTrackParentEditDraft key={draftKey('track-parent-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Moving captured variant track parent…', 'Captured variant track parent changed.')} />
          <VariantTrackCollapsedEditDraft key={draftKey('track-collapsed-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant track collapse state…', 'Captured variant track collapse state changed.')} />
          <VariantTrackOutputEditDraft key={draftKey('track-output-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Routing captured variant track output…', 'Captured variant track output changed.')} />
          <VariantSidechainCreationDraft key={draftKey('sidechain-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding captured variant Compressor key…', 'Captured variant Compressor key added.')} />
          <VariantSidechainSourceEditDraft key={draftKey('sidechain-source-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant Compressor key source…', 'Captured variant Compressor key source changed.')} />
          <VariantSidechainRemovalDraft key={draftKey('sidechain-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing captured variant Compressor key…', 'Captured variant Compressor key removed.')} />
          <VariantSidechainEnabledEditDraft key={draftKey('sidechain-enabled-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant Compressor key enabled state…', 'Captured variant Compressor key enabled state changed.')} />
          <VariantReturnSendCreationDraft key={draftKey('return-send-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding captured variant return and send…', 'Captured variant return and send added.')} />
          <VariantSendDestinationEditDraft key={draftKey('send-destination-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing captured variant send destination…', 'Captured variant send destination changed.')} />
          <VariantSendCreationDraft key={draftKey('send-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Adding captured variant send…', 'Captured variant send added.')} />
          <VariantSendRemovalDraft key={draftKey('send-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing captured variant send…', 'Captured variant send removed.')} />
          <VariantSendEnabledEditDraft key={draftKey('send-enabled-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant send enabled state…', 'Variant send enabled state changed.')} />
          <VariantSendPreFaderEditDraft key={draftKey('send-pre-fader-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant send pre-fader…', 'Variant send pre-fader changed.')} />
          <VariantSendGainEditDraft key={draftKey('send-gain-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant send gain…', 'Variant send gain changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-export-format-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-export-format']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable export format…', 'Variant SFX deliverable export format changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-variant-count-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-variant-count']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Changing variant SFX deliverable variation count…', 'Variant SFX deliverable variation count changed.')} />
          <SfxDeliverableDraft key={draftKey('sfx-deliverable-name-edit')} editor={SFX_DELIVERABLE_EDITORS['edit-sfx-deliverable-name']} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Renaming variant SFX deliverable…', 'Variant SFX deliverable renamed.')} />
          <VariantSoundFontLibraryEditDraft key={draftKey('soundfont-library-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting variant SoundFont library…', 'Variant SoundFont library selected.')} />
          <VariantImportedSoundFontPresetEditDraft key={draftKey('imported-soundfont-preset-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting variant imported SoundFont preset…', 'Variant imported SoundFont preset selected.')} />
          <VariantSoundFontPresetEditDraft key={draftKey('soundfont-preset-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Selecting variant SoundFont preset…', 'Variant SoundFont preset selected.')} />
          <VariantDeviceBypassEditDraft key={draftKey('device-bypass-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant device bypass…', 'Variant device bypass edited.')} />
          <VariantAutomationLaneBypassEditDraft key={draftKey('automation-lane-bypass-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant automation lane bypass…', 'Variant automation lane bypass edited.')} />
          <VariantAutomationLaneRemovalDraft key={draftKey('automation-lane-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onRemove={request => run(request, 'Removing variant automation lane…', 'Variant automation lane removed.')} />
          <VariantAutomationLaneEditDraft key={draftKey('automation-lane-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant automation lane…', 'Variant automation lane edited.')} />
          <VariantAutomationLaneCreationDraft key={draftKey('automation-lane-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Creating variant automation lane…', 'Variant automation lane created.')} />
          <VariantAutomationPointCreationDraft key={draftKey('automation-point-creation')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Creating variant automation point…', 'Variant automation point created.')} />
          <VariantAutomationPointRemovalDraft key={draftKey('automation-point-removal')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant automation point…', 'Variant automation point removed.')} />
          <VariantAutomationPointEditDraft key={draftKey('automation-point-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant automation point…', 'Variant automation point edited.')} />
          <VariantMidiPitchBendEditDraft key={draftKey('midi-pitch-bend-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant MIDI pitch bend…', 'Variant MIDI pitch bend edited.')} />
          <VariantMidiControlEditDraft key={draftKey('midi-control-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant MIDI controller…', 'Variant MIDI controller edited.')} />
          <VariantMidiNoteEditDraft key={draftKey('midi-note-edit')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Editing variant MIDI note…', 'Variant MIDI note edited.')} />
          <VariantMidiPitchBendRemovalDraft key={draftKey('midi-pitch-bend-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant MIDI pitch bend…', 'Variant MIDI pitch bend removed.')} />
          <VariantMidiControlRemovalDraft key={draftKey('midi-control-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant MIDI controller…', 'Variant MIDI controller removed.')} />
          <VariantMidiNoteRemovalDraft key={draftKey('midi-note-remove')} project={project} variant={selected} review={review} disabled={commands.busy}
            onSave={request => run(request, 'Removing variant MIDI note…', 'Variant MIDI note removed.')} />
          </div>
        </div>
        <div className="variants-review">
          {inactive && selected ? openProjectIds.includes(project.id) ? <RetainedVariantInspectionView key={JSON.stringify([inspectionEpoch, project.id, project.createdAt, selected, Object.hasOwn(selected, 'snapshotAssetId')])} project={project} variant={selected} disabled={commands.busy} viewOwner={inspectionViewOwner} /> : <p>The project is no longer open. Reopen it before inspecting retained proposals.</p> : review ? <><h3>Comparison</h3><p className="variants-review-name">{selected?.name}</p>
            {lines.length ? <ul>{lines.map(line => <li key={line}>{line}</li>)}</ul> : hasSfxChanges ? <p>{sfxSummary[0].toUpperCase() + sfxSummary.slice(1)} changes are listed below.</p> : hasAutomationChanges ? <p>{automationSummary[0].toUpperCase() + automationSummary.slice(1)} changes are listed below.</p> : hasRoutingChanges ? <p>{routingSummary[0].toUpperCase() + routingSummary.slice(1)} changes are listed below.</p> : hasDeviceChanges ? <p>{deviceSummary[0].toUpperCase() + deviceSummary.slice(1)} changes are listed below.</p> : hasCompSegmentChanges ? <p>{compSegmentSummary[0].toUpperCase() + compSegmentSummary.slice(1)} changes are listed below.</p> : hasTakeLaneChanges ? <p>{takeLaneSummary[0].toUpperCase() + takeLaneSummary.slice(1)} changes are listed below.</p> : hasTimingChanges ? <p>{timingSummary[0].toUpperCase() + timingSummary.slice(1)} changes are listed below.</p> : hasSectionChanges ? <p>{sectionSummary[0].toUpperCase() + sectionSummary.slice(1)} changes are listed below.</p> : hasMarkerChanges ? <p>{hasTrackChanges && hasClipChanges ? 'Track, clip and marker' : hasTrackChanges ? 'Track and marker' : hasClipChanges ? 'Clip and marker' : 'Marker'} changes are listed below.</p> : hasTrackChanges && hasClipChanges ? <p>Track and clip changes are listed below.</p> : hasTrackChanges ? <p>Track changes are listed below.</p> : hasClipChanges ? <p>Clip changes are listed below.</p> : <p>No changes in the compared fields.</p>}
            {(['name', 'lyrics'] as const).map(field => {
              const values = review.comparison.textChanges?.[field];
              if (!values) return null;
              const label = field === 'name' ? 'Project name' : 'Lyrics';
              return <details key={field} className="variants-text-detail">
                <summary>{label} values</summary>
                {(['base', 'main', 'variant'] as const).map(side => <div key={side} className="variants-text-value">
                  <h4>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</h4>
                  <pre tabIndex={0} aria-label={`${label} ${side}`}>{values[side]}</pre>
                  {values[side] === '' && <small>Empty text</small>}
                </div>)}
              </details>;
            })}
            {review.comparison.settingsChanges && <details className="variants-text-detail variants-settings-detail">
              <summary>Project settings values</summary>
              <div className="variants-settings-list" tabIndex={0} aria-label="Captured project settings">
                {settingsFields.map(([field, label]) => <div key={field} className="variants-settings-field">
                  <h4>{label}</h4>
                  <dl>{(['base', 'main', 'variant'] as const).map(side => <div key={side}>
                    <dt>{side === 'base' ? 'Base' : side === 'main' ? 'Main' : 'Variant'}</dt>
                    <dd aria-label={`${label} ${side}`}>{settingValue(review.comparison.settingsChanges![side], field)}</dd>
                  </div>)}</dl>
                </div>)}
              </div>
            </details>}
            {HUMAN_VARIANT_ORDER_FIELDS.map(field => {
              const values = review.comparison.orderChanges?.[field];
              return values ? <VariantOrderDetail key={`${field}:${review.comparison.comparisonCapture.stateSha256}`} field={field} values={values} /> : null;
            })}
            {hasTrackChanges && <VariantTrackDetail key={`tracks:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.trackChanges!} />}
            {hasClipChanges && <VariantClipDetail key={`clips:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.clipChanges!} />}
            {hasTakeLaneChanges && <VariantTakeLaneDetail key={`takeLanes:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.takeLaneChanges!} />}
            {hasCompSegmentChanges && <VariantCompSegmentDetail key={`compSegments:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.compSegmentChanges!} />}
            {hasDeviceChanges && <VariantDeviceDetail key={`devices:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.deviceChanges!} />}
            {hasRoutingChanges && <VariantRoutingDetail key={`routing:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.routingChanges!} />}
            {hasAutomationChanges && <VariantAutomationDetail key={`automation:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.automationChanges!} />}
            {hasSfxChanges && <VariantSfxDetail key={`sfx:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.sfxChanges!} />}
            {hasMarkerChanges && <VariantMarkerDetail key={`markers:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.markerChanges!} />}
            {hasSectionChanges && <VariantSectionDetail key={`sections:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.sectionChanges!} />}
            {hasTimingChanges && <VariantTimingDetail key={`timing:${review.comparison.comparisonCapture.stateSha256}`} rows={review.comparison.timingChanges!} />}
            {conflicts.length > 0 && <><p className="warning">Conflicts: {conflicts.join(', ')}.</p><p className="warning">Whole-variant merge requires resolving conflicts. Clean changes can be chosen below.</p></>}
            {!reviewCurrent && <p className="warning">Project view changed. Compare again before merging.</p>}
          </> : <><h3>Review an alternate</h3><p>Choose an active variant and compare it to see changes in main and the alternate.</p></>}
          <SelectiveVariantMergeDraft key={draftKey('selective-merge')} project={project} variant={selected} review={review} disabled={commands.busy} onSave={request => run(request, 'Merging selected variant changes…', 'Selected variant changes merged. Compare again for remaining changes.')} />
          {!inactive && <>
          <div className="variants-actions">
            <button type="button" disabled={!frame || commands.busy} onClick={() => { if (frame) void run({ action: 'compare', expectedProject: variantProjectFrame(project), expectedVariant: frame }, 'Comparing variant…', 'Comparison ready.'); }}>Compare variant</button>
            <button type="button" className="primary" disabled={!frame || commands.busy || !reviewCurrent || Boolean(conflicts.length)} onClick={() => { if (reviewCurrent && review) void run({ action: 'merge', expectedProject: review.expectedProject, expectedVariant: review.expectedVariant, expectedComparison: review.comparison.comparisonCapture }, 'Merging variant…', 'Variant merged.'); }}>Merge reviewed variant</button>
            <button type="button" disabled={!frame || commands.busy} onClick={() => { if (frame) void run({ action: 'discard', expectedProject: variantProjectFrame(project), expectedVariant: frame }, 'Discarding variant…', 'Variant discarded.'); }}>Discard variant</button>
          </div>
          <small>Discard keeps this alternate available through Undo.</small></>}
        </div>
      </div>
      <p className="variants-status" role="status" aria-label="Variant action" aria-live="polite" aria-atomic="true" aria-busy={commands.busy}>{commands.status}</p>
    </section>
  </ModalDialog>;
}
