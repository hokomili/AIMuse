import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectKind, ProjectTransaction } from '@aimuse/core';
import type { EngineStatus, NewProjectOptions, WorkspaceEvent, WorkspaceSnapshot } from '../common/contracts';
import { rebaseUiTransaction, type UiEditOptions } from './editor-helpers';

export interface WorkspaceController {
  snapshot?: WorkspaceSnapshot;
  loading: boolean;
  error?: string;
  audioStatus?: EngineStatus['audio'];
  audioStatusPending: boolean;
  audioStatusError?: string;
  refreshAudioStatus(): Promise<void>;
  projectCreationPending: boolean;
  projectCreationNeedsRefresh: boolean;
  projectCreationError?: string;
  projectActivationPendingId?: string;
  projectActivationFailure?: { projectId: string; message: string };
  projectOpenPending: boolean;
  projectOpenStatus: string;
  toast?: { id: number; tone: 'normal' | 'success' | 'warning'; message: string };
  refresh(options?: { background?: boolean }): Promise<void>;
  createProject(kind: ProjectKind, name?: string): Promise<boolean>;
  clearProjectCreationError(): void;
  refreshCreatedProject(): Promise<boolean>;
  activateProject(projectId: string): Promise<boolean>;
  openProjects(): Promise<boolean>;
  apply(transaction: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  notify(message: string, tone?: 'normal' | 'success' | 'warning'): void;
}

interface WorkspaceReadObservation {
  fullObservation: number;
  transport?: WorkspaceSnapshot['transport'];
  jobs: Map<string, WorkspaceSnapshot['jobs'][number]>;
}

export function useWorkspace(): WorkspaceController {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [audioStatus, setAudioStatus] = useState<EngineStatus['audio']>();
  const [audioStatusPending, setAudioStatusPending] = useState(false);
  const [audioStatusError, setAudioStatusError] = useState<string>();
  const audioRequest = useRef<object | undefined>(undefined);
  const audioInitialRequested = useRef(false);
  const workspaceRequest = useRef<object | undefined>(undefined);
  const workspaceInitialRequested = useRef(false);
  const fullObservation = useRef(0);
  const latestFullSnapshot = useRef<WorkspaceSnapshot | undefined>(undefined);
  const workspaceReads = useRef(new Set<WorkspaceReadObservation>());
  const [projectCreationPending, setProjectCreationPending] = useState(false);
  const [projectCreationNeedsRefresh, setProjectCreationNeedsRefresh] = useState(false);
  const [projectCreationError, setProjectCreationError] = useState<string>();
  const creationPending = useRef(false);
  const creationNeedsRefresh = useRef(false);
  const activationPending = useRef(false);
  const [projectActivationPendingId, setProjectActivationPendingId] = useState<string>();
  const [projectActivationFailure, setProjectActivationFailure] = useState<WorkspaceController['projectActivationFailure']>();
  const openPending = useRef(false);
  const [projectOpenPending, setProjectOpenPending] = useState(false);
  const [projectOpenStatus, setProjectOpenStatus] = useState('');
  const [toast, setToast] = useState<WorkspaceController['toast']>();
  const toastId = useRef(0);
  const applyTail = useRef<Promise<void>>(Promise.resolve());
  const currentAttachment = useRef({ projectId: snapshot?.activeProject?.id });
  if (currentAttachment.current.projectId !== snapshot?.activeProject?.id) currentAttachment.current = { projectId: snapshot?.activeProject?.id };
  const mounted = useRef(true);

  const refreshAudioStatus = useCallback(async () => {
    if (!mounted.current || audioRequest.current) return;
    const request = audioRequest.current = {};
    const isCurrent = () => mounted.current && audioRequest.current === request;
    setAudioStatusPending(true); setAudioStatusError(undefined);
    try {
      const observed = await window.aimuse.getEngineStatus();
      if (isCurrent()) setAudioStatus(observed.audio);
    } catch (cause) {
      if (isCurrent()) setAudioStatusError(`Audio status check failed: ${cause instanceof Error ? cause.message : String(cause)} Choose Check audio engine status to try again.`);
    } finally {
      if (isCurrent()) { audioRequest.current = undefined; setAudioStatusPending(false); }
    }
  }, []);

  const publishSnapshot = useCallback((next: WorkspaceSnapshot | ((current?: WorkspaceSnapshot) => WorkspaceSnapshot | undefined)) => {
    setSnapshot((current) => {
      const value = typeof next === 'function' ? next(current) : next;
      return value;
    });
  }, []);

  const publishFullSnapshot = useCallback((next: WorkspaceSnapshot) => {
    if (!mounted.current) return;
    fullObservation.current++;
    latestFullSnapshot.current = next;
    workspaceReads.current.clear();
    workspaceRequest.current = undefined;
    publishSnapshot(next); setError(undefined); setLoading(false);
  }, [publishSnapshot]);

  const beginWorkspaceRead = useCallback(() => {
    const read: WorkspaceReadObservation = { fullObservation: fullObservation.current, jobs: new Map() };
    workspaceReads.current.add(read);
    return read;
  }, []);

  const publishReadSnapshot = useCallback((read: WorkspaceReadObservation, observed: WorkspaceSnapshot) => {
    if (fullObservation.current !== read.fullObservation) return;
    // Only events received after this read began can replace its captured fields.
    // Full observations retire these buffers; no event history survives a read.
    const next = {
      ...observed,
      transport: read.transport ?? observed.transport,
      jobs: [...observed.jobs.filter((job) => !read.jobs.has(job.id)), ...read.jobs.values()],
    };
    publishFullSnapshot(next);
    return next;
  }, [publishFullSnapshot]);

  const notify = useCallback((message: string, tone: 'normal' | 'success' | 'warning' = 'normal') => {
    const id = ++toastId.current;
    setToast({ id, tone, message });
    window.setTimeout(() => setToast((current) => current?.id === id ? undefined : current), 3_800);
  }, []);

  const refresh = useCallback(async (options?: { background?: boolean }) => {
    if (!mounted.current) return;
    if (workspaceRequest.current) { if (options?.background) throw new Error('Workspace observation is already pending.'); return; }
    const request = beginWorkspaceRead(); workspaceRequest.current = request;
    const isCurrent = () => mounted.current && workspaceRequest.current === request;
    if (!options?.background) { setLoading(true); setError(undefined); }
    try {
      const observed = await window.aimuse.bootstrap();
      if (isCurrent()) publishReadSnapshot(request, observed);
    } catch (cause) {
      if (isCurrent()) { if (options?.background) throw cause; setError(cause instanceof Error ? cause.message : String(cause)); }
    } finally {
      workspaceReads.current.delete(request);
      if (isCurrent()) { workspaceRequest.current = undefined; if (!options?.background) setLoading(false); }
    }
  }, [beginWorkspaceRead, publishReadSnapshot]);

  const activateProject = useCallback(async (projectId: string) => {
    if (!mounted.current || activationPending.current) return false;
    const attachment = currentAttachment.current;
    activationPending.current = true; setProjectActivationPendingId(projectId); setProjectActivationFailure(undefined);
    try {
      // Workspace events own observation; the IPC response can already be stale.
      await window.aimuse.activateProject(projectId);
      return mounted.current;
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      if (mounted.current) {
        setProjectActivationFailure({ projectId, message: `Project activation failed: ${reason} Choose the project tab to try again.` });
        if (currentAttachment.current === attachment) notify(reason, 'warning');
      }
      return false;
    } finally {
      activationPending.current = false; if (mounted.current) setProjectActivationPendingId(undefined);
    }
  }, [notify]);

  const openProjects = useCallback(async () => {
    if (!mounted.current || openPending.current) return false;
    const attachment = currentAttachment.current;
    openPending.current = true; setProjectOpenPending(true); setProjectOpenStatus('Opening projects…');
    const warn = (message: string) => { if (currentAttachment.current === attachment) notify(message, 'warning'); };
    try {
      const result = await window.aimuse.openProjects();
      if (!mounted.current) return false;
      if (result.warnings.length) {
        const reason = result.warnings.join(' ');
        const outcome = result.opened.length ? `Opened ${result.opened.length} project${result.opened.length === 1 ? '' : 's'} with warnings:` : 'No project was opened:';
        setProjectOpenStatus(`${outcome} ${reason} Choose Open project to try again.`); warn(reason);
      } else setProjectOpenStatus(''); // The existing empty result also represents dialog cancellation.
      return result.opened.length > 0;
    } catch (cause) {
      if (mounted.current) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        setProjectOpenStatus(`Project open request failed: ${reason} Choose Open project to try again.`); warn(reason);
      }
      return false;
    } finally {
      openPending.current = false; if (mounted.current) setProjectOpenPending(false);
    }
  }, [notify]);

