import type { useProjectNameEditing } from './use-project-name-editing';

export function ProjectNameEditor({ editing }: { editing: ReturnType<typeof useProjectNameEditing> }) {
  const { draft, busy, status } = editing;
  if (!draft) return null;
  const changedRemotely = draft.dirty && draft.base !== editing.currentName;
  const valid = draft.value.trim().length > 0 && draft.value.length <= 200;
  return <form className="project-name-editor" aria-label="Project name editor" aria-busy={busy} onSubmit={event => { event.preventDefault(); void editing.save(); }}>
    <label htmlFor="project-name">Project name</label>
    <input id="project-name" value={draft.value} maxLength={200} disabled={busy} onFocus={editing.focus} onBlur={editing.blur} onChange={event => editing.change(event.target.value)} />
    {changedRemotely && <p className="project-name-current">Current project name: <strong>{editing.currentName}</strong></p>}
    <div><button className="certifiable-action" type="submit" disabled={busy || !valid || !draft.dirty}>{busy ? 'Renaming project…' : draft.retry ? changedRemotely ? 'Rename over current name' : 'Retry rename' : 'Rename project'}</button>{draft.dirty && <button type="button" disabled={busy} onClick={editing.reload}>Reload name</button>}</div>
    <p className={status ? 'project-name-status' : 'visually-hidden'} role="status" aria-label="Project name edit" aria-live="polite" aria-atomic="true">{status}</p>
  </form>;
}
