import type { ReactNode } from 'react';
import { ArrowUpRight, Bot, FolderOpen, KeyboardMusic, Waves } from 'lucide-react';
import type { ProjectKind } from '@aimuse/core';

function SoundPrint() {
  return <svg className="sound-print" aria-hidden="true" viewBox="0 0 520 490" fill="none">
    <defs>
      <linearGradient id="spectrum" x1="0" y1="0" x2="1" y2="0.7">
        <stop stopColor="#bcff91" /><stop offset=".47" stopColor="#56e6c0" /><stop offset="1" stopColor="#82a0ff" />
      </linearGradient>
    </defs>
    <g stroke="url(#spectrum)" strokeWidth="1.3">
      {Array.from({ length: 74 }, (_, index) => {
        const t = index / 73;
        const points = Array.from({ length: 201 }, (_, i) => {
          const x = i / 200;
          const y = 235 + Math.sin(Math.PI * x) * (146 * Math.cos(x * 8 - t * 4) + 55 * Math.sin(x * 14 + t * 3))
            + 43 * (t - 0.5) * Math.cos(x * 8);
          return (i ? 'L' : 'M') + (520 * x).toFixed(1) + ' ' + y.toFixed(1);
        });
        return <path key={index} d={points.join(' ')} opacity={0.5 + t * 0.45} />;
      })}
    </g>
  </svg>;
}
const art = <SoundPrint />;

export function StartScreen({ creationObservation, openObservation, openPending, creationPending, creationBlocked, onNew, onOpen, onAgents }: {
  creationObservation: ReactNode; openObservation: ReactNode; openPending: boolean; creationPending: boolean; creationBlocked: boolean;
  onNew(kind: ProjectKind): void; onOpen(): void; onAgents(): void;
}) {
  return <main className="welcome">
    <section className="start-panel">
      <div className="start-actions">
        <h1>Start a project</h1>
        <button disabled={creationBlocked} aria-label="New song" aria-busy={creationPending} onClick={() => onNew('song')}>
          <KeyboardMusic /><span><strong>New song</strong><small>Write notes and arrange tracks</small></span><ArrowUpRight />
        </button>
        <button disabled={creationBlocked} aria-label="New SFX project" aria-busy={creationPending} onClick={() => onNew('sfx')}>
          <Waves /><span><strong>New SFX project</strong><small>Layer sounds and export variations</small></span><ArrowUpRight />
        </button>
        <button disabled={openPending} aria-label="Open project" aria-busy={openPending} onClick={onOpen}>
          <FolderOpen /><span><strong>Open project</strong><small>Continue work from a local folder</small></span><ArrowUpRight />
        </button>
        {creationObservation}{openObservation}
        <button className="start-agent" onClick={onAgents}><Bot size={17} />Connect an agent</button>
      </div>
      {art}
    </section>
  </main>;
}