  useEffect(() => {
    mounted.current = true;
    if (!workspaceInitialRequested.current) { workspaceInitialRequested.current = true; void refresh(); }
    const removeEvent = window.aimuse.onEvent((event: WorkspaceEvent) => {
      if (event.type === 'workspace') publishFullSnapshot(event.snapshot);
      else if (event.type === 'audio-status') {
        audioRequest.current = undefined; setAudioStatusPending(false); setAudioStatusError(undefined); setAudioStatus(event.status);
      }
      else if (event.type === 'transport') {
        for (const read of workspaceReads.current) read.transport = event.state;
        publishSnapshot((current) => current ? { ...current, transport: event.state } : current);
      }
      else if (event.type === 'job') {
        for (const read of workspaceReads.current) { read.jobs.delete(event.job.id); read.jobs.set(event.job.id, event.job); }
        publishSnapshot((current) => current ? {
          ...current,
          jobs: [...current.jobs.filter((job) => job.id !== event.job.id), event.job],
        } : current);
      }
    });
    const removeNewProject = window.aimuse.onNewProjectRequested((kind) => {
      void createProjectInternal(kind ?? 'song');
    });
    if (!audioInitialRequested.current) { audioInitialRequested.current = true; void refreshAudioStatus(); }
    return () => { mounted.current = false; removeEvent(); removeNewProject(); };
  // The preload listeners should be installed exactly once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const observeCreatedProject = useCallback(async () => {
    const read = beginWorkspaceRead();
    const accepted = () => { creationNeedsRefresh.current = false; setProjectCreationNeedsRefresh(false); setProjectCreationError(undefined); return true; };
    try {
      const latest = await window.aimuse.bootstrap();
      if (!mounted.current) return false;
      publishReadSnapshot(read, latest);
      return accepted();
    } catch (cause) {
      if (mounted.current) {
        if (fullObservation.current !== read.fullObservation) return accepted();
        const reason = cause instanceof Error ? cause.message : String(cause);
        const message = `Project was created, but workspace could not be refreshed: ${reason} Choose Refresh workspace before creating another project.`;
        setProjectCreationError(message); notify(message, 'warning');
      }
      return false;
    } finally { workspaceReads.current.delete(read); }
  }, [beginWorkspaceRead, notify, publishReadSnapshot]);

