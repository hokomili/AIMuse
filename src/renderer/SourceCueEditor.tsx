import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import type { UiEditOptions } from './editor-helpers';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import { captureSourceCueEdit, sourceCueEdit, SourceCueConflictError, type SourceCueEditSnapshot } from './source-cue-edits';

interface CueDraft { base: SourceCueEditSnapshot; label: string; frame: string; retry: boolean }

// Key by project, source asset and chosen cue. Unsent drafts stay local; App owns
// sent commands across clip selection, dock remounts and project attachments.
export function SourceCueEditor({ project, assetId, cueId, disabled, commands, onApply }: {
  project: AIMuseProject; assetId: string; cueId?: number; disabled: boolean;
  commands: ReturnType<typeof useProjectEntityCommands>;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const [draft, setDraft] = useState<CueDraft>(); const [error, setError] = useState(''); const [sending, setSending] = useState(false);
  const mounted = useRef(true); const pending = useRef(false); const editButton = useRef<HTMLButtonElement>(null); const labelInput = useRef<HTMLInputElement>(null); const returnFocus = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const editing = Boolean(draft);
  useEffect(() => { if (editing) labelInput.current?.focus(); else if (returnFocus.current) { returnFocus.current = false; editButton.current?.focus(); } }, [editing]);
  const busy = disabled || sending || commands.busy(assetId); const status = commands.status(assetId);
  const open = () => {
    if (busy || cueId === undefined) return;
    try { const base = captureSourceCueEdit(project, assetId, cueId); setDraft({ base, label: base.cue.label ?? '', frame: String(base.cue.frame), retry: false }); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Project source cue is unavailable.'); }
  };
  const cancel = () => { if (!pending.current) { returnFocus.current = true; setDraft(undefined); setError(''); } };
  const save = async () => {
    if (!draft || busy || pending.current) return;
    let edit: ProjectTransaction | undefined;
    try { const base = draft.retry ? captureSourceCueEdit(project, assetId, draft.base.cue.id) : draft.base; edit = sourceCueEdit(project, base, draft.label, draft.frame); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cue edit failed.');
      if (cause instanceof SourceCueConflictError) setDraft({ ...draft, retry: true });
      return;
    }
    if (!edit) { cancel(); return; }
    pending.current = true; setSending(true); setError('');
    let accepted = false;
    try { accepted = await commands.submit(assetId, () => onApply(edit!, { preserveRevisions: true })); }
    finally {
      pending.current = false;
      if (mounted.current) { setSending(false); if (accepted) { returnFocus.current = true; setDraft(undefined); } else setDraft({ ...draft, retry: true }); }
    }
  };
  return <div className="source-cue-editor" role="group" aria-label="Project source cue metadata" aria-busy={busy}>
    <button ref={editButton} disabled={busy || cueId === undefined || Boolean(draft)} onClick={open}>Edit cue metadata</button>
    {draft && <form className="source-cue-form" aria-label="Project source cue edit" noValidate onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } }}>
      <strong>Project cue ID {draft.base.cue.id}</strong>
      <label>Label<input ref={labelInput} aria-label="Project cue label" type="text" maxLength={500} value={draft.label} disabled={busy} onChange={event => setDraft({ ...draft, label: event.target.value })} /></label>
      <label>Frame<input aria-label="Project cue source frame" type="number" min={0} max={Math.min(draft.base.frames - 1, 0xffff_ffff)} step={1} value={draft.frame} disabled={busy} onChange={event => setDraft({ ...draft, frame: event.target.value })} /></label>
      <div className="source-cue-actions"><button type="submit" disabled={busy}>{draft.retry ? 'Retry cue edit' : 'Save cue edit'}</button><button type="button" disabled={sending || commands.busy(assetId)} onClick={cancel}>Cancel cue edit</button></div>
      <small>Up to 500 printable Latin-1 characters; a blank label removes it. Frames run from 0 to {Math.min(draft.base.frames - 1, 0xffff_ffff).toLocaleString('en-US')}.</small>
      <small>These project cues are shared by this source's clips and instruments. Existing source ranges and the original WAV bytes stay unchanged.</small>
    </form>}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status" aria-label="Source cue edit">{status}</p>}
  </div>;
}
