import type { AIMuseProject, ProjectTransaction, TempoEvent } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';

export function StartingTempo({ project, event, onApply }: { project: AIMuseProject; event: TempoEvent; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const edit = useCapturedEntityEdits(project, event, 'Tempo', onApply);
  return <span aria-busy={edit.busy}><CommitNumberInput aria-label="Starting tempo" value={event.bpm} min={20} max={400} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('bpm')} onCommit={bpm => void edit.submit('bpm', base => transaction(project, 'Change tempo', [{ kind: 'tempo.upsert', event: { ...base, bpm }, expectedRevision: base.revision }]))} /><span className="visually-hidden" role="status" aria-label="Starting tempo edit status" aria-live="polite" aria-atomic="true">{edit.status}</span></span>;
}
