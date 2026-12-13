import { useEffect, useRef, useState } from 'react';

interface CommandState { busy: boolean; status: string }
interface CommandScope { projectId: string; entityIds: Set<string>; commands: Map<string, CommandState> }
interface ProjectCommandState { scope: CommandScope; commands: Record<string, CommandState> }

// App ownership keeps unresolved entity commands alive across view remounts.
// Drafts stay with their fields; this registry adds no lease or replay behavior.
export function useProjectEntityCommands(projectId: string | undefined, entityIds: string[], label: string, openProjectIds: readonly string[] = projectId ? [projectId] : []) {
  const scopes = useRef(new Map<string, CommandScope>());
  const openProjects = useRef(new Set<string>()); openProjects.current = new Set(openProjectIds); if (projectId) openProjects.current.add(projectId);
  for (const [id, previous] of scopes.current) if (!openProjects.current.has(id) && ![...previous.commands.values()].some(command => command.busy)) scopes.current.delete(id);
  if (projectId && !scopes.current.has(projectId)) scopes.current.set(projectId, { projectId, entityIds: new Set(entityIds), commands: new Map() });
  const scope = projectId ? scopes.current.get(projectId) : undefined; if (scope) scope.entityIds = new Set(entityIds);
  const current = useRef({ projectId }); if (current.current.projectId !== projectId) current.current = { projectId };
  const attachment = current.current;
  const mounted = useRef(true);
  const [states, setStates] = useState(new Map<string, ProjectCommandState>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const publish = () => {
    if (!mounted.current || !scope) return;
    for (const [id, command] of scope.commands) if (!command.busy && !scope.entityIds.has(id)) scope.commands.delete(id);
    if (!openProjects.current.has(scope.projectId) && ![...scope.commands.values()].some(command => command.busy)) scopes.current.delete(scope.projectId);
    setStates(previous => {
      const next = new Map([...previous].filter(([id]) => scopes.current.has(id)));
      if (scopes.current.get(scope.projectId) === scope) next.set(scope.projectId, { scope, commands: Object.fromEntries([...scope.commands].map(([id, command]) => [id, { ...command }])) });
      return next;
    });
  };
  const submit = async (id: string, action: () => Promise<boolean>, failureStatus = `${label} edit was not confirmed. Check the current values before retrying.`) => {
    if (!scope || current.current !== attachment || !scope.entityIds.has(id) || scope.commands.get(id)?.busy) return false;
    const command = { busy: true, status: `Applying ${label.toLowerCase()} edit…` };
    scope.commands.set(id, command); publish();
    let accepted = false;
    try { accepted = await action(); }
    catch { accepted = false; }
    finally {
      command.busy = false;
      if (accepted) scope.commands.delete(id);
      else command.status = failureStatus;
      publish();
    }
    return accepted && mounted.current && current.current === attachment;
  };
  const state = projectId ? states.get(projectId) : undefined;
  const read = (id: string) => state?.scope === scope ? state?.commands[id] : undefined;
  return { submit, busy: (id: string) => read(id)?.busy ?? false, status: (id: string) => read(id)?.status ?? '', isPending: (id: string) => scope?.commands.get(id)?.busy ?? false };
}
