import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { ActiveVariantRenderRequestSchema, ActiveVariantRenderResponseSchema } from '../common/active-variant-render';
import { currentVariantReview, type VariantReview } from './variant-dialog-model';

export function ActiveVariantRenderAction({ project, variant, review, observation, disabled, viewOwner }: {
  project: AIMuseProject; variant: Variant; review: VariantReview; observation: { mainJson: string; projectName: string; record: Variant; ownSnapshot: boolean }; disabled: boolean; viewOwner(id: string): object | undefined;
}) {
  const [observed] = useState(() => ({
    projectId: review.expectedProject.projectId, createdAt: review.expectedProject.createdAt, projectName: observation.projectName, mainJson: observation.mainJson,
    variant: structuredClone(observation.record), variantJson: JSON.stringify(observation.record), ownSnapshot: observation.ownSnapshot,
    comparison: structuredClone(review.comparison.comparisonCapture), comparisonJson: JSON.stringify(review.comparison.comparisonCapture), review,
  }));
  const mounted = useRef(true), pending = useRef<object | undefined>(undefined), attempted = useRef(false);
  const latest = useRef({ project, variant, review, disabled, viewOwner });
  const [state, setState] = useState<{ pending: boolean; attempted: boolean; message: string; jobId?: string }>({ pending: false, attempted: false, message: '' });
  useLayoutEffect(() => { latest.current = { project, variant, review, disabled, viewOwner }; }, [project, variant, review, disabled, viewOwner]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; pending.current = undefined; }; }, []);
  const sameRecord = () => {
    const value = latest.current, original = observed;
    return value.project.id === original.projectId && value.project.createdAt === original.createdAt
      && JSON.stringify(value.variant) === original.variantJson && Object.hasOwn(value.variant, 'snapshotAssetId') === original.ownSnapshot;
  };
  const current = () => {
    const value = latest.current, original = observed;
    return sameRecord() && value.review === original.review && currentVariantReview(value.review, value.project, value.variant)
      && JSON.stringify(value.project) === original.mainJson && JSON.stringify(value.review.comparison.comparisonCapture) === original.comparisonJson;
  };
  const start = async () => {
    const original = observed, value = latest.current, owner = value.viewOwner(original.variant.id);
    if (!mounted.current || !owner || value.disabled || pending.current || attempted.current || !current()) return;
    const request = ActiveVariantRenderRequestSchema.safeParse({
      expectedProject: value.review.expectedProject, expectedVariant: original.variant, expectedComparison: original.comparison,
    });
    if (!request.success) { setState({ pending: false, attempted: false, message: 'This comparison is unavailable for rendering. Compare the current active variant again.' }); return; }
    const attempt = {}; pending.current = attempt; attempted.current = true;
    setState({ pending: true, attempted: true, message: 'Requesting the compared variant render…' });
    const owns = () => mounted.current && pending.current === attempt && sameRecord() && latest.current.viewOwner(original.variant.id) === owner;
    try {
      const raw = await window.aimuse.renderActiveVariant(request.data);
      if (!owns()) return;
      const response = ActiveVariantRenderResponseSchema.safeParse(raw);
      if (!response.success) {
        setState({ pending: false, attempted: true, message: 'The render request was not confirmed. Check Jobs before comparing again for a new deliberate render.' }); return;
      }
      if (response.data.ok) {
        setState({ pending: false, attempted: true, jobId: response.data.jobId, message: 'Render request accepted. Review this job in Jobs. Media is added only if its captured comparison remains current; listening is a separate explicit Media action.' });
      } else {
        const message = response.data.code === 'conflict'
          ? 'The project, active variant or comparison changed. Compare again before a new deliberate render.'
          : response.data.code === 'invalid'
            ? 'This comparison could not request a render. Compare the current active variant again.'
            : 'The render request was not confirmed as available. Check Jobs before comparing again for a new deliberate render.';
        setState({ pending: false, attempted: true, message });
      }
    } catch {
      if (owns()) setState({ pending: false, attempted: true, message: 'The render request was not confirmed. Check Jobs before comparing again for a new deliberate render.' });
    } finally { if (pending.current === attempt) pending.current = undefined; }
  };
  const isCurrent = review === observed.review && currentVariantReview(review, project, variant) && JSON.stringify(project) === observed.mainJson
    && JSON.stringify(variant) === observed.variantJson && Object.hasOwn(variant, 'snapshotAssetId') === observed.ownSnapshot
    && JSON.stringify(review.comparison.comparisonCapture) === observed.comparisonJson;
  return <section className="active-variant-render-action" aria-label="Compared variant render" aria-busy={state.pending}>
    <h3>Render compared variant to Media</h3>
    <p className="variant-render-literal"><strong>{observed.variant.name}</strong> · active proposal for <strong>{observed.projectName}</strong></p>
    <p>Creates a managed WAV and a job, then adds one Media asset to the owning Main with ordinary history and Undo. It renders the full compared proposal mix from tick 0 through its normal end and tail, using the proposal settings, routing and master fader.</p>
    <p>Changing Main, the proposal or its sources before registration can leave the WAV unregistered. Rendering does not start playback or insert arrangement clips. Listen later with an explicit Media Preview.</p>
    {!isCurrent && <p role="note">This comparison is no longer current. Compare the active variant again before a new render.</p>}
    <button type="button" aria-disabled={disabled || !isCurrent || state.pending || state.attempted}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault(); } }}
      onClick={event => { if (event.detail <= 1) void start(); }}>Render compared variant to Media</button>
    <p role="status" aria-label="Variant render request" aria-live="polite">{state.message}</p>
    {state.jobId && <p className="variant-render-literal">Reported job: <code>{state.jobId}</code></p>}
    {state.attempted && !state.pending && <small>Compare again to start another deliberate render. Existing job effects remain in Jobs and any added asset remains in Media.</small>}
  </section>;
}
