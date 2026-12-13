import { useEffect, useRef, useState } from 'react';

interface InsertionScope { projectId: string; pending: boolean }
interface InsertionState { scope: InsertionScope; busy: boolean; status: string }
interface InsertionOutcome { accepted: boolean; status?: string }

export function useProjectInsertion(projectId: string | undefined, label: string, openProjectIds: readonly string[] = projectId ? [projectId] : []) {
  const scopes = useRef(new Map<string, InsertionScope>());
  const openProjects = useRef(new Set<string>()); openProjects.current = new Set(openProjectIds); if (projectId) openProjects.current.add(projectId);
  for (const [id, previous] of scopes.current) if (!previous.pending && !openProjects.current.has(id)) scopes.current.delete(id);
  if (projectId && !scopes.current.has(projectId)) scopes.current.set(projectId, { projectId, pending: false });
  const scope = projectId ? scopes.current.get(projectId) : undefined;
  const current = useRef({ projectId }); if (current.current.projectId !== projectId) current.current = { projectId };
  const attachment = current.current;
  const mounted = useRef(true);
  const [states, setStates] = useState(new Map<string, InsertionState>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const isCurrentAttachment = () => mounted.current && current.current === attachment;
  const publish = (busy: boolean, status: string) => {
    if (!mounted.current || !scope) return;
    if (!scope.pending && !openProjects.current.has(scope.projectId)) scopes.current.delete(scope.projectId);
    setStates(previous => {
      const next = new Map([...previous].filter(([id]) => scopes.current.has(id)));
      if (scopes.current.get(scope.projectId) === scope) next.set(scope.projectId, { scope, busy, status });
      return next;
    });
  };
  const submit = async (action: () => Promise<boolean | InsertionOutcome>, pendingStatus = `Adding ${label}…`) => {
    if (!scope || scope.pending || current.current !== attachment) return false;
    scope.pending = true; publish(true, pendingStatus);
    let accepted = false; let settledStatus: string | undefined;
    try { const outcome = await action(); accepted = typeof outcome === 'boolean' ? outcome : outcome.accepted; if (typeof outcome !== 'boolean') settledStatus = outcome.status; }
    catch { accepted = false; }
    finally { scope.pending = false; publish(false, settledStatus ?? (accepted ? '' : `${label} was not added. Retry from the current selection.`)); }
    // Pending ownership follows the open project. Success navigation belongs only
    // to the attachment that initiated the action, even after a project round trip.
    return accepted && isCurrentAttachment();
  };
  const state = projectId ? states.get(projectId) : undefined;
  return { busy: state?.scope === scope ? state?.busy ?? false : false, status: state?.scope === scope ? state?.status ?? '' : '', submit, isCurrentAttachment };
}