  const createProjectInternal = useCallback(async (kind: ProjectKind, name?: string) => {
    if (!mounted.current || creationPending.current || creationNeedsRefresh.current) return false;
    creationPending.current = true; setProjectCreationPending(true); setProjectCreationError(undefined);
    const options: NewProjectOptions = { kind, name, sampleRate: 48_000, bpm: kind === 'song' ? 120 : 100 };
    try {
      await window.aimuse.newProject(options);
      if (!mounted.current) return false;
      creationNeedsRefresh.current = true; setProjectCreationNeedsRefresh(true);
      if (await observeCreatedProject()) notify(`${kind === 'song' ? 'Song' : 'SFX project'} created`, 'success');
      return mounted.current;
    } catch (cause) {
      if (mounted.current) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        setProjectCreationError(`Project was not created: ${reason} Choose Create project to try again.`); notify(reason, 'warning');
      }
      return false;
    } finally {
      creationPending.current = false; if (mounted.current) setProjectCreationPending(false);
    }
  }, [notify, observeCreatedProject]);

  const clearProjectCreationError = useCallback(() => { if (!creationPending.current && !creationNeedsRefresh.current) setProjectCreationError(undefined); }, []);

  const refreshCreatedProject = useCallback(async () => {
    if (!mounted.current || creationPending.current || !creationNeedsRefresh.current) return false;
    creationPending.current = true; setProjectCreationPending(true);
    try { return await observeCreatedProject(); }
    finally { creationPending.current = false; if (mounted.current) setProjectCreationPending(false); }
  }, [observeCreatedProject]);

  const apply = useCallback(async (transaction: ProjectTransaction, options?: UiEditOptions) => {
    const attachment = currentAttachment.current;
    const notifyFailure = (message: string) => {
      if (mounted.current && currentAttachment.current === attachment && attachment.projectId === transaction.projectId) notify(message, 'warning');
    };
    const run = applyTail.current.then(async () => {
      const read = beginWorkspaceRead();
      try {
        // IPC responses and workspace events travel independently. Observe once
        // at the head of the local queue so a fast second gesture cannot reuse
        // the first gesture's stale expectedRevision value. Derived edits and long
        // gestures retain their initial guard and reject concurrent changes instead.
        const latest = await window.aimuse.bootstrap();
        const observed = publishReadSnapshot(read, latest) ?? latestFullSnapshot.current;
        const project = observed?.activeProject?.id === transaction.projectId ? observed.activeProject : undefined;
        const result = await window.aimuse.applyTransaction(project && !options?.preserveRevisions ? rebaseUiTransaction(transaction, project) : transaction);
        if (result.status !== 'committed' && result.status !== 'duplicate') {
          notifyFailure(result.message ?? `Edit was not committed (${result.status}).`);
          return false;
        }
        return true;
      } catch (cause) {
        notifyFailure(cause instanceof Error ? cause.message : String(cause));
        return false;
      } finally { workspaceReads.current.delete(read); }
    });
    applyTail.current = run.then(() => undefined, () => undefined);
    return run;
  }, [beginWorkspaceRead, notify, publishReadSnapshot]);

  return { snapshot, loading, error, audioStatus, audioStatusPending, audioStatusError, refreshAudioStatus, projectCreationPending, projectCreationNeedsRefresh, projectCreationError, projectActivationPendingId, projectActivationFailure, projectOpenPending, projectOpenStatus, toast, refresh, createProject: createProjectInternal, clearProjectCreationError, refreshCreatedProject, activateProject, openProjects, apply, notify };
}
