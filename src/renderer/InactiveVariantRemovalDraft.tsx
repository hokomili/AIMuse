import { useDraftSubmission } from './draft-lifecycle';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureInactiveVariantRemovalDraft, currentInactiveVariantRemovalDraft, inactiveVariantRemovalDraft, type InactiveVariantRemovalDraft as RemovalCapture } from './variant-dialog-model';

type RemovalRequest = Extract<HumanVariantRequest, { action: 'remove' }>;
export function InactiveVariantRemovalDraft({ project, variant, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; disabled: boolean; onSave(request: RemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<RemovalCapture>();
  const remove = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) remove.current?.focus(); }, [draft]);
  const fresh = variant && project.variants[variant.id] === variant ? captureInactiveVariantRemovalDraft(project, variant.id) : undefined;
  const current = currentInactiveVariantRemovalDraft(draft, project, variant), busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(fresh); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft) return;
    let request: HumanVariantRequest;
    try { request = inactiveVariantRemovalDraft(draft, project, variant); }
    catch { setMessage('This observation changed. Reload the current inactive variant before removing it.'); return; }
    if (request.action !== 'remove') return;
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Observe the current saved variants before starting again.');
  };
  return <details className="variants-lyric-draft" aria-label="Inactive variant removal draft">
    <summary>Remove an inactive saved variant</summary>
    <small>Select a merged or discarded saved variant, then Begin to review its complete original. Removal retains all checkpoints and snapshot assets. Main and other variants remain. Undo restores this saved variant.</small>
    <div className="variants-lyric-load">
      <button type="button" disabled={busy || !fresh} onClick={load}>{draft ? 'Reload inactive variant removal' : 'Begin inactive variant removal'}</button>
      <small>Reload captures the current record. Review it again before Remove.</small>
    </div>
    {!draft && !fresh && <small role="status" aria-label="Inactive variant removal availability">Choose an available merged or discarded saved variant. Active variants stay available for editing.</small>}
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Inactive variant removal project observation">
        <div><dt>Project</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.projectName}</dd><dd>{draft.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.expectedProject.revision}</dd></div>
      </dl>
      <details className="variants-text-detail" open><summary>Complete original saved variant</summary>
        <dl className="variants-meter-scope" aria-label="Complete original inactive variant">
          <div><dt>Name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.original.name}</dd></div><div><dt>ID</dt><dd>{draft.original.id}</dd></div>
          <div><dt>Status</dt><dd>{draft.original.status === 'merged' ? 'Merged' : 'Discarded'}</dd></div><div><dt>Revision</dt><dd>{draft.original.revision}</dd></div>
          <div><dt>Created</dt><dd>{draft.original.createdAt}</dd></div><div><dt>Creator</dt><dd>{draft.original.createdBy}</dd></div>
          <div><dt>Updated</dt><dd>{draft.original.updatedAt}</dd></div><div><dt>Editor</dt><dd>{draft.original.updatedBy}</dd></div>
          <div><dt>Base checkpoint retained</dt><dd>{draft.original.baseCheckpointId}</dd></div><div><dt>Variant snapshot retained</dt><dd>{draft.original.snapshotAssetId ?? 'None recorded'}</dd></div>
          <div><dt>Variant project revision</dt><dd>{draft.original.projectRevision}</dd></div>
        </dl>
      </details>
      <p>Retention: preserve all checkpoints and snapshot assets. Only this saved variant record is removed.</p>
      {!current && <small role="status" aria-label="Inactive variant removal changed">The project or saved variant changed. Reload its current original before Remove. Cancel to leave this review.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} className="primary" type="button" disabled={busy || !draft || !current} onClick={() => { void save(); }}>Remove reviewed inactive variant</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel inactive variant removal</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Inactive variant removal feedback" aria-live="polite">{message}</p>}
  </details>;
}
