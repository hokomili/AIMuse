import { useRef, useState, type ReactNode } from 'react';
import { DraftCancel } from './draft-lifecycle';

// Mount expensive comparison readers on first disclosure. The owner key on
// the outer editor, never a toggle, controls when unsent fields are discarded.
export function DraftPanel({ label, summary, className = 'variants-lyric-draft', children }: {
  label: string;
  summary: string;
  className?: string;
  children: ReactNode;
}) {
  const [visited, setVisited] = useState(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  return <details className={className} aria-label={label}
    onToggle={event => {
      if (event.target === event.currentTarget && event.currentTarget.open) setVisited(true);
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !cancel.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel.current();
    }}>
    <summary>{summary}</summary>
    {visited && <DraftCancel.Provider value={cancel}>{children}</DraftCancel.Provider>}
  </details>;
}
