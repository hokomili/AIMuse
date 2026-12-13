import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AsyncJob } from '@aimuse/core';

type Decision = Parameters<typeof window.aimuse.resolveJob>[1];
type Action = 'resolve' | 'cancel';
interface JobActionState { subject: string; action: Action; pending: boolean; awaiting: boolean; refreshing: boolean; status: string }
interface JobActionRequest extends JobActionState { refreshSource?: AsyncJob }
const subject = (job: AsyncJob) => JSON.stringify([job.ownerActorId, job.projectId, job.kind, job.createdAt]);
const eligible = (job: AsyncJob, action: Action) => action === 'resolve' ? job.status === 'waiting-for-user' && Boolean(job.approval) : job.cancellable && ['queued', 'running', 'waiting-for-user'].includes(job.status);

export function useJobActions(jobs: AsyncJob[], refresh: () => Promise<unknown>) {
  const requests = useRef(new Map<string, JobActionRequest>());
  const latest = useRef({ jobs, refresh });
  const mounted = useRef(true);
  const [states, setStates] = useState(new Map<string, JobActionState>());
  const publish = useCallback(() => { if (mounted.current) setStates(new Map([...requests.current].map(([id, request]) => [id, { subject: request.subject, action: request.action, pending: request.pending, awaiting: request.awaiting, refreshing: request.refreshing, status: request.status }]))); }, []);
  useEffect(() => { const activeRequests = requests.current; mounted.current = true; return () => { mounted.current = false; activeRequests.clear(); }; }, []);
  useLayoutEffect(() => {
    latest.current = { jobs, refresh }; let changed = false;
    for (const [id, request] of requests.current) {
      const job = jobs.find(item => item.id === id);
      if (!job || subject(job) !== request.subject || !eligible(job, request.action) || (request.refreshing && job !== request.refreshSource)) { requests.current.delete(id); changed = true; }
    }
    // Retire requests against observed job state before another user action;
    // the synchronous gate and displayed status must agree across remounts.
    if (changed) publish();
  }, [jobs, refresh, publish]);
  const submit = async (jobId: string, action: Action, decision?: Decision) => {
    const job = latest.current.jobs.find(item => item.id === jobId); const previous = requests.current.get(jobId);
    if (!mounted.current || !job || !eligible(job, action) || previous?.pending || previous?.awaiting || previous?.refreshing) return;
    const request: JobActionRequest = { subject: subject(job), action, pending: true, awaiting: false, refreshing: false, status: action === 'resolve' ? 'Resolving approval…' : 'Cancelling job…' };
    requests.current.set(jobId, request); publish();
    const owns = () => mounted.current && requests.current.get(jobId) === request;
    try {
      if (action === 'resolve') await window.aimuse.resolveJob(jobId, decision!); else await window.aimuse.cancelJob(jobId);
      if (!owns()) return;
      request.pending = false; request.awaiting = true; request.status = 'Request sent. Refresh job status if it does not update.'; publish();
    } catch (cause) {
      if (!owns()) return;
      request.pending = false; request.status = 'Job action failed: ' + (cause instanceof Error ? cause.message : String(cause)) + ' Check job status before retrying.'; publish();
    }
  };
  const refreshJob = async (jobId: string) => {
    const request = requests.current.get(jobId); if (!mounted.current || !request || request.pending || request.refreshing) return;
    request.refreshing = true; request.refreshSource = latest.current.jobs.find(item => item.id === jobId); publish();
    try { await latest.current.refresh(); }
    catch (cause) { if (mounted.current && requests.current.get(jobId) === request) request.status = 'Job status refresh failed: ' + (cause instanceof Error ? cause.message : String(cause)); }
    finally { if (mounted.current && requests.current.get(jobId) === request) { request.refreshing = false; publish(); } }
  };
  const state = (job: AsyncJob) => { const value = states.get(job.id); return value?.subject === subject(job) && eligible(job, value.action) ? value : undefined; };
  return { resolve: (jobId: string, decision: Decision) => submit(jobId, 'resolve', decision), cancel: (jobId: string) => submit(jobId, 'cancel'), refresh: refreshJob, busy: (job: AsyncJob) => { const value = state(job); return Boolean(value && (value.pending || value.awaiting || value.refreshing)); }, refreshing: (job: AsyncJob) => state(job)?.refreshing ?? false, status: (job: AsyncJob) => { const value = state(job); return value?.refreshing ? 'Refreshing job status…' : value?.status ?? ''; }, canRefresh: (job: AsyncJob) => { const value = state(job); return Boolean(value && !value.pending); } };
}
