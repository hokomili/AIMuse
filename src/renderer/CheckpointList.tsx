import { useState } from 'react';
import { PackageOpen } from 'lucide-react';
import type { AIMuseProject } from '@aimuse/core';

const PAGE_SIZE = 4;

export function CheckpointList({ project, pending, onRestore }: {
  project: AIMuseProject; pending: boolean; onRestore(checkpointId: string): void;
}) {
  const [requestedPage, setPage] = useState(0);
  const checkpoints = Object.values(project.checkpoints).reverse();
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(checkpoints.length / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  return <div role="group" aria-label="Saved checkpoints">
    <div className="checkpoint-strip">
      {checkpoints.slice(start, start + PAGE_SIZE).map(checkpoint => <button key={checkpoint.id}
        disabled={pending} aria-busy={pending} aria-label={'Restore ' + checkpoint.name} title={'Restore ' + checkpoint.name}
        onClick={() => onRestore(checkpoint.id)}>
        <PackageOpen size={14} /><span><strong>{checkpoint.name}</strong><small>Revision {checkpoint.projectRevision}</small></span>
      </button>)}
      {!checkpoints.length && <span className="muted-copy">Broad agent edits create checkpoints automatically.</span>}
    </div>
    {checkpoints.length > PAGE_SIZE && <div className="checkpoint-pages">
      <button disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Newer checkpoints">← Newer</button>
      <span role="status" aria-label="Checkpoint pages">{start + 1}–{Math.min(start + PAGE_SIZE, checkpoints.length)} of {checkpoints.length}</span>
      <button disabled={start + PAGE_SIZE >= checkpoints.length} onClick={() => setPage(page + 1)} aria-label="Older checkpoints">Older →</button>
    </div>}
  </div>;
}
