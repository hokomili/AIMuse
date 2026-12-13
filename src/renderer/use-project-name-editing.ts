import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import type { WorkspaceSnapshot } from '../common/contracts';
import { transaction, type UiEditOptions } from './editor-helpers';
import type { useProjectEntityCommands } from './use-project-entity-commands';

interface Draft { value: string; base: string; dirty: boolean; retry: boolean; status: string }
interface Scope { id: string; currentName: string; draft: Draft; focusName?: string; pending?: object }
const clean = (name: string, status = ''): Draft => ({ value: name, base: name, dirty: false, retry: false, status });

export function useProjectNameEditing(project: AIMuseProject | undefined, tabs: WorkspaceSnapshot['projects'], commands: ReturnType<typeof useProjectEntityCommands>, onApply: (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>) {
  const scopes = useRef(new Map<string, Scope>());
  const observed = new Map(tabs.map(tab => [tab.id, tab.name]));
  if (project) observed.set(project.id, project.name);
  // Closed drafts retire immediately. The command registry retains its existing
  // pending gate; an old result cannot replace a freshly reopened draft scope.
  for (const [id, entry] of scopes.current) {
    const name = observed.get(id);
    if (name === undefined) { scopes.current.delete(id); continue; }
    if (entry.currentName !== name) {
      entry.currentName = name;
      if (!entry.pending && (!entry.draft.dirty || entry.draft.value.trim() === name)) entry.draft = clean(name, entry.draft.dirty ? 'Current project name matches your draft.' : entry.draft.status);
    }
  }
  if (project && !scopes.current.has(project.id)) scopes.current.set(project.id, { id: project.id, currentName: project.name, draft: clean(project.name) });
  const scope = project ? scopes.current.get(project.id) : undefined;
  const currentScope = useRef(scope); currentScope.current = scope;
  const mounted = useRef(true); const [, update] = useState(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const publish = () => { if (mounted.current) update(value => value + 1); };
  const isCurrent = () => mounted.current && scope && currentScope.current === scope && scopes.current.get(scope.id) === scope;
  const busy = Boolean(scope && (scope.pending || commands.busy(scope.id)));
  const change = (value: string) => {
    if (!isCurrent() || !scope || busy || scope.pending) return;
    scope.draft = { ...scope.draft, value, base: scope.draft.dirty ? scope.draft.base : scope.focusName ?? scope.currentName, dirty: value.trim() !== scope.currentName };
    publish();
  };
  const reload = () => {
    if (!isCurrent() || !scope || busy || scope.pending) return;
    scope.focusName = undefined; scope.draft = clean(scope.currentName, 'Current project name loaded.'); publish();
  };
  const save = async () => {
    if (!isCurrent() || !scope || !project || busy || scope.pending || !scope.draft.dirty || !scope.draft.value.trim() || scope.draft.value.length > 200) return;
    const name = scope.draft.value.trim(); const expectedName = scope.draft.retry ? scope.currentName : scope.draft.base;
    const request = scope.pending = {};
    scope.draft = { ...scope.draft, status: 'Renaming project…' }; publish();
    let accepted = false;
    try {
      // The registry's return also reflects current attachment. Record the actual
      // apply outcome so a still-open inactive project's own draft can settle.
      await commands.submit(scope.id, async () => {
        accepted = await onApply(transaction(project, 'Rename project', [{ kind: 'project.rename', name, expectedName }]), { preserveRevisions: true });
        return accepted;
      });
    } catch { /* A failed request retains its proposal without automatic replay. */ }
    finally {
      if (scope.pending === request) scope.pending = undefined;
      if (mounted.current && scopes.current.get(scope.id) === scope) {
        scope.draft = accepted ? clean(scope.currentName, 'Rename request accepted.') : scope.draft.value.trim() === scope.currentName ? clean(scope.currentName, 'Current project name matches your draft.') : { ...scope.draft, retry: true, status: 'Rename request was not accepted. Your draft is retained. Review the current name, then retry or reload.' };
        publish();
      }
    }
  };
  return {
    draft: scope?.draft,
    currentName: scope?.currentName,
    busy,
    status: busy ? 'Renaming project…' : scope?.draft.status ?? '',
    focus: () => { if (isCurrent() && scope) scope.focusName = scope.currentName; },
    blur: () => { if (scope) scope.focusName = undefined; },
    change, reload, save,
  };
}
