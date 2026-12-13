import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { captureRetainedVariantInspectionRequest, RetainedVariantInspectionRequestSchema, RetainedVariantInspectionResponseSchema, type RetainedVariantInspection, type RetainedVariantInspectionRequest } from '../common/retained-variant-inspection';
import { RetainedVariantInspectionDetails, RETAINED_INSPECTION_COLLECTIONS } from './RetainedVariantInspectionDetails';

type Props = { project: AIMuseProject; variant: Variant; disabled: boolean; viewOwner(variantId: string): object | undefined };
type View = { inspection: RetainedVariantInspection; mainJson: string; version: number };
type State = { seenMainJson: string; attempted: boolean; pending: boolean; outdated: boolean; message: string; view?: View };
type Owner = { parent: object; mainJson: string; variantId: string; version: number };
const detailArrays = ['trackChanges', 'clipChanges', 'takeLaneChanges', 'compSegmentChanges', 'deviceChanges', 'routingChanges', 'automationChanges', 'sfxChanges', 'markerChanges', 'sectionChanges', 'timingChanges'] as const;
const mainChanged = 'Main view changed. Refresh to capture a complete new comparison. Earlier inspection data has not been refreshed.';
const unknownReply = 'The inspection was not confirmed. Earlier inspection data has not been refreshed. Refresh to read the current retained proposal.';
const keyboard = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.stopPropagation();
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
};
function consistent(inspection: RetainedVariantInspection, request: RetainedVariantInspectionRequest, project: AIMuseProject): boolean {
  const record = inspection.record, expected = request.expectedVariant, checkpoint = Object.hasOwn(project.checkpoints, expected.baseCheckpointId) ? project.checkpoints[expected.baseCheckpointId] : undefined;
  if (!checkpoint || checkpoint.id !== expected.baseCheckpointId || JSON.stringify(record) !== JSON.stringify(expected) || Object.hasOwn(record, 'snapshotAssetId') !== Object.hasOwn(expected, 'snapshotAssetId')) return false;
  const main = inspection.main;
  if (main.projectId !== project.id || main.createdAt !== project.createdAt || main.revision !== project.revision || main.name !== project.name || main.updatedAt !== project.updatedAt) return false;
  if (inspection.base.projectId !== project.id || inspection.variant.projectId !== project.id || inspection.base.createdAt !== project.createdAt || inspection.variant.createdAt !== project.createdAt) return false;
  if (inspection.base.checkpointId !== expected.baseCheckpointId || inspection.base.assetId !== checkpoint.snapshotAssetId || inspection.variant.assetId !== (expected.snapshotAssetId ?? checkpoint.snapshotAssetId)) return false;
  if (inspection.variant.source !== (expected.snapshotAssetId === undefined ? 'base-fallback' : 'recorded-snapshot')) return false;
  const comparison = inspection.comparison, expectedKeys = RETAINED_INSPECTION_COLLECTIONS.map(([field]) => field).sort().join(',');
  if (Object.keys(comparison.changes).sort().join(',') !== expectedKeys || Object.keys(comparison.mainChanges).sort().join(',') !== expectedKeys) return false;
  if (!detailArrays.every(field => Array.isArray(comparison[field])) || !comparison.textChanges || !comparison.orderChanges) return false;
  for (const field of ['name', 'lyrics'] as const) {
    const flags = comparison.rootChanges[field];
    if ((flags.branchChanged || flags.mainChanged || flags.conflict) && !comparison.textChanges[field]) return false;
  }
  const settings = comparison.rootChanges.settings;
  if ((settings.branchChanged || settings.mainChanged || settings.conflict) && !comparison.settingsChanges) return false;
  for (const field of ['tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const) {
    const flags = comparison.rootChanges[field];
    if ((flags.branchChanged || flags.mainChanged || flags.conflict) && !comparison.orderChanges[field]) return false;
  }
  const names = comparison.textChanges.name;
  return !names || names.base === inspection.base.name && names.main === main.name && names.variant === inspection.variant.name;
}

/** Owns inspection only. Parent selection and all mutation commands have separate owners. */
export function RetainedVariantInspectionView({ project, variant, disabled, viewOwner }: Props) {
  const mainJson = JSON.stringify(project);
  const own = Object.hasOwn(project.variants, variant.id) ? project.variants[variant.id] : undefined;
  const eligible = Boolean(own && own.id === variant.id && JSON.stringify(own) === JSON.stringify(variant) && RetainedVariantInspectionRequestSchema.shape.expectedVariant.safeParse(variant).success);
  const [state, setState] = useState<State>(() => ({ seenMainJson: mainJson, attempted: false, pending: false, outdated: false, message: '' }));
  const mounted = useRef(true), request = useRef<Owner | undefined>(undefined), version = useRef(0);
  const latest = useRef({ mainJson, eligible, variantId: variant.id, viewOwner });
  if (state.seenMainJson !== mainJson) setState({ ...state, seenMainJson: mainJson, pending: false, outdated: state.outdated || Boolean(state.view), message: state.attempted ? mainChanged : '' });
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current = undefined; }; }, []);
  useLayoutEffect(() => {
    latest.current = { mainJson, eligible, variantId: variant.id, viewOwner };
    const owner = request.current;
    if (owner && (owner.mainJson !== mainJson || !eligible || owner.variantId !== variant.id || viewOwner(owner.variantId) !== owner.parent)) request.current = undefined;
  }, [mainJson, eligible, variant.id, viewOwner]);
  const owns = (owner: Owner) => {
    const current = latest.current;
    return mounted.current && request.current === owner && current.eligible && current.mainJson === owner.mainJson && current.variantId === owner.variantId && current.viewOwner(owner.variantId) === owner.parent;
  };
  const fail = (text: string) => setState(previous => ({ ...previous, pending: false, outdated: previous.outdated || Boolean(previous.view), message: text + (previous.view ? ' Earlier inspection data is shown and has not been refreshed.' : '') }));
  const read = async () => {
    const parent = viewOwner(variant.id);
    if (!mounted.current || request.current || disabled || !eligible || !parent) return;
    const owner = { parent, mainJson, variantId: variant.id, version: ++version.current };
    request.current = owner;
    setState(previous => ({ ...previous, pending: true, attempted: true, message: 'Reading retained snapshots for a historical comparison...' }));
    try {
      const packet = await captureRetainedVariantInspectionRequest(project, variant.id);
      if (!owns(owner)) return;
      const value = await window.aimuse.inspectRetainedVariant(packet);
      if (!owns(owner)) return;
      const response = RetainedVariantInspectionResponseSchema.parse(value);
      if (!response.ok) {
        fail(response.code === 'conflict' ? 'The project or retained proposal changed during inspection. Refresh to capture a complete new comparison.' : response.code === 'unavailable' ? 'The recorded snapshots are unavailable or invalid. Original data is preserved. Refresh after the source becomes available.' : 'The inspection request was not accepted. Refresh the current project and retained proposal before inspecting again.');
        return;
      }
      if (!consistent(response.inspection, packet, project)) throw new Error('Unavailable inspection response.');
      setState(previous => ({ ...previous, pending: false, outdated: false, message: 'Historical comparison ready. Main is shown at the recorded capture time.', view: { inspection: response.inspection, mainJson: owner.mainJson, version: owner.version } }));
    } catch { if (owns(owner)) fail(unknownReply); }
    finally {
      if (request.current === owner) { request.current = undefined; if (mounted.current) setState(previous => previous.pending ? { ...previous, pending: false } : previous); }
    }
  };
  if (!eligible) return <section aria-label="Retained inactive variant inspection"><p>This retained proposal is unavailable in the current project view.</p></section>;
  const view = state.view, pending = state.pending && state.seenMainJson === mainJson, outdated = Boolean(view && (state.outdated || view.mainJson !== mainJson));
  return <section className="retained-variant-inspection" aria-label="Retained inactive variant inspection" onKeyDown={keyboard}>
    <h3>Inspect a retained proposal</h3>
    <p>Inspect the saved Base and Variant snapshots for this {variant.status} record against Main captured for the inspection. Inspection is read-only.</p>
    <button type="button" aria-label={state.attempted ? 'Refresh retained inspection' : 'Inspect retained proposal'} aria-disabled={pending || disabled} aria-busy={pending} onClick={() => { void read(); }}>{state.attempted ? 'Refresh inspection' : 'Inspect retained proposal'}</button>
    {state.message && <p role="status" aria-label="Retained inspection status" aria-live="polite" aria-atomic="true">{state.message}</p>}
    {view && pending && <p role="note">Reading a new complete inspection. The displayed comparison remains the earlier capture.</p>}
    {outdated && <p className="retained-inspection-outdated" role="note" aria-label="Retained inspection outdated">Earlier inspection, outdated or unrefreshed. Refresh explicitly before treating this as a new comparison.</p>}
    {view && <RetainedVariantInspectionDetails key={view.version} inspection={view.inspection} />}
  </section>;
}
