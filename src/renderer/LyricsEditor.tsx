import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';

type Draft = { value: string; base: string; dirty: boolean; busy: boolean; retry: boolean; status: string };
const cleanDraft = (value: string, status = ''): Draft => ({ value, base: value, dirty: false, busy: false, retry: false, status });

export function LyricsEditor({ project, onApply }: { project: AIMuseProject; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const [draft, setDraft] = useState(() => cleanDraft(project.lyrics));
  const pending = useRef(false); const mounted = useRef(true); const currentLyrics = useRef(project.lyrics);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    currentLyrics.current = project.lyrics;
    // Canonical lyrics are external; retain a different local draft until explicit reload/save.
    setDraft(current => pending.current || (current.dirty && current.value !== project.lyrics) ? current : cleanDraft(project.lyrics, current.dirty ? 'Current lyrics match your draft.' : current.status));
  }, [project.lyrics]);
  const changedRemotely = draft.dirty && draft.base !== project.lyrics;
  const save = async () => {
    if (pending.current || !draft.dirty || draft.value === project.lyrics) return;
    const value = draft.value; const expectedLyrics = draft.retry ? project.lyrics : draft.base;
    pending.current = true; setDraft(current => ({ ...current, busy: true, status: 'Saving lyrics…' }));
    let accepted = false;
    try { accepted = await onApply(transaction(project, 'Set song lyrics', [{ kind: 'lyrics.set', lyrics: value, expectedLyrics }]), { preserveRevisions: true }); }
    catch { /* The draft/status remains available even if the caller throws. */ }
    finally {
      pending.current = false;
      if (mounted.current) {
        if (accepted) setDraft(cleanDraft(currentLyrics.current !== expectedLyrics ? currentLyrics.current : value, 'Lyrics saved.'));
        else setDraft(current => ({ ...current, busy: false, retry: true, status: 'Lyrics were not saved. Your draft is retained. Review the current lyrics, then retry or reload.' }));
      }
    }
  };
  return <section className="structure-lyrics" aria-label="Song lyrics" aria-busy={draft.busy}>
    <label htmlFor="song-lyrics">Lyrics</label><textarea id="song-lyrics" value={draft.value} maxLength={200_000} disabled={draft.busy} onChange={event => { const value = event.target.value; setDraft(current => ({ ...current, value, base: current.dirty && value !== project.lyrics ? current.base : project.lyrics, dirty: value !== project.lyrics })); }} placeholder="Write lyrics, spoken text, or arrangement notes…" />
    {changedRemotely && <><p className="muted-copy">Shared lyrics changed while you were editing. Your draft is retained.</p><details className="lyrics-current"><summary>Current shared lyrics</summary><pre role="region" aria-label="Current shared lyrics text" tabIndex={0}>{project.lyrics || '(Empty lyrics)'}</pre></details></>}
    <div><small>{draft.value.length.toLocaleString()} / 200,000</small><button className="certifiable-action" disabled={draft.busy || !draft.dirty || draft.value === project.lyrics} onClick={() => void save()}>{draft.busy ? 'Saving lyrics…' : draft.retry ? changedRemotely ? 'Save draft over current lyrics' : 'Retry save lyrics' : 'Save lyrics'}</button></div>
    {draft.dirty && <button disabled={draft.busy} onClick={() => { if (!pending.current) setDraft(cleanDraft(project.lyrics, 'Current lyrics loaded.')); }}>Discard draft and reload</button>}
    <p className={draft.status ? 'lyrics-edit-status' : 'visually-hidden'} role="status" aria-label="Lyrics edit status" aria-live="polite" aria-atomic="true">{draft.status}</p>
  </section>;
}
