import { useCallback, useState } from 'react';
import type { TimelineSelection } from '../common/contracts';

/** Replacing the active project editor discards selection and obsolete callbacks. */
export function useProjectSelection(projectId: string | undefined) {
  const [owner, setOwner] = useState<{ projectId?: string; attachment: number; selection?: TimelineSelection }>({ projectId, attachment: 0 });
  if (owner.projectId !== projectId) setOwner({ projectId, attachment: owner.attachment + 1 });
  const attachment = owner.attachment;
  const select = useCallback((selection?: TimelineSelection) => {
    setOwner(current => current.projectId === projectId && current.attachment === attachment ? { ...current, selection } : current);
  }, [projectId, attachment]);
  return [owner.projectId === projectId ? owner.selection : undefined, select] as const;
}
