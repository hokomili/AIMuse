import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AsyncJob } from '@aimuse/core';
import type { MediaRenderRequest, SfxPreviewSelection } from '../common/contracts';
import { HUMAN } from './editor-helpers';
import { hasExportSelection, type ExportSelection } from './audio-export-options';
import { useProjectInsertion } from './use-project-insertion';

const active = (job: AsyncJob) => ['queued', 'running', 'waiting-for-user'].includes(job.status);
const audition = (job: AsyncJob) => job.kind === 'render' && job.ownerActorId === HUMAN.id && (job.result as { action?: string } | undefined)?.action === 'audition';
const running = (jobs: AsyncJob[], id: string) => jobs.some(job => job.projectId === id && audition(job) && active(job));

export function useProjectMediaRender(projectId: string | undefined, openProjectIds: readonly string[], jobs: AsyncJob[]) {
  const command = useProjectInsertion(projectId, 'Media render', openProjectIds);
  const [admitted, setAdmitted] = useState(new Map<string, string>());
  const gate = useRef(new Map<string, string>());
  const latest = useRef({ projectId, openProjectIds, jobs });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => {
    latest.current = { projectId, openProjectIds, jobs };
    const retain = ([id, jobId]: [string, string]) => openProjectIds.includes(id) && !jobs.some(job => job.id === jobId && !active(job));
    gate.current = new Map([...gate.current].filter(retain));
    // Retire closed/terminal job scopes before another user action; admission's
    // synchronous gate and its rendered state must describe the same live jobs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAdmitted(previous => { const next = new Map([...previous].filter(retain)); return next.size === previous.size ? previous : next; });
  }, [projectId, openProjectIds, jobs]);
  const knownId = projectId ? admitted.get(projectId) : undefined;
  const knownJob = jobs.find(job => job.id === knownId);
  const awaitingObservation = Boolean(knownId && !knownJob);
  const rendering = Boolean(projectId && running(jobs, projectId));
  const busy = command.busy || awaitingObservation || rendering || Boolean(knownJob && active(knownJob));
  const submitRequest = async (request: MediaRenderRequest) => {
    if (!projectId || request.projectId !== projectId || latest.current.projectId !== projectId || gate.current.has(projectId) || running(latest.current.jobs, projectId)) return false;
    return command.submit(async () => {
      try {
        const { jobId } = await window.aimuse.renderProjectMedia(request);
        if (mounted.current && latest.current.openProjectIds.includes(projectId)) {
          gate.current.set(projectId, jobId);
          setAdmitted(previous => new Map([...previous, [projectId, jobId]]));
        }
        return { accepted: true, status: 'Render job requested. Check Jobs for progress and results.' };
      } catch (cause) {
        return { accepted: false, status: 'Render request failed: ' + (cause instanceof Error ? cause.message : String(cause)) + ' Check Jobs before choosing Render again.' };
      }
    }, 'Requesting media render…');
  };
  const submit = (selection?: ExportSelection, trackIds?: readonly string[]) => !projectId || (selection && !hasExportSelection(selection)) || (trackIds && !trackIds.length) ? Promise.resolve(false) : submitRequest({ projectId, ...(selection ? { startTick: selection.startTick, endTick: selection.endTick } : {}), ...(trackIds ? { trackIds: [...trackIds] } : {}) });
  const submitSfx = (sfx: SfxPreviewSelection) => !projectId ? Promise.resolve(false) : submitRequest({ projectId, sfx: structuredClone(sfx) });
  return { busy, awaitingObservation, submit, submitSfx, status: command.busy ? 'Requesting media render…' : awaitingObservation ? 'Render requested. Refresh to observe its job.' : rendering ? 'Rendering project media. Progress and Cancel are in Jobs.' : command.status };
}
