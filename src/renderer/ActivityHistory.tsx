import { useState } from 'react';
import { Bot } from 'lucide-react';
import type { ActivityEntry } from '@aimuse/core';

const PAGE_SIZE = 80;

export function ActivityHistory({ entries }: { entries: ActivityEntry[] }) {
  const [requestedPage, setPage] = useState(0);
  if (!entries.length) return null;
  const page = Math.min(requestedPage, Math.ceil(entries.length / PAGE_SIZE) - 1);
  const start = page * PAGE_SIZE;
  const ordered = [...entries].reverse();
  return <>
    {entries.length > PAGE_SIZE && <div className="activity-pages">
      <button disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Newer activity">← Newer</button>
      <span role="status" aria-label="Activity pages">{start + 1}–{Math.min(start + PAGE_SIZE, entries.length)} of {entries.length}</span>
      <button disabled={start + PAGE_SIZE >= entries.length} onClick={() => setPage(page + 1)} aria-label="Older activity">Older →</button>
    </div>}
    <div role="list" aria-label="Project activity">
      {ordered.slice(start, start + PAGE_SIZE).map(entry => <div className="activity-entry" role="listitem" key={entry.id}>
        <span className="actor-avatar" style={{ background: entry.actor.color }} aria-hidden="true">{entry.actor.kind === 'agent' ? <Bot size={12} /> : entry.actor.name[0]}</span>
        <div><strong title={entry.label}>{entry.label}</strong><small title={entry.actor.name}>{entry.actor.name} · revision {entry.revision}</small></div>
        <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString()}>{new Date(entry.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      </div>)}
    </div>
  </>;
}
