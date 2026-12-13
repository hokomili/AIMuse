import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AsyncJob } from '@aimuse/core';

type Filter = 'all' | AsyncJob['status'];
const PAGE_SIZE = 10;
const STATUSES: Record<AsyncJob['status'], string> = {
  queued: 'Queued', running: 'Running', 'waiting-for-user': 'Waiting for approval',
  completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
};

export function JobBrowser({ jobs, children, panelRef }: { jobs: AsyncJob[]; children(job: AsyncJob): ReactNode; panelRef: RefObject<HTMLDivElement | null> }) {
  const [view, setView] = useState<{ filter: Filter; page: number }>({ filter: 'all', page: 0 });
  const selectRef = useRef<HTMLSelectElement>(null); const focusedControl = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const panel = panelRef.current; if (!panel) return;
    const onFocus = (event: FocusEvent) => {
      // A disabled/removed control may leave the browser's body focused temporarily.
      if (event.target === document.body) return;
      const target = event.target;
      focusedControl.current = target instanceof HTMLElement && target !== panel && panel.contains(target) ? target : null;
    };
    const onPointer = (event: PointerEvent) => { if (!(event.target instanceof Node) || !panel.contains(event.target)) focusedControl.current = null; };
    document.addEventListener('focusin', onFocus, true); document.addEventListener('pointerdown', onPointer, true);
    return () => { document.removeEventListener('focusin', onFocus, true); document.removeEventListener('pointerdown', onPointer, true); };
  }, [panelRef]);
  useLayoutEffect(() => {
    const previous = focusedControl.current;
    if (previous && !previous.isConnected && document.activeElement === document.body) {
      focusedControl.current = null;
      (selectRef.current ?? panelRef.current)?.focus();
    }
  });
  if (!jobs.length) return null;
  const ordered = jobs.filter(job => view.filter === 'all' || job.status === view.filter).reverse();
  const page = Math.min(view.page, Math.max(0, Math.ceil(ordered.length / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  const waiting = jobs.filter(job => job.status === 'waiting-for-user').length;
  const filter = (value: Filter) => setView({ filter: value, page: 0 });
  return <>
    <div className="job-browser-controls">
      <label>Show <select ref={selectRef} aria-label="Job status" value={view.filter} onChange={event => filter(event.target.value as Filter)}>
        <option value="all">All jobs</option>
        {Object.entries(STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {waiting > 0 && <button className="job-waiting-shortcut" onClick={() => filter('waiting-for-user')}>Show waiting approvals ({waiting})</button>}
    </div>
    <div className="job-pages">
      <span role="status" aria-label="Job pages">{ordered.length ? `${start + 1}–${Math.min(start + PAGE_SIZE, ordered.length)} of ${ordered.length}` : '0 of 0'}</span>
      {ordered.length > PAGE_SIZE && <div>
        <button disabled={page === 0} onClick={() => setView({ ...view, page: page - 1 })} aria-label="Newer jobs">← Newer</button>
        <button disabled={start + PAGE_SIZE >= ordered.length} onClick={() => setView({ ...view, page: page + 1 })} aria-label="Older jobs">Older →</button>
      </div>}
    </div>
    {ordered.slice(start, start + PAGE_SIZE).map(children)}
    {!ordered.length && <p className="muted-copy">No jobs with this status.</p>}
  </>;
}
